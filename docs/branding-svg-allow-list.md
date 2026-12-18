# Branding: SVG Files

This document covers policy for SVG logos and tab icons and records the exact allow-lists
that the core-bff SVG checker enforces. For other file-slot requirements, see
[Branding, File Slots](branding.md#file-slots).

## Rules

When an upload uses constructs that are not on the allow-list, validation fails and the
administrator must re-export the artwork ([SVG Logos from Design Tools](branding-admin.md#svg-logos-from-design-tools)
says which exports were tested). Illustration tools are granted one carve-out: the
editor namespace URIs under [allow-list](#allow-list). Elements and attributes in those
namespaces may remain, but every descendant is still validated. No other exceptions apply—external
URLs, `<style>` nodes, scripts, and event handlers are always blocked.
An element in an editor namespace gets no element-name check; its attributes in no namespace are
still checked. Editor namespaces are accepted only when bound to a prefix, such as
`xmlns:inkscape="..."`: a default `xmlns` other than the SVG namespace, `xmlns=""` included, is
refused. So is a namespace declaration that XML does not allow, which Go's decoder accepts: `xmlns:xml`
bound to anything but `http://www.w3.org/XML/1998/namespace`, any declaration of the `xmlns` prefix,
another prefix bound to the XML namespace or to `http://www.w3.org/2000/xmlns/`, and an
empty prefixed binding such as `xmlns:a=""`. `xmlns:xlink` bound to anything but
`http://www.w3.org/1999/xlink` is refused too: an HTML parser reads `xlink:` attributes in the XLink
namespace whatever the prefix is bound to, so an `xlink` prefix bound to an editor namespace would
carry an `xlink:href` that is never checked. The prefix counts in any letter case (`xmlns:XLINK`
included), because an HTML parser lowercases attribute names and so reads `XLINK:href` as `xlink:href`.
The values of attributes in an editor namespace are not checked (an `rdf:resource` URL, for one):
browsers do not act on attributes in these namespaces.

- Validation uses a hardened XML pipeline with entity expansion disabled. DOCTYPE and ENTITY
  are disallowed; the only processing instruction allowed is the optional `xml` declaration; the
  document must contain a single root `<svg>` in the SVG namespace
  (`xmlns="http://www.w3.org/2000/svg"`). A root without it parses, but an image of it shows nothing.
  Every other element must be in the SVG namespace or an editor namespace: under a root written with
  a prefix and no default `xmlns` (`<s:svg xmlns:s="http://www.w3.org/2000/svg">`), an unprefixed child
  such as `<rect>` is in no namespace and is refused, as a browser draws nothing for it; `<s:rect>` is
  accepted.
- The file must be UTF-8, with no control character from U+0000 to U+001F other than tab, line feed
  and carriage return, and no U+FFFE or U+FFFF (XML 1.0 allows neither; Go's decoder does not check
  them in a comment). A numeric character reference must name a character XML allows: Go's decoder
  turns one to a surrogate (`&#xD800;`, `&#55296;`) into U+FFFD, so such a reference is refused as not
  well-formed, wherever it is written (in a comment or a CDATA section too).
- An XML declaration, if there is one, must be `<?xml version="1.0"`, then optionally
  ` encoding="UTF-8"` (any letter case) and ` standalone="yes"` or ` standalone="no"`, in that order,
  with one space before each, no space around `=`, single or double quotes, and `?>` (one space before
  it is allowed). Go's XML decoder and browsers read other forms differently: Go ignores a spaced
  `encoding = "..."`, a browser does not.
- SVG files are served as `image/svg+xml; charset=utf-8`. The header charset wins over any encoding
  the file declares, so a browser that opens the file reads it as UTF-8, as the checker did.
- A comment that holds `<` or `>` is refused: an HTML parser can end a comment early (at `<!-->`, for
  one), so its content could read as markup there.
- A CDATA section that holds `<` or `>` is refused. Under an element inside `<desc>` or `<title>`, and
  under a root written with a prefix (`<svg:svg>`), an HTML parser reads the content as HTML and ends a
  CDATA section at its first `>` (in a `<title>` there, the text runs to `</title>`), so its content
  could read as markup there.
- Allowed markup is limited to elements, attributes, and CSS functions enumerated in the
  [allow-list](#allow-list); anything beyond that set is rejected. Backslash characters are forbidden
  inside attribute values. Failure messages do not reproduce the user's submitted SVG.
- Six structural checks each produce specific admin text,
  `the file is not an accepted SVG: <structure rule>`, where the structure rule is one of:
  - `more than 32 <use> elements`;
  - `a <use> that points to content holding another <use>`;
  - `a <use> pointing to an id not in the file`;
  - `duplicate ids`;
  - `a <use> inside a clip path, mask or pattern`;
  - `a clip path, mask or pattern that refers to another one` (inherited fill, stroke and style
    references count, including those a `<use>` passes to the copy it makes of a target that holds a
    clip path, mask or pattern).
- On an element in an editor namespace, an unprefixed attribute may have any name except one that
  starts with `on` (in any letter case), and its value is checked like any other attribute value. An
  `href` or `style` there is checked as `href` or `style` in any letter case (`HREF` included), because
  an HTML parser lowercases attribute names. Other attribute names keep their letter case, so an `ID`
  there is not read as an id.
- No rule limits rendering cost. These are not checked: filter regions, blur radius (`stdDeviation`),
  morphology `radius`, the number of filter primitives in one `<filter>`, the CSS filter functions the
  allow-list accepts in a `filter` or `style` value (`blur()`, `brightness()`, `contrast()`,
  `drop-shadow()`, `grayscale()`, `hue-rotate()`, `invert()`, `opacity()`, `saturate()` and `sepia()`),
  their arguments and how many one value chains, and the number of elements within 128 KiB. A costly
  file can slow or freeze the page for everyone who views it. That is accepted because only someone who
  can set the brand can set a file: dashboard admins on Settings > Branding, and cluster admins with
  `oc` or GitOps ([Branding](branding.md)). No browser measurement of render cost was run. To take such
  a file out, restore default branding or replace the brand
  ([Set a Brand with oc or GitOps](branding-admin.md#set-a-brand-with-oc-or-gitops)).
- These are also refused, with the general text in the next bullet: an element nested more than 128
  levels deep (the root `<svg>` is level 1), a file that starts with a UTF-8 byte order mark, an
  attribute given twice on one element (compared after namespace prefixes are resolved), a start tag
  with no white space between two attributes (`<rect width="1"height="1"/>`, which Go's decoder
  accepts), an element
  name, attribute name or declared prefix whose prefix or local part is not a valid XML name on its own
  (it starts with a digit, `-` or `.`, or a colon leads or trails it), text other
  than literal whitespace (a CDATA section or a character reference included) or a second element
  outside the root `<svg>`, and an XML declaration that is not the
  first thing in the file; and, from the bullets above, a control character, U+FFFE or U+FFFF, an XML declaration in
  another form, a comment or a CDATA section holding `<` or `>`, a root outside the SVG namespace and a default `xmlns`
  other than the SVG namespace, a namespace declaration XML does not allow, and an `xlink` prefix
  bound to a namespace other than XLink.
- All remaining SVG validation failures report: `the file is not an accepted SVG (logos may not contain scripts, event handlers, external references or style blocks)`.

## Allow-List

```text
Elements:
svg g defs title desc metadata symbol use
path rect circle ellipse line polyline polygon
text tspan textPath
linearGradient radialGradient stop pattern clipPath mask
filter feGaussianBlur feOffset feBlend feColorMatrix feFlood
feComposite feMerge feMergeNode feDropShadow feMorphology

Attributes:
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
role aria-label aria-hidden focusable lang
Also allowed: data-* attributes; xmlns and xmlns:* declarations other than those refused under Rules; xml:space and xml:lang;
xlink:href and xlink:title (only in the xlink namespace). Any other namespaced attribute is refused.

Editor namespaces (elements and attributes in them are tolerated, their children are still checked):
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
http://schemas.microsoft.com/visio/2003/SVGExtensions/

CSS functions in attribute values (compared in lower case):
url
rgb rgba hsl hsla hwb lab lch oklab oklch color
calc min max clamp var
matrix matrix3d translate translatex translatey
scale scalex scaley rotate skew skewx skewy
blur brightness contrast drop-shadow grayscale
hue-rotate invert opacity saturate sepia
The CSS function check skips id, class, role, aria-label and lang.

Patterns:
every url( must be url(#id):  (?i)url\s*\(\s*['"]?#([A-Za-z0-9_.:-]+)['"]?\s*\)
href and xlink:href only #id: ^#[A-Za-z0-9_.:-]+$
refused in a style attribute: (?i)@import|expression\s*\(|javascript:|behavior\s*:|-moz-binding
```
