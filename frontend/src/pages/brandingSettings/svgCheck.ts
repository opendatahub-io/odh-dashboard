// What core-bff's SVG check needs before a browser may draw a file: the rules on structure, and every element
// and reference they rely on. See docs/branding-svg-allow-list.md and
// distributions/core-bff/bff/internal/branding/svg.go. In an <img> a file runs no script and loads nothing
// from other hosts, but nested <use> elements and patterns can keep the tab busy for minutes. core-bff checks
// the whole file on a save, and decides.

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink';

const MAX_USES = 32;
const MAX_DEPTH = 128;

const NOT_READABLE = 'the file is not a readable SVG image';
const NOT_ACCEPTED = 'the file is not an accepted SVG';
const REFUSED_CONTENT = `${NOT_ACCEPTED} (logos may not contain scripts, event handlers, external references or style blocks)`;

/** Others can draw content again, or add styles and references the rules below do not see. */
const ELEMENTS = new Set(
  [
    'svg g defs title desc metadata symbol use',
    'path rect circle ellipse line polyline polygon text tspan textPath',
    'linearGradient radialGradient stop pattern clipPath mask',
    'filter feGaussianBlur feOffset feBlend feColorMatrix feFlood',
    'feComposite feMerge feMergeNode feDropShadow feMorphology',
  ].flatMap((names) => names.split(' ')),
);
const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

/** The one form of an XML declaration core-bff takes: another encoding would make the browser read other text. */
const XML_DECLARATION =
  /^<\?xml version=(["'])1\.0\1(?: encoding=(["'])utf-8\2)?(?: standalone=(["'])(?:yes|no)\3)? ?\?>/i;
