package branding

import (
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Logo and tab-icon SVGs are checked with a rigid XML decoder over the bytes. Permitted constructs are enumerated in
// docs/branding-svg-allow-list.md; anything beyond those sets fails validation. Bytes are not rewritten, so what clients
// receive is exactly what passed validation.

const (
	svgNamespace   = "http://www.w3.org/2000/svg"
	xlinkNamespace = "http://www.w3.org/1999/xlink"
	xmlNamespace   = "http://www.w3.org/XML/1998/namespace"
	xmlnsNamespace = "http://www.w3.org/2000/xmlns/"

	svgMaxUses = 32
	// svgMaxDepth limits nesting depth. This threshold is far beyond ordinary tool output. It limits nesting
	// only: it does not bound rendering cost, which no rule checks.
	svgMaxDepth = 128
)

// svgRule describes why validation failed. The message string never embeds excerpts from the upload.
type svgRule string

// Six layout-related failures. Every entry is the tail of "the file is not an accepted SVG: " shown to administrators.
const (
	svgTooManyUses       svgRule = "more than 32 <use> elements"
	svgUseChain          svgRule = "a <use> that points to content holding another <use>"
	svgUseMissingID      svgRule = "a <use> pointing to an id not in the file"
	svgDuplicateID       svgRule = "duplicate ids"
	svgUseInPaintServer  svgRule = "a <use> inside a clip path, mask or pattern"
	svgNestedPaintServer svgRule = "a clip path, mask or pattern that refers to another one"
)

// Other failure modes. Administrators get svgRefusedText for these; the identifiers encode the rule for tests and code readers.
const (
	svgNotUTF8               svgRule = "not UTF-8"
	svgByteOrderMark         svgRule = "a byte order mark"
	svgControlCharacter      svgRule = "a control character other than tab, line feed or carriage return"
	svgNotXMLCharacter       svgRule = "U+FFFE or U+FFFF, which XML does not allow"
	svgNotWellFormed         svgRule = "not well-formed XML"
	svgDeclaration           svgRule = "a DOCTYPE, ENTITY or other declaration"
	svgProcessingInstruction svgRule = "a processing instruction other than the XML declaration at the start"
	svgXMLDeclarationForm    svgRule = "an XML declaration not in the accepted form"
	svgCommentMarkup         svgRule = "a comment holding < or >"
	svgCDATAMarkup           svgRule = "a CDATA section holding < or >"
	svgNoRoot                svgRule = "no root element"
	svgRootNotSVG            svgRule = "a root element other than svg"
	svgRootNamespace         svgRule = "a root svg not in the SVG namespace"
	svgSecondRoot            svgRule = "a second root element"
	svgTextOutsideRoot       svgRule = "text outside the root element"
	svgTooDeep               svgRule = "elements nested more than 128 deep"
	svgElementNamespace      svgRule = "an element in a namespace other than SVG or an editor's"
	svgDefaultNamespace      svgRule = "a default namespace other than SVG"
	svgNamespaceDeclaration  svgRule = "a namespace declaration XML does not allow"
	svgXLinkPrefix           svgRule = "an xlink prefix bound to a namespace other than XLink"
	svgQualifiedName         svgRule = "a name whose prefix or local part is not a valid XML name"
	svgElementNotAllowed     svgRule = "an element not on the allow-list"
	svgDuplicateAttribute    svgRule = "an attribute given twice on one element"
	svgAttributeNamespace    svgRule = "an attribute in a namespace that is not allowed"
	svgAttributeNotAllowed   svgRule = "an attribute not on the allow-list"
	svgBackslash             svgRule = "a backslash in an attribute value"
	svgExternalHref          svgRule = "an href that is not #id"
	svgExternalURL           svgRule = "a url( that is not url(#id)"
	svgStyleText             svgRule = "refused text in a style attribute"
	svgCSSFunction           svgRule = "a CSS function not on the list"
)

const (
	svgRefusedPrefix = "the file is not an accepted SVG"
	svgRefusedText   = svgRefusedPrefix + " (logos may not contain scripts, event handlers, external references or style blocks)"
)

var svgStructureRules = map[svgRule]bool{
	svgTooManyUses: true, svgUseChain: true, svgUseMissingID: true,
	svgDuplicateID: true, svgUseInPaintServer: true, svgNestedPaintServer: true,
}

// text returns the administrator-facing message when rule r is the failure.
func (r svgRule) text() string {
	if svgStructureRules[r] {
		return svgRefusedPrefix + ": " + string(r)
	}
	return svgRefusedText
}

// Mirrors docs/branding-svg-allow-list.md, section Allow-List. Keep code and doc in sync when editing either.

var svgElements = setOf(`
	svg g defs title desc metadata symbol use
	path rect circle ellipse line polyline polygon
	text tspan textPath
	linearGradient radialGradient stop pattern clipPath mask
	filter feGaussianBlur feOffset feBlend feColorMatrix feFlood
	feComposite feMerge feMergeNode feDropShadow feMorphology`)

var svgAttributes = setOf(`
	id class version baseProfile width height
	x y x1 y1 x2 y2 cx cy r rx ry fx fy fr d points pathLength
	viewBox preserveAspectRatio transform style href
	fill fill-opacity fill-rule stroke stroke-width
	stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray
	stroke-dashoffset stroke-opacity opacity color display
	visibility overflow clip-path clip-rule mask filter
	font-family font-size font-weight font-style font-variant
	font-stretch text-anchor dominant-baseline alignment-baseline
	baseline-shift letter-spacing word-spacing text-decoration
	writing-mode direction dx dy rotate textLength
	lengthAdjust startOffset offset stop-color stop-opacity
	gradientUnits gradientTransform spreadMethod clipPathUnits
	maskUnits maskContentUnits patternUnits patternContentUnits
	patternTransform filterUnits primitiveUnits in in2
	result stdDeviation mode type values operator
	k1 k2 k3 k4 radius flood-color flood-opacity
	color-interpolation-filters shape-rendering text-rendering vector-effect
	paint-order isolation mix-blend-mode enable-background
	role aria-label aria-hidden focusable lang`)

// svgEditorNamespaces covers metadata namespaces from design tools. User agents do not paint those
// elements and ignore their attributes, so they may remain. Their descendants still go through the full
// check, and their attributes in no namespace may have any name but not an event handler or a refused value.
var svgEditorNamespaces = setOf(`
	http://www.inkscape.org/namespaces/inkscape
	http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd
	http://ns.adobe.com/AdobeIllustrator/10.0/
	http://www.w3.org/1999/02/22-rdf-syntax-ns#
	http://purl.org/dc/elements/1.1/
	http://creativecommons.org/ns#
	http://ns.adobe.com/Extensibility/1.0/
	http://ns.adobe.com/Graphs/1.0/
	http://ns.adobe.com/SaveForWeb/1.0/
	http://ns.adobe.com/Variables/1.0/
	http://ns.adobe.com/AdobeSVGViewerExtensions/3.0/
	http://ns.adobe.com/ImageReplacement/1.0/
	http://ns.adobe.com/xap/1.0/
	http://web.resource.org/cc/
	http://www.bohemiancoding.com/sketch/ns
	http://www.serif.com/
	https://boxy-svg.com
	http://schemas.microsoft.com/visio/2003/SVGExtensions/`)

// svgCSSFunctions are looked up case-insensitively. None load remote resources; svgLocalURL restricts url() to url(#id).
var svgCSSFunctions = setOf(`
	url
	rgb rgba hsl hsla hwb lab lch oklab oklch color
	calc min max clamp var
	matrix matrix3d translate translatex translatey
	scale scalex scaley rotate skew skewx skewy
	blur brightness contrast drop-shadow grayscale
	hue-rotate invert opacity saturate sepia`)

// svgLabelAttributes carry identifiers or accessibility text, not stylesheet syntax, so CSS function scanning ignores them.
var svgLabelAttributes = setOf(`id class role aria-label lang`)

var (
	svgURLOpen  = regexp.MustCompile(`(?i)url\s*\(`)
	svgLocalURL = regexp.MustCompile(`(?i)url\s*\(\s*['"]?#([A-Za-z0-9_.:-]+)['"]?\s*\)`)
	// svgLocalHref matches the whole value, untrimmed. strings.TrimSpace would also remove a leading
	// U+00A0, which a browser keeps: it reads such a value as a relative URL to another file, not as #id.
	svgLocalHref = regexp.MustCompile(`^#[A-Za-z0-9_.:-]+$`)
	// svgStyleDanger is only a second layer, for the style attribute. The CSS function allow-list
	// (svgCSSFunctions) and the url(#id) rule (svgLocalURL) are what keep a value safe; do not relax
	// either of them because this pattern exists.
	svgStyleDanger = regexp.MustCompile(`(?i)@import|expression\s*\(|javascript:|behavior\s*:|-moz-binding`)
	// svgFunctionName picks out CSS function calls: identifier immediately followed by "(".
	svgFunctionName = regexp.MustCompile(`[A-Za-z_-][A-Za-z0-9_-]*\(`)
	// svgXMLDeclaration is the one accepted form of the XML declaration: version 1.0, then optionally
	// encoding UTF-8 (in any letter case) and standalone yes or no, in that order, one space before each,
	// no space around "=", optionally one space before "?>". Go's decoder reads the encoding only from the
	// exact text encoding=, while a browser also reads forms such as encoding = "...", so the two could
	// decode one file differently; in this form both read UTF-8.
	svgXMLDeclaration = regexp.MustCompile(`^<\?xml version=(?:"1\.0"|'1\.0')(?: encoding=(?:"(?i:utf-8)"|'(?i:utf-8)'))?(?: standalone=(?:"(?:yes|no)"|'(?:yes|no)'))? ?\?>`)
)

var utf8BOM = []byte{0xEF, 0xBB, 0xBF}

func setOf(words string) map[string]bool {
	set := map[string]bool{}
	for _, w := range strings.Fields(words) {
		set[w] = true
	}
	return set
}

// checkSVG yields the first rule violated by data, or "" if the SVG is acceptable. Callers cap data at MaxFileBytes;
// that ceiling also limits tokens because each token consumes at least one byte.
func checkSVG(data []byte) svgRule {
	if !utf8.Valid(data) {
		return svgNotUTF8
	}
	// UTF-8 BOM is legal in XML but rejected so the document begins with "<" and any XML declaration is the opening token.
	if bytes.HasPrefix(data, utf8BOM) {
		return svgByteOrderMark
	}
	// XML 1.0 allows no C0 control character but tab, LF and CR, and neither U+FFFE nor U+FFFF; valid
	// UTF-8 holds no surrogate, so these are all the characters outside the XML Char production. Go's
	// decoder does not check comment text, and ESC switches the character set of an ISO-2022 reader.
	for _, r := range string(data) {
		switch {
		case r < 0x20 && r != '\t' && r != '\n' && r != '\r':
			return svgControlCharacter
		case !svgXMLChar(r):
			return svgNotXMLCharacter
		}
	}
	// Go's decoder turns a character reference to a surrogate, such as &#xD800;, into U+FFFD, so the
	// loop above never sees it. XML allows a reference only to a character it allows.
	if !svgReferencesXMLChars(data) {
		return svgNotWellFormed
	}
	d := xml.NewDecoder(bytes.NewReader(data))
	// Strict mode is the default; setting it documents the dependency. Entity nil leaves only the five
	// predefined entities and character references. With no CharsetReader the decoder fails on an encoding
	// other than UTF-8, but only when it is written exactly encoding="..."; it ignores a spaced
	// encoding = "...". svgXMLDeclaration refuses every declaration but one plain UTF-8 form.
	d.Strict = true
	var tree svgTree
	depth, roots := 0, 0
	for i := 0; ; i++ {
		offset := d.InputOffset()
		// Token (not RawToken): namespaces are resolved from prefixes; validation keys off namespaces, not prefix strings.
		tok, err := d.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return svgNotWellFormed
		}
		switch t := tok.(type) {
		case xml.Directive:
			return svgDeclaration
		case xml.ProcInst:
			if t.Target != "xml" || i != 0 {
				return svgProcessingInstruction
			}
			// Token 0 and no byte order mark: the declaration starts at byte 0 of data.
			if !svgXMLDeclaration.Match(data) {
				return svgXMLDeclarationForm
			}
		case xml.Comment:
			// An HTML parser can end a comment early, at "<!-->" for one, so a comment that is one comment to
			// an XML parser could hold markup for HTML. A comment with no < or > reads the same in both.
			if bytes.ContainsAny(t, "<>") {
				return svgCommentMarkup
			}
		case xml.CharData:
			// Outside the root XML allows only literal whitespace. The decoder also returns a CDATA section or a
			// character reference as character data, so the bytes of the token are checked, not its text.
			raw := data[offset:d.InputOffset()]
			if depth == 0 && len(bytes.Trim(raw, " \t\r\n")) > 0 {
				return svgTextOutsideRoot
			}
			// An HTML parser reads a CDATA section as text only in content it parses as SVG. Under an element
			// inside <desc> or <title>, or under a prefixed root such as <svg:svg>, it parses HTML, where the
			// section ends at the first > (or at </title>), so its content could read as markup there. A
			// section with no < or > reads the same in both.
			if svgCDATAHoldsMarkup(raw) {
				return svgCDATAMarkup
			}
		case xml.StartElement:
			// Go's decoder accepts a start tag with no white space between two attributes, such as
			// <rect width="1"height="1"/>, which XML does not allow.
			if !svgAttributesSeparated(data[offset:d.InputOffset()]) {
				return svgNotWellFormed
			}
			if depth == 0 {
				// Top level allows exactly one root; a second start element at depth zero violates that.
				if roots++; roots > 1 {
					return svgSecondRoot
				}
				if t.Name.Local != "svg" || !inSVGNamespace(t.Name.Space) {
					return svgRootNotSVG
				}
				// A root with no namespace parses, but an image of it shows nothing.
				if t.Name.Space != svgNamespace {
					return svgRootNamespace
				}
			}
			if depth++; depth > svgMaxDepth {
				return svgTooDeep
			}
			if rule := checkSVGElement(t); rule != "" {
				return rule
			}
			if rule := tree.start(t); rule != "" {
				return rule
			}
		case xml.EndElement:
			depth--
			tree.end()
		}
	}
	if roots == 0 {
		return svgNoRoot
	}
	return tree.check()
}

