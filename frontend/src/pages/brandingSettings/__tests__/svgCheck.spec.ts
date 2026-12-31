import * as fs from 'fs';
import * as path from 'path';
import { TextDecoder } from 'util';
import { findSvgProblem } from '#~/pages/brandingSettings/svgCheck';

// core-bff's own test files, so that the structure rules here and there cannot drift apart unnoticed.
const SVG_FILES = path.resolve(
  __dirname,
  '../../../../../distributions/core-bff/bff/internal/branding/testdata/svg',
);

const NOT_READABLE = 'the file is not a readable SVG image';
const REFUSED_CONTENT =
  'the file is not an accepted SVG (logos may not contain scripts, event handlers, external references or style blocks)';
const refusedFor = (rule: string) => `the file is not an accepted SVG: ${rule}`;

const toBytes = (content: Uint8Array): ArrayBuffer => Uint8Array.from(content).buffer;
const check = (text: string) => findSvgProblem(toBytes(Buffer.from(text, 'utf8')));
const checkFile = (file: string) =>
  findSvgProblem(toBytes(fs.readFileSync(path.join(SVG_FILES, file))));
const svgWith = (content: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect id="r" width="10" height="10"/>${content}</svg>`;
const listFiles = (directory: string) =>
  fs
    .readdirSync(path.join(SVG_FILES, directory))
    .filter((name) => name.endsWith('.svg'))
    .map((name) => path.join(directory, name));

const USE_CHAIN = refusedFor('a <use> that points to content holding another <use>');
const MISSING_ID = refusedFor('a <use> pointing to an id not in the file');
const NESTED_PAINT = refusedFor('a clip path, mask or pattern that refers to another one');
const USE_IN_PAINT = refusedFor('a <use> inside a clip path, mask or pattern');

const STRUCTURE_FILES: Record<string, string> = {
  'use-chain.svg': USE_CHAIN,
  'use-self.svg': USE_CHAIN,
  'use-of-use.svg': USE_CHAIN,
  'use-missing-id.svg': MISSING_ID,
  'duplicate-id.svg': refusedFor('duplicate ids'),
  'use-in-clip-path.svg': USE_IN_PAINT,
  'use-in-pattern.svg': USE_IN_PAINT,
  'mask-refers-to-pattern.svg': NESTED_PAINT,
  'pattern-inherited-fill.svg': NESTED_PAINT,
  'pattern-inherited-style-stroke.svg': NESTED_PAINT,
  'pattern-template-pattern.svg': NESTED_PAINT,
  'pattern-filled-by-itself.svg': NESTED_PAINT,
  'clip-path-refers-to-clip-path.svg': NESTED_PAINT,
  'use-fill-into-mask.svg': NESTED_PAINT,
  'use-stroke-into-pattern.svg': NESTED_PAINT,
  'use-style-into-clip-path.svg': NESTED_PAINT,
  'use-ancestor-fill-into-mask.svg': NESTED_PAINT,
  // The rules cannot follow a url( that is not url(#id), nor an href that is not #id.
  'url-external.svg': REFUSED_CONTENT,
  'url-external-in-style.svg': REFUSED_CONTENT,
  'url-data.svg': REFUSED_CONTENT,
  'url-local-then-external.svg': REFUSED_CONTENT,
  'xlink-href-external.svg': REFUSED_CONTENT,
  'use-external-file.svg': REFUSED_CONTENT,
  'css-function-image-set.svg': REFUSED_CONTENT,
};

describe('findSvgProblem', () => {
  const originalTextDecoder = global.TextDecoder;

  beforeAll(() => {
    // jsdom does not include TextDecoder
    Object.assign(global, { TextDecoder });
  });

  afterAll(() => {
    Object.assign(global, { TextDecoder: originalTextDecoder });
  });

  it.each(
    ['exports/accept', 'exports-by-hand/accept', 'handwritten/accept', 'unmarked/accept'].flatMap(
      listFiles,
    ),
  )('should accept %s, as core-bff does', (file) => {
    expect(checkFile(file)).toBeUndefined();
  });

  it.each(Object.entries(STRUCTURE_FILES))(
    'should refuse %s with the text of core-bff',
    (file, problem) => {
      expect(checkFile(path.join('refuse', file))).toBe(problem);
    },
  );

  it('should count <use> elements', () => {
    const uses = (count: number) => '<use href="#r"/>'.repeat(count);
    expect(check(svgWith(uses(32)))).toBeUndefined();
    expect(check(svgWith(uses(33)))).toBe(refusedFor('more than 32 <use> elements'));
    expect(check(svgWith(`${uses(32)}<use/>`))).toBe(refusedFor('more than 32 <use> elements'));
  });

  it('should answer for a chain that doubles with every <use> without drawing it', () => {
    const chain = Array.from(
      { length: 16 },
      (_, i) => `<g id="u${i + 1}"><use href="#u${i}"/><use href="#u${i}"/></g>`,
    ).join('');
    const start = performance.now();
    expect(check(svgWith(`<rect id="u0"/>${chain}`))).toBe(USE_CHAIN);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it.each([
    ['href="#gone" xlink:href="#r"', MISSING_ID],
    ['href="#r" xlink:href=" #r"', REFUSED_CONTENT],
    ['href="#p" xlink:href="#r" fill="url(#p)"', NESTED_PAINT],
  ])('should check both targets of <use %s>', (attributes, problem) => {
    const pattern = '<pattern id="p" width="1" height="1"/>';
    const use = `<use xmlns:xlink="http://www.w3.org/1999/xlink" ${attributes}/>`;
    expect(check(svgWith(pattern + use))).toBe(problem);
  });

  // The browser decodes %75 to "u" and %70 to "p". An element whose id is the encoded text must not stand in
  // for the one the browser draws.
  it('should refuse a chain of percent-encoded references', () => {
    const chain = Array.from(
      { length: 16 },
      (_, i) =>
        `<g id="%75${i}"/><g id="u${i + 1}"><use href="#%75${i}"/><use href="#%75${i}"/></g>`,
    ).join('');
    expect(check(svgWith(`<rect id="u0"/>${chain}`))).toBe(REFUSED_CONTENT);
  });

  it.each(['fill="url(#%70)"', 'style="fill:url(\'#%70\')"', 'mask="url(#%70)"'])(
    'should refuse the percent-encoded reference %s in a pattern',
    (attribute) => {
      const patterns = `<pattern id="p"/><g id="%70"/><pattern id="q"><rect ${attribute}/></pattern>`;
      expect(check(svgWith(patterns))).toBe(REFUSED_CONTENT);
    },
  );

  it.each(['image-set', '-webkit-image-set', 'IMAGE-SET'])(
    'should refuse an SVG inside the file that %s( takes without url(',
    (name) => {
      const inner = encodeURIComponent(svgWith('<g id="a"><use href="#r"/></g><use href="#a"/>'));
      const style = `background-image:${name}('data:image/svg+xml,${inner}' 1x)`;
      expect(check(svgWith(`<g style="${style}"/>`))).toBe(REFUSED_CONTENT);
      expect(check(svgWith(`<g mask="${name}('data:image/svg+xml,${inner}' 1x)"/>`))).toBe(
        REFUSED_CONTENT,
      );
    },
  );

  it('should refuse a pattern with a percent-encoded reference to another pattern', () => {
    const patterns = '<pattern id="p"/><g id="%70"/><pattern id="q" href="#%70"/>';
    expect(check(svgWith(patterns))).toBe(REFUSED_CONTENT);
  });

  it.each([
    ['a text file', 'hello'],
    ['a broken file', '<svg xmlns="http://www.w3.org/2000/svg"><rect></svg>'],
    ['another XML file', '<note xmlns="http://www.w3.org/2000/svg"/>'],
    ['a root without a namespace', '<svg><rect/></svg>'],
  ])('should say that %s is no SVG image', (_, text) => {
    expect(check(text)).toBe(NOT_READABLE);
  });

  it('should refuse a file that is not UTF-8', () => {
    expect(findSvgProblem(toBytes(Buffer.from(svgWith('<text>caf\xe9</text>'), 'latin1')))).toBe(
      NOT_READABLE,
    );
    expect(findSvgProblem(toBytes(Buffer.from(svgWith(''), 'utf16le')))).toBe(NOT_READABLE);
  });

  // Each of them can bring references, styles or repeated content the structure rules do not see.
  it.each([
    'style-element.svg',
    'xhtml-default-namespace.svg',
    'foreign-object.svg',
    'fe-image.svg',
    'image.svg',
    'animate-href.svg',
    'backslash.svg',
    'doctype.svg',
    'entity-expansion.svg',
    'processing-instruction-stylesheet.svg',
    'encoding-not-utf8.svg',
    'encoding-spaced-equals.svg',
  ])('should refuse %s with the text of core-bff', (file) => {
    expect(checkFile(path.join('refuse', file))).toBe(REFUSED_CONTENT);
  });

  it('should refuse elements nested more than 128 deep, and answer for thousands', () => {
    // The root is the first level.
    const nested = (depth: number) =>
      check(svgWith(`${'<g>'.repeat(depth - 1)}${'</g>'.repeat(depth - 1)}`));
    expect(nested(128)).toBeUndefined();
    expect(nested(129)).toBe(REFUSED_CONTENT);
    expect(nested(4000)).toBe(REFUSED_CONTENT);
  });

  it('should leave what only core-bff checks to core-bff', () => {
    expect(checkFile(path.join('refuse', 'event-handler.svg'))).toBeUndefined();
  });
});