/** A DOCTYPE, an entity or a style sheet instruction; core-bff refuses the text in a comment too. */
const DECLARATION = /<(?:\?|!(?!--|\[CDATA\[))/;

const PAINT_SERVERS = new Set(['clipPath', 'mask', 'pattern']);
const INHERITED_PAINT = new Set(['fill', 'stroke', 'style']);

// A browser decodes a reference such as #%61 to the id "a". Only references with nothing to decode are read
// as ids, so that the rules see the element the browser draws.
const LOCAL_HREF = /^#[A-Za-z0-9_.:-]+$/;
const URL_OPEN = /url\s*\(/gi;
const LOCAL_URL = /url\s*\(\s*['"]?#([A-Za-z0-9_.:-]+)['"]?\s*\)/gi;

type SvgNode = {
  parent?: SvgNode;
  depth: number;
  isUse: boolean;
  isPaintServer: boolean;
  /** The ids the element refers to, other than in `paint`. */
  refs: string[];
  /** The ids in fill, stroke and style, which the content of the element inherits. */
  paint: string[];
  /** A <use> can have an href and an xlink:href. */
  useTargets: string[];
  /** The element or its content has a <use>, or is a clip path, mask or pattern. */
  holdsUse: boolean;
  holdsPaintServer: boolean;
  isInPaintServer: boolean;
  inheritsPaintServer: boolean;
};

const findStructureProblem = (
  nodes: SvgNode[],
  byId: ReadonlyMap<string, SvgNode>,
): string | undefined => {
  // Parents come before their content, so this order reaches the content first.
  for (let i = nodes.length - 1; i >= 0; i--) {
    const { parent, holdsUse, holdsPaintServer } = nodes[i];
    if (parent) {
      parent.holdsUse ||= holdsUse;
      parent.holdsPaintServer ||= holdsPaintServer;
    }
  }

  for (const id of nodes.flatMap(({ useTargets }) => useTargets)) {
    const target = byId.get(id);
    if (!target) {
      return 'a <use> pointing to an id not in the file';
    }
    if (target.holdsUse) {
      return 'a <use> that points to content holding another <use>';
    }
  }

  const nestedPaintServer = 'a clip path, mask or pattern that refers to another one';
  const hasPaintServer = (ids: string[]) => ids.some((id) => byId.get(id)?.isPaintServer);
  for (const node of nodes) {
    const { parent, isPaintServer } = node;
    if (isPaintServer && parent?.inheritsPaintServer) {
      return nestedPaintServer;
    }
    node.isInPaintServer = isPaintServer || !!parent?.isInPaintServer;
    node.inheritsPaintServer = !!parent?.inheritsPaintServer || hasPaintServer(node.paint);
    if (node.isInPaintServer) {
      if (node.isUse) {
        return 'a <use> inside a clip path, mask or pattern';
      }
      if (hasPaintServer(node.refs) || hasPaintServer(node.paint)) {
        return nestedPaintServer;
      }
    }
  }
  // The copy a <use> draws inherits from the <use>.
  return nodes.some(
    ({ inheritsPaintServer, useTargets }) =>
      inheritsPaintServer && useTargets.some((id) => byId.get(id)?.holdsPaintServer),
  )
    ? nestedPaintServer
    : undefined;
};

const checkElements = (root: Element): string | undefined => {
  const nodeOf = new Map<Element, SvgNode>();
  const byId = new Map<string, SvgNode>();
  let useCount = 0;
  let hasDuplicateId = false;

  // All elements in document order. No recursion: the file decides how deep they are nested.
  for (const element of [root, ...Array.from(root.getElementsByTagName('*'))]) {
    // Editors add elements in namespaces of their own, which a browser does not draw.
    const name = element.namespaceURI === SVG_NAMESPACE ? element.localName : '';
    const parent = element.parentElement ? nodeOf.get(element.parentElement) : undefined;
    const depth = (parent?.depth ?? 0) + 1;
    if (
      (name && !ELEMENTS.has(name)) ||
      element.namespaceURI === XHTML_NAMESPACE ||
      depth > MAX_DEPTH
    ) {
      return REFUSED_CONTENT;
    }
    const isUse = name === 'use';
    const isPaintServer = PAINT_SERVERS.has(name);
    const node: SvgNode = {
      parent,
      depth,
      isUse,
      isPaintServer,
      refs: [],
      paint: [],
      useTargets: [],
      holdsUse: isUse,
      holdsPaintServer: isPaintServer,
      isInPaintServer: false,
      inheritsPaintServer: false,
    };
    nodeOf.set(element, node);

    for (const { localName, namespaceURI, value } of Array.from(element.attributes)) {
      if (namespaceURI !== null && namespaceURI !== XLINK_NAMESPACE) {
        continue;
      }
      if (localName === 'href') {
        // Any other address names no id of the file, which has a message of its own for a <use>.
        const isLocal = LOCAL_HREF.test(value);
        if (!isLocal && !isUse) {
          return REFUSED_CONTENT;
        }
        const target = isLocal ? value.slice(1) : '';
        node.refs.push(target);
        if (isUse) {
          node.useTargets.push(target);
        }
      }
      const urls = Array.from(value.matchAll(LOCAL_URL), ([, id]) => id);
      // A backslash can hide a url( in an escape.
      if (urls.length !== (value.match(URL_OPEN) ?? []).length || value.includes('\\')) {
        return REFUSED_CONTENT;
      }
      const isInherited = namespaceURI === null && INHERITED_PAINT.has(localName);
      (isInherited ? node.paint : node.refs).push(...urls);
    }

    const id = element.getAttribute('id');
    if (id) {
      hasDuplicateId ||= byId.has(id);
      byId.set(id, node);
    }
    useCount += isUse ? 1 : 0;
    if (useCount > MAX_USES) {
      return `${NOT_ACCEPTED}: more than ${MAX_USES} <use> elements`;
    }
  }

  const problem = hasDuplicateId
    ? 'duplicate ids'
    : findStructureProblem(Array.from(nodeOf.values()), byId);
  return problem && `${NOT_ACCEPTED}: ${problem}`;
};

/** Why the file must not be drawn, in the words of core-bff; undefined when it may be. */
export const findSvgProblem = (bytes: ArrayBuffer): string | undefined => {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return NOT_READABLE;
  }
  if (DECLARATION.test(text.replace(XML_DECLARATION, ''))) {
    return REFUSED_CONTENT;
  }
  // A parsed document is not drawn.
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (
    root.namespaceURI !== SVG_NAMESPACE ||
    root.localName !== 'svg' ||
    doc.getElementsByTagName('parsererror').length > 0
  ) {
    return NOT_READABLE;
  }
  return checkElements(root);
};