// inSVGNamespace is true when space names the SVG namespace or is empty. The root check uses it to tell a
// root svg without xmlns from another root, and the tree reads such names as SVG; an element under the
// root must be in the SVG namespace itself (checkSVGElement).
func inSVGNamespace(space string) bool { return space == svgNamespace || space == "" }

// svgCharacterReference is a numeric character reference, decimal or hexadecimal.
var svgCharacterReference = regexp.MustCompile(`&#(x[0-9A-Fa-f]+|[0-9]+);`)

// svgReferencesXMLChars is true when every numeric character reference in data names a character in
// the XML Char production. The whole file is read, so such a reference written in a comment or a CDATA
// section, where it is not a reference, is checked too.
func svgReferencesXMLChars(data []byte) bool {
	for _, m := range svgCharacterReference.FindAllSubmatch(data, -1) {
		digits, base := m[1], 10
		if digits[0] == 'x' {
			digits, base = digits[1:], 16
		}
		n, err := strconv.ParseUint(string(digits), base, 32)
		if err != nil || n > unicode.MaxRune || !svgXMLChar(rune(n)) {
			return false
		}
	}
	return true
}

// svgAttributesSeparated is true when white space, / or > follows every quoted attribute value in raw,
// the bytes of one start tag the decoder accepted. Quotes appear in such a tag only around values.
func svgAttributesSeparated(raw []byte) bool {
	for i := 0; i < len(raw); i++ {
		if raw[i] != '"' && raw[i] != '\'' {
			continue
		}
		end := bytes.IndexByte(raw[i+1:], raw[i])
		if end < 0 {
			return true
		}
		i += 1 + end
		if i+1 < len(raw) && strings.IndexByte(" \t\r\n/>", raw[i+1]) < 0 {
			return false
		}
	}
	return true
}

// svgCDATAHoldsMarkup is true when a CDATA section in raw, the bytes of one character data token, holds < or >.
// Every section in raw is checked, not only the first.
func svgCDATAHoldsMarkup(raw []byte) bool {
	for {
		_, rest, ok := bytes.Cut(raw, []byte("<![CDATA["))
		if !ok {
			return false
		}
		body, after, _ := bytes.Cut(rest, []byte("]]>"))
		if bytes.ContainsAny(body, "<>") {
			return true
		}
		raw = after
	}
}

// svgXMLChar reports whether r is in the XML 1.0 Char production.
func svgXMLChar(r rune) bool {
	return r == '\t' || r == '\n' || r == '\r' || r >= 0x20 && r <= 0xD7FF || r >= 0xE000 && r <= 0xFFFD || r >= 0x10000 && r <= 0x10FFFF
}

// svgNCName reports whether s can be a prefix or local part under Namespaces in XML. Go's decoder has already
// checked every character of the whole name against its XML 1.0 tables and split the name at its one colon, so
// what is left to refuse is a colon still in s (from a leading or trailing colon) and a first character that
// those tables allow only after the start of a name. TestSVGNCNameMatchesTheDecoder compares this with the
// decoder for every code point.
func svgNCName(s string) bool {
	r, _ := utf8.DecodeRuneInString(s)
	return s != "" && !strings.Contains(s, ":") && !svgNameCharNotFirst(r)
}

// svgNameCharNotFirst reports whether r is a name character the XML 1.0 tables allow only after the first:
// '-', '.', a digit, a combining mark or an extender, as Go's tables have them.
func svgNameCharNotFirst(r rune) bool {
	return r == '-' || r == '.' || unicode.IsDigit(r) || unicode.IsMark(r) || unicode.Is(svgXMLNotFirst, r)
}

// svgXMLNotFirst lists the XML 1.0 (fourth edition, Appendix B) Extender characters and the CombiningChar
// characters that Unicode no longer classes as marks (U+06DD, U+06DE, U+0B83, U+0F88-U+0F8B). unicode.IsDigit
// and unicode.IsMark cover the rest of Digit and CombiningChar.
var svgXMLNotFirst = &unicode.RangeTable{R16: []unicode.Range16{
	{Lo: 0x00B7, Hi: 0x00B7, Stride: 1},
	{Lo: 0x02D0, Hi: 0x02D1, Stride: 1},
	{Lo: 0x0387, Hi: 0x0387, Stride: 1},
	{Lo: 0x0640, Hi: 0x0640, Stride: 1},
	{Lo: 0x06DD, Hi: 0x06DE, Stride: 1},
	{Lo: 0x0B83, Hi: 0x0B83, Stride: 1},
	{Lo: 0x0E46, Hi: 0x0E46, Stride: 1},
	{Lo: 0x0EC6, Hi: 0x0EC6, Stride: 1},
	{Lo: 0x0F88, Hi: 0x0F8B, Stride: 1},
	{Lo: 0x3005, Hi: 0x3005, Stride: 1},
	{Lo: 0x3031, Hi: 0x3035, Stride: 1},
	{Lo: 0x309D, Hi: 0x309E, Stride: 1},
	{Lo: 0x30FC, Hi: 0x30FE, Stride: 1},
}}

// checkSVGElement validates the element and every attribute regardless of position—metadata and editor subtrees included.
func checkSVGElement(t xml.StartElement) svgRule {
	// Go's decoder permits duplicate attributes though XML forbids them; parsers might honor a different duplicate than the checker.
	seen := make(map[xml.Name]bool, len(t.Attr))
	for _, a := range t.Attr {
		if seen[a.Name] {
			return svgDuplicateAttribute
		}
		seen[a.Name] = true
	}
	// Every element and attribute name, and so every declared prefix (the local part of an xmlns: name).
	if !svgNCName(t.Name.Local) {
		return svgQualifiedName
	}
	for _, a := range t.Attr {
		if !svgNCName(a.Name.Local) {
			return svgQualifiedName
		}
	}
	editor := svgEditorNamespaces[t.Name.Space]
	switch {
	case editor:
	// An unprefixed element under a root written with a prefix (<s:svg xmlns:s="...">) is in no
	// namespace, and a browser draws nothing for it.
	case t.Name.Space != svgNamespace:
		return svgElementNamespace
	case !svgElements[t.Name.Local]:
		return svgElementNotAllowed
	}
	for _, a := range t.Attr {
		if rule := checkSVGAttribute(a, editor); rule != "" {
			return rule
		}
	}
	return ""
}

// checkSVGAttribute handles a single attribute. Editor elements may use arbitrary unprefixed names, but values follow the same rules.
func checkSVGAttribute(a xml.Attr, onEditorElement bool) svgRule {
	switch {
	case svgEditorNamespaces[a.Name.Space]:
		return ""
	case a.Name.Space == "xmlns":
		// Namespaces in XML reserves xml for the XML namespace and xmlns for none, keeps both URIs from other
		// prefixes and allows no empty prefixed binding. Go enforces none of this: it reads xml: names in the
		// XML namespace whatever xmlns:xml says, and resolves a prefix bound to "" to no namespace. A browser
		// refuses each such file.
		if a.Name.Local == "xml" {
			if a.Value != xmlNamespace {
				return svgNamespaceDeclaration
			}
		} else if strings.EqualFold(a.Name.Local, "xlink") {
			// An HTML parser reads xlink: attributes in the XLink namespace whatever xmlns:xlink says, as it
			// reads xml: ones in the XML namespace. Go reads them in the namespace bound here, so an xlink
			// prefix bound to an editor namespace would carry an xlink:href that is never checked. The HTML
			// parser also lowercases attribute names, so XLINK:href is xlink:href there: any letter case counts.
			if a.Value != xlinkNamespace {
				return svgXLinkPrefix
			}
		} else if a.Name.Local == "xmlns" || a.Value == "" || a.Value == xmlNamespace || a.Value == xmlnsNamespace {
			return svgNamespaceDeclaration
		}
	case a.Name.Space == "" && a.Name.Local == "xmlns":
		// An editor namespace as the default would make every unprefixed child an editor element, whose
		// name is not checked, and an HTML parser ignores xmlns. Editor namespaces pass only with a prefix.
		if a.Value != svgNamespace {
			return svgDefaultNamespace
		}
	case a.Name.Space == xmlNamespace:
		if a.Name.Local != "space" && a.Name.Local != "lang" {
			return svgAttributeNamespace
		}
	case a.Name.Space == xlinkNamespace:
		if a.Name.Local != "href" && a.Name.Local != "title" {
			return svgAttributeNamespace
		}
	case a.Name.Space != "":
		// Covers attributes wrongly placed in the SVG namespace—real SVG attributes have no namespace URI.
		return svgAttributeNamespace
	case onEditorElement:
		// Event handlers are refused everywhere, even where a browser would not run them.
		if strings.HasPrefix(strings.ToLower(a.Name.Local), "on") {
			return svgAttributeNotAllowed
		}
	case strings.HasPrefix(a.Name.Local, "data-"), svgAttributes[a.Name.Local]:
	default:
		return svgAttributeNotAllowed
	}
	return checkSVGValue(a)
}

// checkSVGValue inspects the attribute string after the decoder expanded character references, matching browser interpretation.
func checkSVGValue(a xml.Attr) svgRule {
	v := a.Value
	// Escapes like u\72l( could disguise url( or forbidden function names from later scans.
	if strings.Contains(v, `\`) {
		return svgBackslash
	}
	// An editor element takes any unprefixed name, and an HTML parser lowercases attribute names, so HREF and
	// STYLE are href and style there.
	isHref := strings.EqualFold(a.Name.Local, "href") && (a.Name.Space == "" || a.Name.Space == xlinkNamespace)
	if isHref && !svgLocalHref.MatchString(v) {
		return svgExternalHref
	}
	if len(svgURLOpen.FindAllStringIndex(v, -1)) != len(svgLocalURL.FindAllStringIndex(v, -1)) {
		return svgExternalURL
	}
	if a.Name.Space == "" && strings.EqualFold(a.Name.Local, "style") && svgStyleDanger.MatchString(v) {
		return svgStyleText
	}
	if a.Name.Space == "" && svgLabelAttributes[a.Name.Local] {
		return ""
	}
	for _, fn := range svgFunctionName.FindAllString(v, -1) {
		if !svgCSSFunctions[strings.ToLower(strings.TrimSuffix(fn, "("))] {
			return svgCSSFunction
		}
	}
	return ""
}

// svgPaintServers lists elements whose definitions are rasterized repeatedly for each referencing element.
var svgPaintServers = setOf(`clipPath mask pattern`)

// svgTree builds an in-order index while parsing so structural rules run after all ids are collected. Parents always precede children.
type svgTree struct {
	parent []int      // index of parent node, -1 at root
	local  []string   // SVG local name when in SVG namespace, otherwise ""
	id     []string   // unprefixed id attribute (the only id counted here)
	refs   [][]string // href targets and url(#id) references from other attributes
	paint  [][]string // fill, stroke, or style url(#id) values inherited by descendants
	uses   []string   // href targets on <use> elements
	useAt  []int      // index of the <use> element for each entry in uses
	nUses  int        // count of <use> elements whether or not href is set
	open   []int      // stack of elements awaiting end tags
}

func (r *svgTree) start(t xml.StartElement) svgRule {
	i := len(r.parent)
	parent := -1
	if len(r.open) > 0 {
		parent = r.open[len(r.open)-1]
	}
	r.open = append(r.open, i)
	local := ""
	if inSVGNamespace(t.Name.Space) {
		local = t.Name.Local
	}
	id := ""
	var refs, paint []string
	for _, a := range t.Attr {
		if a.Name.Space != "" && a.Name.Space != xlinkNamespace {
			continue
		}
		if a.Name.Space == "" && a.Name.Local == "id" {
			id = a.Value
		}
		if a.Name.Local == "href" {
			// checkSVGValue already enforced #id form.
			target := strings.TrimPrefix(a.Value, "#")
			refs = append(refs, target)
			if local == "use" {
				r.uses = append(r.uses, target)
				r.useAt = append(r.useAt, i)
			}
		}
		inherited := a.Name.Space == "" && (a.Name.Local == "fill" || a.Name.Local == "stroke" || a.Name.Local == "style")
		for _, m := range svgLocalURL.FindAllStringSubmatch(a.Value, -1) {
			if inherited {
				paint = append(paint, m[1])
			} else {
				refs = append(refs, m[1])
			}
		}
	}
	r.parent = append(r.parent, parent)
	r.local = append(r.local, local)
	r.id = append(r.id, id)
	r.refs = append(r.refs, refs)
	r.paint = append(r.paint, paint)
	if local == "use" {
		if r.nUses++; r.nUses > svgMaxUses {
			return svgTooManyUses
		}
	}
	return ""
}

func (r *svgTree) end() {
	if len(r.open) > 0 {
		r.open = r.open[:len(r.open)-1]
	}
}

// check enforces structural rules across the indexed tree.
func (r *svgTree) check() svgRule {
	byID := make(map[string]int, len(r.id))
	for i, id := range r.id {
		if id == "" {
			continue
		}
		if _, dup := byID[id]; dup {
			return svgDuplicateID
		}
		byID[id] = i
	}

	// holdsUse[i] marks element i as containing a <use> somewhere in its subtree. Because children follow parents in the
	// slice, scanning backward visits every descendant before its ancestor.
	// holdsServer[i] marks element i as being or containing a clip path, mask or pattern, the same way.
	holdsUse := make([]bool, len(r.parent))
	holdsServer := make([]bool, len(r.parent))
	for i := len(r.parent) - 1; i >= 0; i-- {
		holdsUse[i] = holdsUse[i] || r.local[i] == "use"
		holdsServer[i] = holdsServer[i] || svgPaintServers[r.local[i]]
		if holdsUse[i] && r.parent[i] >= 0 {
			holdsUse[r.parent[i]] = true
		}
		if holdsServer[i] && r.parent[i] >= 0 {
			holdsServer[r.parent[i]] = true
		}
	}
	// When a <use> targets its own subtree, holdsUse flags the target and chain detection fires.
	for _, use := range r.uses {
		target, ok := byID[use]
		if !ok {
			return svgUseMissingID
		}
		if holdsUse[target] {
			return svgUseChain
		}
	}

	pointsAtPaintServer := func(ids []string) bool {
		for _, id := range ids {
			if target, ok := byID[id]; ok && svgPaintServers[r.local[target]] {
				return true
			}
		}
		return false
	}
	// Forward scan threads two flags. inServer[i]: i is or lies inside clipPath, mask, or pattern. inherits[i]: i or an
	// ancestor paints with a clip path, mask or pattern through fill, stroke or style, which paint-server descendants inherit.
	inServer := make([]bool, len(r.parent))
	inherits := make([]bool, len(r.parent))
	for i, p := range r.parent {
		isServer := svgPaintServers[r.local[i]]
		if isServer && p >= 0 && inherits[p] {
			return svgNestedPaintServer
		}
		inServer[i] = isServer || (p >= 0 && inServer[p])
		inherits[i] = (p >= 0 && inherits[p]) || pointsAtPaintServer(r.paint[i])
		if !inServer[i] {
			continue
		}
		if r.local[i] == "use" {
			return svgUseInPaintServer
		}
		if pointsAtPaintServer(r.refs[i]) || pointsAtPaintServer(r.paint[i]) {
			return svgNestedPaintServer
		}
	}
	// The copy a <use> makes inherits fill, stroke and style from the <use>, not from the target's ancestors. A <use>
	// that paints with a clip path, mask or pattern, itself or through an ancestor, must not copy one of them.
	// Overrides inside the target are not read, as for a plain ancestor.
	for k, use := range r.uses {
		if inherits[r.useAt[k]] && holdsServer[byID[use]] {
			return svgNestedPaintServer
		}
	}
	return ""
}
