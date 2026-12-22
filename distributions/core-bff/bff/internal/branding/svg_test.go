package branding

import (
	"bufio"
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"unicode"
	"unicode/utf8"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// svgAllowListDoc is the design doc's allow-list, read by TestSVGAllowListIsTheDesignDocs.
const svgAllowListDoc = "../../../../../docs/branding-svg-allow-list.md"

// svgOK is a small file that passes; the inline cases below add one construct to it.
const svgOK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect id="r" width="10" height="10" fill="#06c"/>%s</svg>`

func svgWith(inner string) []byte { return []byte(strings.Replace(svgOK, "%s", inner, 1)) }

// The admin-facing texts, written out: the admin sees them and the design doc names them.
var svgTexts = []string{
	"the file is not an accepted SVG (logos may not contain scripts, event handlers, external references or style blocks)",
	"the file is not an accepted SVG: more than 32 <use> elements",
	"the file is not an accepted SVG: a <use> that points to content holding another <use>",
	"the file is not an accepted SVG: a <use> pointing to an id not in the file",
	"the file is not an accepted SVG: duplicate ids",
	"the file is not an accepted SVG: a <use> inside a clip path, mask or pattern",
	"the file is not an accepted SVG: a clip path, mask or pattern that refers to another one",
}

func readSVGs(t testing.TB, dir string) map[string][]byte {
	t.Helper()
	paths, err := filepath.Glob(filepath.Join("testdata", "svg", dir, "*.svg"))
	require.NoError(t, err)
	files := map[string][]byte{}
	for _, p := range paths {
		data, err := os.ReadFile(p)
		require.NoError(t, err)
		files[filepath.Base(p)] = data
	}
	return files
}

// svgToolMarkers read the tool and version a file names in its own bytes: the generator comment Adobe
// Illustrator writes and the inkscape:version attribute Inkscape writes.
var svgToolMarkers = []struct {
	tool string
	re   *regexp.Regexp
}{
	{"Adobe Illustrator", regexp.MustCompile(`<!-- Generator: Adobe Illustrator ([0-9][0-9.]*),`)},
	{"Inkscape", regexp.MustCompile(`inkscape:version="([0-9][0-9.]*)`)},
}

// svgToolOf gives "<tool> <version>" from the file's own bytes, or "" when the file names none or more than one.
func svgToolOf(data []byte) string {
	var found []string
	for _, m := range svgToolMarkers {
		if v := m.re.FindSubmatch(data); v != nil {
			found = append(found, m.tool+" "+string(v[1]))
		}
	}
	if len(found) != 1 {
		return ""
	}
	return found[0]
}

// Handwritten files in the shapes design tools write: editor namespaces and metadata, layer names, paint
// servers, symbols and <use>. No tool exported them; testdata/svg/exports holds files a tool wrote.
func TestSVGAcceptsHandwrittenEditorShapes(t *testing.T) {
	files := readSVGs(t, "handwritten/accept")
	require.Contains(t, files, "inkscape-shape.svg", "a handwritten file in the shape Inkscape writes, with its editor metadata")
	require.Len(t, files, 6)
	for name, data := range files {
		t.Run(name, func(t *testing.T) {
			assert.Empty(t, svgToolOf(data), "a handwritten file names no tool version")
			assert.Equal(t, svgRule(""), checkSVG(data))
			assert.Empty(t, fileProblem(".svg", data))
		})
	}
}

// svgRepoCopies names the source of every repo copy in testdata/svg/exports and testdata/svg/unmarked. Each was
// copied from the repo at commit e64457d2d9 and compared byte for byte with its source (cmp). Not test data:
// files Inkscape 1.4.4 wrote from its command line out of repo logos; such an export keeps the source's
// markers (an older inkscape:version, or the source's Illustrator comment), so it does not show which tool
// and version wrote it.
var svgRepoCopies = map[string]string{
	"exports/accept/odh-logo.svg":                            "frontend/src/images/odh-logo.svg",
	"exports/accept/airflow.svg":                             "frontend/src/images/airflow.svg",
	"exports/accept/superset.svg":                            "frontend/src/images/superset.svg",
	"exports/refuse/rhoai-logo.svg":                          "frontend/src/images/rhoai-logo.svg",
	"exports/refuse/RHOAI-Noconnections-RGB.svg":             "packages/data-connect-hub/frontend/src/images/RHOAI-Noconnections-RGB.svg",
	"unmarked/accept/red-hat-ai-light.svg":                   "distributions/base/src/images/red-hat-ai-light.svg",
	"unmarked/refuse/odh-favicon.svg":                        "frontend/src/images/odh-favicon.svg",
	"unmarked/refuse/Patternfly-Logo.svg":                    "packages/gen-ai/frontend/src/app/bgimages/Patternfly-Logo.svg",
	"unmarked/refuse/jupyter.svg":                            "frontend/src/images/jupyter.svg",
	"unmarked/refuse/Illustration-Learning_path-Teal-RH.svg": "frontend/src/images/Illustration-Learning_path-Teal-RH.svg",
}

// svgToolSaves records the files in testdata/svg/exports that a person saved by hand in a design tool,
// not copies of repo files. The tool and version are in the file's own bytes; the date, source and steps
// are as stated by that person. Each was copied unchanged (cmp) from the file the person handed over.
var svgToolSaves = map[string]svgHandExport{
	"exports/accept/odh-logo.inkscape.svg": {
		tool: "Inkscape 1.4.4 (dcaf3e7, 2026-05-05) on macOS", date: "2026-12-16",
		source: "frontend/src/images/odh-logo.svg", options: "File > Open, then File > Save As, Inkscape SVG",
	},
}

func TestSVGRepoCopiesNameTheirSource(t *testing.T) {
	files := map[string][]byte{}
	for _, dir := range []string{"exports/accept", "exports/refuse", "unmarked/accept", "unmarked/refuse"} {
		for name, data := range readSVGs(t, dir) {
			files[dir+"/"+name] = data
		}
	}
	want := slices.Concat(slices.Collect(maps.Keys(svgRepoCopies)), slices.Collect(maps.Keys(svgToolSaves)))
	slices.Sort(want)
	assert.Equal(t, want, slices.Sorted(maps.Keys(files)),
		"every file is listed once, in svgRepoCopies or svgToolSaves, and every listed file exists")
	for name, rec := range svgToolSaves {
		tool := svgToolOf(files[name])
		assert.True(t, tool != "" && strings.HasPrefix(rec.tool, tool), "%s: its bytes name %q, the record %q", name, tool, rec.tool)
	}
}

// svgHandExport records an export a person made by hand in a design tool. The file names no tool or
// version, so both are as stated by that person, not read from the bytes.
type svgHandExport struct {
	tool, date, source, options string
	rule                        svgRule // "" for a file under accept/
}

// svgHandExports records every file in testdata/svg/exports-by-hand, each copied unchanged (cmp) from the
// export the person handed over.
var svgHandExports = map[string]svgHandExport{
	"accept/odh-logo.figma.svg": {
		tool: "Figma desktop app 126.12.8 on macOS (version from the app's Info.plist)", date: "2026-12-16",
		source: "frontend/src/images/odh-logo.svg", options: "default SVG export options",
	},
	"accept/rhoai-logo.figma.svg": {
		tool: "Figma desktop app 126.12.8 on macOS (version from the app's Info.plist)", date: "2026-12-16",
		source: "frontend/src/images/rhoai-logo.svg, the logo's group", options: "default SVG export options",
	},
	// Its bytes name both Inkscape 1.4.4 and the source's Adobe Illustrator 27.4.1, and it keeps the source's
	// <style>: an Inkscape re-save does not take Illustrator's style block out.
	"refuse/rhoai-logo.inkscape.svg": {
		tool: "Inkscape 1.4.4 (dcaf3e7, 2026-05-05) on macOS", date: "2026-12-16",
		source: "frontend/src/images/rhoai-logo.svg", options: "File > Open, then File > Save As, Inkscape SVG",
		rule: svgElementNotAllowed,
	},
}

// Exports made by hand: the files carry no tool marker, so svgHandExports holds what the person who exported
// them stated. A file that names its tool version belongs in testdata/svg/exports.
func TestSVGHandExports(t *testing.T) {
	files := map[string][]byte{}
	for _, dir := range []string{"accept", "refuse"} {
		for name, data := range readSVGs(t, "exports-by-hand/"+dir) {
			files[dir+"/"+name] = data
		}
	}
	assert.Equal(t, slices.Sorted(maps.Keys(svgHandExports)), slices.Sorted(maps.Keys(files)),
		"every file in testdata/svg/exports-by-hand is recorded in svgHandExports, and every record has its file")
	for name, rec := range svgHandExports {
		t.Run(name+" "+rec.tool, func(t *testing.T) {
			data, ok := files[name]
			require.True(t, ok, "testdata/svg/exports-by-hand/%s is missing", name)
			require.NotEmpty(t, rec.tool)
			require.NotEmpty(t, rec.date)
			require.NotEmpty(t, rec.source)
			require.NotEmpty(t, rec.options)
			assert.Empty(t, svgToolOf(data), "a file that names its tool version belongs in testdata/svg/exports")
			assert.Equal(t, rec.rule == "", strings.HasPrefix(name, "accept/"), "accepted files are under accept/, refused ones under refuse/")
			assert.Equal(t, rec.rule, checkSVG(data))
			if rec.rule == "" {
				assert.Empty(t, fileProblem(".svg", data))
			} else {
				assert.Equal(t, rec.rule.text(), fileProblem(".svg", data))
			}
		})
	}
}

// svgToolExportRefusals is the rule each refused tool export breaks first.
var svgToolExportRefusals = map[string]svgRule{
	"rhoai-logo.svg":              svgElementNotAllowed, // <style>
	"RHOAI-Noconnections-RGB.svg": svgElementNotAllowed, // <style>
}

// Files a design tool wrote, copied unchanged from the repo (svgRepoCopies names each source). The
// tool and version in each subtest name come from the file's own bytes; a file here that names none fails.
func TestSVGToolExports(t *testing.T) {
	accepted, refused := readSVGs(t, "exports/accept"), readSVGs(t, "exports/refuse")
	tools := map[string]bool{}
	for name, data := range accepted {
		tool := svgToolOf(data)
		require.NotEmpty(t, tool, "testdata/svg/exports/accept/%s names no tool and version", name)
		tools["accepted "+strings.Fields(tool)[0]] = true
		t.Run(name+" "+tool, func(t *testing.T) {
			assert.Equal(t, svgRule(""), checkSVG(data))
			assert.Empty(t, fileProblem(".svg", data))
		})
	}
	for name := range refused {
		assert.Contains(t, svgToolExportRefusals, name, "testdata/svg/exports/refuse/%s has no expected rule", name)
	}
	for name, rule := range svgToolExportRefusals {
		data, ok := refused[name]
		require.True(t, ok, "testdata/svg/exports/refuse/%s is missing", name)
		tool := svgToolOf(data)
		require.NotEmpty(t, tool, "testdata/svg/exports/refuse/%s names no tool and version", name)
		tools["refused "+strings.Fields(tool)[0]] = true
		t.Run(name+" "+tool, func(t *testing.T) {
			assert.Equal(t, rule, checkSVG(data))
			assert.Equal(t, rule.text(), fileProblem(".svg", data))
		})
	}
	assert.True(t, tools["accepted Inkscape"], "an accepted Inkscape export")
	assert.True(t, tools["refused Adobe"], "a refused Adobe Illustrator export")
}

// svgUnmarkedRefusals is the rule each refused unmarked repo file breaks first.
var svgUnmarkedRefusals = map[string]svgRule{
	"odh-favicon.svg":                        svgDeclaration,
	"Patternfly-Logo.svg":                    svgDuplicateID,
	"jupyter.svg":                            svgAttributeNamespace,    // figma:type
	"Illustration-Learning_path-Teal-RH.svg": svgProcessingInstruction, // <?xpacket?>
}

// Files from the repo, copied unchanged, that do not name the tool and version that wrote them, so they are
// not called exports. svgRepoCopies names each source.
func TestSVGUnmarkedRepoFiles(t *testing.T) {
	accepted, refused := readSVGs(t, "unmarked/accept"), readSVGs(t, "unmarked/refuse")
	require.NotEmpty(t, accepted)
	for name, data := range accepted {
		t.Run(name, func(t *testing.T) {
			assert.Empty(t, svgToolOf(data), "a file that names its tool version belongs in testdata/svg/exports")
			assert.Equal(t, svgRule(""), checkSVG(data))
			assert.Empty(t, fileProblem(".svg", data))
		})
	}
	for name := range refused {
		assert.Contains(t, svgUnmarkedRefusals, name, "testdata/svg/unmarked/refuse/%s has no expected rule", name)
	}
	for name, rule := range svgUnmarkedRefusals {
		t.Run(name, func(t *testing.T) {
			data, ok := refused[name]
			require.True(t, ok, "testdata/svg/unmarked/refuse/%s is missing", name)
			assert.Empty(t, svgToolOf(data), "a file that names its tool version belongs in testdata/svg/exports")
			assert.Equal(t, rule, checkSVG(data))
			assert.Equal(t, rule.text(), fileProblem(".svg", data))
		})
	}
}

// Each hostile file adds one construct to an otherwise accepted file, and is refused by the rule for that
// construct, not by accident.
var svgHostileFiles = map[string]svgRule{
	// Scripts and event handlers
	"script.svg":                          svgElementNotAllowed,
	"script-in-metadata.svg":              svgElementNotAllowed,
	"script-in-editor-element.svg":        svgElementNotAllowed,
	"script-prefixed-svg-namespace.svg":   svgElementNotAllowed,
	"script-mixed-case.svg":               svgElementNotAllowed,
	"event-handler.svg":                   svgAttributeNotAllowed,
	"event-handler-mixed-case.svg":        svgAttributeNotAllowed,
	"event-handler-on-editor-element.svg": svgAttributeNotAllowed,
	"animate-href.svg":                    svgElementNotAllowed,
	// Links and references to other files
	"external-link.svg":                       svgElementNotAllowed,
	"use-external-file.svg":                   svgExternalHref,
	"use-same-origin-path.svg":                svgExternalHref,
	"use-protocol-relative.svg":               svgExternalHref,
	"href-javascript.svg":                     svgExternalHref,
	"href-javascript-character-reference.svg": svgExternalHref,
	"href-data-url.svg":                       svgExternalHref,
	"href-leading-no-break-space.svg":         svgExternalHref,
	"xlink-href-external.svg":                 svgExternalHref,
	"xlink-other-attribute.svg":               svgAttributeNamespace,
	"xlink-prefix-bound-elsewhere.svg":        svgXLinkPrefix,
	"xlink-prefix-bound-to-editor.svg":        svgXLinkPrefix,
	"attribute-in-svg-namespace.svg":          svgAttributeNamespace,
	"xml-base.svg":                            svgAttributeNamespace,
	"url-external.svg":                        svgExternalURL,
	"url-external-in-style.svg":               svgExternalURL,
	"url-data.svg":                            svgExternalURL,
	"url-local-then-external.svg":             svgExternalURL,
	"image.svg":                               svgElementNotAllowed,
	"image-in-editor-element.svg":             svgElementNotAllowed,
	"fe-image.svg":                            svgElementNotAllowed,
	"foreign-object.svg":                      svgElementNotAllowed,
	"xinclude.svg":                            svgElementNamespace,
	"xhtml-default-namespace.svg":             svgElementNamespace,
	"unbound-prefix.svg":                      svgElementNamespace,
	"element-in-xmlns-namespace.svg":          svgNamespaceDeclaration,
	// An HTML parser lowercases attribute names, so it reads XLINK:href as xlink:href, in the XLink namespace.
	"xlink-prefix-upper-case-bound-to-editor.svg": svgXLinkPrefix,
	// An editor element takes any unprefixed name, and an HTML parser reads HREF and STYLE as href and style.
	"href-upper-case-on-editor-element.svg":  svgExternalHref,
	"style-upper-case-on-editor-element.svg": svgStyleText,
	// An editor namespace as the default would make every unprefixed child an editor element, whose name
	// is not checked; an HTML parser ignores xmlns and reads script, foreignObject or iframe as markup.
	"default-namespace-editor-script.svg":         svgDefaultNamespace,
	"default-namespace-editor-foreign-object.svg": svgDefaultNamespace,
	"default-namespace-editor-iframe.svg":         svgDefaultNamespace,
	"default-namespace-other-editor.svg":          svgDefaultNamespace,
	// Namespaces in XML reserves the prefixes xml and xmlns and their URIs, and allows no empty prefixed
	// binding. Go does not enforce this; a browser's XML parser refuses each of these files.
	"namespace-prefix-bound-to-xml.svg":   svgNamespaceDeclaration,
	"namespace-xml-bound-to-editor.svg":   svgNamespaceDeclaration,
	"namespace-xmlns-prefix-declared.svg": svgNamespaceDeclaration,
	"namespace-prefix-bound-to-xmlns.svg": svgNamespaceDeclaration,
	"namespace-prefix-empty.svg":          svgNamespaceDeclaration,
	// Go checks a whole name as an XML Name and then splits it at its colon. Namespaces in XML requires each part
	// to be an NCName, so such a document is not namespace-well-formed and a namespace-aware parser may refuse it.
	"name-element-local-starts-with-digit.svg":    svgQualifiedName,
	"name-element-local-starts-with-dot.svg":      svgQualifiedName,
	"name-attribute-local-starts-with-hyphen.svg": svgQualifiedName,
	"name-attribute-leading-colon.svg":            svgQualifiedName,
	"name-prefix-starts-with-digit.svg":           svgQualifiedName,
	// Style
	"style-element.svg":           svgElementNotAllowed,
	"style-element-import.svg":    svgElementNotAllowed,
	"style-import.svg":            svgStyleText,
	"style-expression.svg":        svgStyleText,
	"style-moz-binding.svg":       svgStyleText,
	"style-javascript.svg":        svgStyleText,
	"style-on-editor-element.svg": svgStyleText,
	"css-function-image-set.svg":  svgCSSFunction,
	"css-function-attr.svg":       svgCSSFunction,
	"css-function-mixed-case.svg": svgCSSFunction,
	// Layer names with parentheses, as editors write them, read as a CSS function call. The CSS function
	// check skips only the doc's five label attributes, so data-* values are checked too.
	"data-name-with-parentheses.svg": svgCSSFunction,
	"backslash.svg":                  svgBackslash,
	"attribute-mixed-case.svg":       svgAttributeNotAllowed,
	// The XML read
	"doctype.svg":                           svgDeclaration,
	"entity-expansion.svg":                  svgDeclaration,
	"entity-external.svg":                   svgDeclaration,
	"attlist-default-handler.svg":           svgDeclaration,
	"entity-undeclared.svg":                 svgNotWellFormed,
	"processing-instruction-stylesheet.svg": svgProcessingInstruction,
	"processing-instruction-inside.svg":     svgProcessingInstruction,
	"xml-declaration-not-first.svg":         svgProcessingInstruction,
	"encoding-not-utf8.svg":                 svgNotWellFormed,
	// Go reads the encoding only from the exact text encoding=, a browser also from encoding = "...". A
	// Shift_JIS reader joins the last byte of a UTF-8 character with the ] after it, so ]]> does not end
	// the CDATA section there.
	"encoding-spaced-equals.svg":       svgXMLDeclarationForm,
	"multibyte-before-cdata-end.svg":   svgXMLDeclarationForm,
	"declaration-extra-attribute.svg":  svgXMLDeclarationForm,
	"comment-ends-early-in-html.svg":   svgCommentMarkup,
	"cdata-ends-early-in-html.svg":     svgCDATAMarkup,
	"comment-with-u-fffe.svg":          svgNotXMLCharacter,
	"comment-with-u-ffff.svg":          svgNotXMLCharacter,
	"second-root.svg":                  svgSecondRoot,
	"trailing-text.svg":                svgTextOutsideRoot,
	"trailing-cdata.svg":               svgTextOutsideRoot,
	"trailing-cdata-whitespace.svg":    svgTextOutsideRoot,
	"trailing-character-reference.svg": svgTextOutsideRoot,
	"root-html.svg":                    svgRootNotSVG,
	"root-editor-namespace.svg":        svgRootNotSVG,
	"root-mixed-case.svg":              svgRootNotSVG,
	"root-without-namespace.svg":       svgRootNamespace,
	"duplicate-attribute.svg":          svgDuplicateAttribute,
	"not-well-formed.svg":              svgNotWellFormed,
	// Structure
	"use-chain.svg":                      svgUseChain,
	"use-self.svg":                       svgUseChain,
	"use-of-use.svg":                     svgUseChain,
	"use-missing-id.svg":                 svgUseMissingID,
	"duplicate-id.svg":                   svgDuplicateID,
	"use-in-clip-path.svg":               svgUseInPaintServer,
	"use-in-pattern.svg":                 svgUseInPaintServer,
	"mask-refers-to-pattern.svg":         svgNestedPaintServer,
	"pattern-inherited-fill.svg":         svgNestedPaintServer,
	"pattern-inherited-style-stroke.svg": svgNestedPaintServer,
	"pattern-template-pattern.svg":       svgNestedPaintServer,
	"pattern-filled-by-itself.svg":       svgNestedPaintServer,
	"clip-path-refers-to-clip-path.svg":  svgNestedPaintServer,
	"use-fill-into-mask.svg":             svgNestedPaintServer,
	"use-stroke-into-pattern.svg":        svgNestedPaintServer,
	"use-style-into-clip-path.svg":       svgNestedPaintServer,
	"use-ancestor-fill-into-mask.svg":    svgNestedPaintServer,
}

func TestSVGRefusesHostileFiles(t *testing.T) {
	files := readSVGs(t, "refuse")
	for name := range files {
		assert.Contains(t, svgHostileFiles, name, "testdata/svg/refuse/%s has no expected rule", name)
	}
	for name, rule := range svgHostileFiles {
		t.Run(name, func(t *testing.T) {
			data, ok := files[name]
			require.True(t, ok, "testdata/svg/refuse/%s is missing", name)
			assert.Equal(t, rule, checkSVG(data))
			problem := fileProblem(".svg", data)
			assert.Equal(t, rule.text(), problem)
			assert.Contains(t, svgTexts, problem, "the text is one of the fixed texts, so it holds no markup")
		})
	}
}

func TestSVGRefusesGeneratedFiles(t *testing.T) {
	uses := func(n int) string { return strings.Repeat(`<use href="#r"/>`, n) }
	nested := func(n int) string { return strings.Repeat("<g>", n-1) + strings.Repeat("</g>", n-1) }
	for _, tc := range []struct {
		rule string
		data []byte
		want svgRule
	}{
		{"32 <use> elements are allowed", svgWith(uses(32)), ""},
		{"a 33rd <use> is refused", svgWith(uses(33)), svgTooManyUses},
		{"a <use> without href counts too", svgWith(uses(32) + "<use/>"), svgTooManyUses},
		{"nesting 128 deep is allowed", svgWith(nested(128)), ""},
		{"nesting 129 deep is refused", svgWith(nested(129)), svgTooDeep},
		{"a byte that is not UTF-8 is refused", svgWith("<text>caf\xe9</text>"), svgNotUTF8},
		{"UTF-16 is refused", []byte("\xff\xfe<\x00s\x00v\x00g\x00/\x00>\x00"), svgNotUTF8},
		{"a UTF-8 byte order mark is refused", append([]byte{0xEF, 0xBB, 0xBF}, svgWith("")...), svgByteOrderMark},
		{"ESC in a comment is refused", svgWith("<!-- \x1b$B -->"), svgControlCharacter},
		{"ESC after a spaced ISO-2022-JP declaration is refused", append([]byte(`<?xml version="1.0" encoding = "ISO-2022-JP"?>`), svgWith("<!-- \x1b$B --></g><g><!-- \x1b(B -->")...), svgControlCharacter},
		{"a form feed is refused", svgWith("<text>a\fb</text>"), svgControlCharacter},
		{"a NUL is refused", svgWith("<text>a\x00b</text>"), svgControlCharacter},
		{"a control character in an attribute value is refused", svgWith("<rect data-x=\"\x01\"/>"), svgControlCharacter},
		// Go's decoder refuses U+FFFE and U+FFFF in text, attribute values and CDATA, but not in a comment.
		{"U+FFFE in a comment before the root is refused", append([]byte("<!-- \uFFFE -->"), svgWith("")...), svgNotXMLCharacter},
		{"U+FFFE in text is refused", svgWith("<text>a\uFFFEb</text>"), svgNotXMLCharacter},
		{"U+FFFF in an attribute value is refused", svgWith("<rect data-x=\"\uFFFF\"/>"), svgNotXMLCharacter},
		{"U+FFFE in a CDATA section is refused", svgWith("<text><![CDATA[\uFFFE]]></text>"), svgNotXMLCharacter},
		{"a character reference to U+FFFE is not well-formed", svgWith("<text>&#xFFFE;</text>"), svgNotWellFormed},
		{"a hex character reference to a surrogate in text is not well-formed", svgWith("<text>&#xD800;</text>"), svgNotWellFormed},
		{"a decimal character reference to a surrogate in text is not well-formed", svgWith("<text>&#55296;</text>"), svgNotWellFormed},
		{"a hex character reference to a surrogate in an attribute value is not well-formed", svgWith(`<rect aria-label="&#xDFFF;"/>`), svgNotWellFormed},
		{"a decimal character reference to a surrogate in an attribute value is not well-formed", svgWith(`<rect aria-label="&#55296;"/>`), svgNotWellFormed},
		{"a mixed-case hex reference to a surrogate with leading zeros is not well-formed", svgWith("<text>&#x000dBfF;</text>"), svgNotWellFormed},
		{"a character reference to U+0001 is not well-formed", svgWith("<text>&#x1;</text>"), svgNotWellFormed},
		{"a declaration with a space before = is refused", append([]byte(`<?xml version ="1.0"?>`), svgWith("")...), svgXMLDeclarationForm},
		{"a declaration with a space after = is refused", append([]byte(`<?xml version="1.0" encoding= "UTF-8"?>`), svgWith("")...), svgXMLDeclarationForm},
		{"a declaration with two spaces is refused", append([]byte(`<?xml  version="1.0"?>`), svgWith("")...), svgXMLDeclarationForm},
		{"a declaration split over lines is refused", append([]byte("<?xml version=\"1.0\"\nencoding=\"UTF-8\"?>"), svgWith("")...), svgXMLDeclarationForm},
		{"a declaration with encoding before version is refused", append([]byte(`<?xml encoding="UTF-8" version="1.0"?>`), svgWith("")...), svgXMLDeclarationForm},
		{"a declaration without version is refused", append([]byte(`<?xml encoding="UTF-8"?>`), svgWith("")...), svgXMLDeclarationForm},
		{"a declaration with mixed quotes is refused", append([]byte(`<?xml version="1.0'?>`), svgWith("")...), svgXMLDeclarationForm},
		{"a declaration with a standalone value other than yes or no is refused", append([]byte(`<?xml version="1.0" standalone="maybe"?>`), svgWith("")...), svgXMLDeclarationForm},
		{"a comment holding > is refused", svgWith("<!-- a > b -->"), svgCommentMarkup},
		{"a comment holding < is refused", svgWith("<!-- a < b -->"), svgCommentMarkup},
		{"a comment that HTML ends at <!---> is refused", svgWith("<!--->-->"), svgCommentMarkup},
		{"a CDATA section holding > is refused", svgWith("<text><![CDATA[a > b]]></text>"), svgCDATAMarkup},
		{"a CDATA section holding < is refused", svgWith("<text><![CDATA[<script>]]></text>"), svgCDATAMarkup},
		{"CDATA in an element inside <desc>, which HTML ends at >, is refused", svgWith(`<desc><g><![CDATA[><img src=x onerror=alert(1)>]]></g></desc>`), svgCDATAMarkup},
		{"CDATA with an <svg onload> in an element inside <desc> is refused", svgWith(`<desc><g><![CDATA[><svg onload=alert(1)>]]></g></desc>`), svgCDATAMarkup},
		{"CDATA in a <title> inside <desc>, which HTML ends at </title>, is refused", svgWith(`<desc><title><![CDATA[</title><img src=x onerror=alert(1)>]]></title></desc>`), svgCDATAMarkup},
		{"CDATA in an element inside <title> is refused", svgWith(`<title><g><![CDATA[><img src=x onerror=alert(1)>]]></g></title>`), svgCDATAMarkup},
		{"CDATA in a <text> inside <desc> is refused", svgWith(`<desc><text><![CDATA[><img src=x onerror=alert(1)>]]></text></desc>`), svgCDATAMarkup},
		{"CDATA in an editor element inside <desc> is refused", svgWith(`<desc><i:pgf xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/"><![CDATA[><img src=x onerror=alert(1)>]]></i:pgf></desc>`), svgCDATAMarkup},
		{"CDATA in a <desc> nested in an <svg> inside <desc> is refused", svgWith(`<desc><svg><desc><g><![CDATA[><img src=x onerror=alert(1)>]]></g></desc></svg></desc>`), svgCDATAMarkup},
		{"CDATA after an empty element in <desc>, which HTML leaves open, is refused", svgWith(`<desc><g/><![CDATA[><img src=x onerror=alert(1)>]]></desc>`), svgCDATAMarkup},
		{"CDATA between text in an element inside <desc> is refused", svgWith(`<desc><g>x<![CDATA[><img src=x onerror=alert(1)>]]>y</g></desc>`), svgCDATAMarkup},
		{"a second CDATA section holding markup is refused", svgWith(`<desc><g><![CDATA[ok]]><![CDATA[><img src=x onerror=alert(1)>]]></g></desc>`), svgCDATAMarkup},
		{"CDATA under a prefixed root, which HTML parses as HTML, is refused", []byte(`<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><![CDATA[><img src=x onerror=alert(1)>]]></svg:svg>`), svgCDATAMarkup},
		{"CDATA in a <title> under a prefixed root is refused", []byte(`<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><title xmlns="http://www.w3.org/2000/svg"><![CDATA[</title><img src=x onerror=alert(1)>]]></title></svg:svg>`), svgCDATAMarkup},
		{"CDATA in an <svg:g> under a prefixed root is refused", []byte(`<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><svg:g><![CDATA[><img src=x onerror=alert(1)>]]></svg:g></svg:svg>`), svgCDATAMarkup},
		{"an entity reference XML does not define (&lpar;) is refused", svgWith(`<rect style="fill:url&lpar;x&rpar;"/>`), svgNotWellFormed},
		{"CDATA in an <svg:text> under a prefixed root is refused", []byte(`<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><svg:text>x<![CDATA[><img src=x onerror=alert(1)>]]></svg:text></svg:svg>`), svgCDATAMarkup},
		{"an unprefixed child of a prefixed root, in no namespace, is refused", []byte(`<s:svg xmlns:s="http://www.w3.org/2000/svg"><rect width="1" height="1"/></s:svg>`), svgElementNamespace},
		{"an unprefixed rect in an s:g under a prefixed root is refused", []byte(`<s:svg xmlns:s="http://www.w3.org/2000/svg"><s:g><rect width="1" height="1"/></s:g></s:svg>`), svgElementNamespace},
		{"an unprefixed child of an editor element under a prefixed root is refused", []byte(`<s:svg xmlns:s="http://www.w3.org/2000/svg" xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/"><i:pgf><rect width="1" height="1"/></i:pgf></s:svg>`), svgElementNamespace},
		{"a comment alone has no root", []byte("<!-- logo -->"), svgNoRoot},
		// The decoder returns both as whitespace, but XML allows neither outside the root element.
		{"a CDATA section before the root is refused", []byte(`<![CDATA[ ]]><svg xmlns="http://www.w3.org/2000/svg"/>`), svgTextOutsideRoot},
		{"a character reference before the root is refused", []byte(`&#32;<svg xmlns="http://www.w3.org/2000/svg"/>`), svgTextOutsideRoot},
		{"a CDATA section with a newline after the root is refused", []byte("<svg xmlns=\"http://www.w3.org/2000/svg\"/><![CDATA[\n]]>"), svgTextOutsideRoot},
		{"an empty document has no root", []byte(" \n"), svgNoRoot},
		{"an attribute given twice is refused", svgWith(`<rect fill="#fff" fill="#000"/>`), svgDuplicateAttribute},
		{"two attributes with no white space between them are not well-formed", svgWith(`<rect width="10"height="10"/>`), svgNotWellFormed},
		{"two single-quoted attributes with no white space between them are not well-formed", svgWith(`<rect width='10'height='10'/>`), svgNotWellFormed},
		{"root attributes with no white space between them are not well-formed", []byte(`<svg xmlns="http://www.w3.org/2000/svg"viewBox="0 0 1 1"/>`), svgNotWellFormed},
		{"an href with a trailing newline is refused", svgWith(`<use href="#r&#10;"/>`), svgExternalHref},
		{"an href to #id with a space is refused", svgWith(`<use href=" #r"/>`), svgExternalHref},
		{"an empty href is refused", svgWith(`<use href=""/>`), svgExternalHref},
		{"an svgView fragment is refused", svgWith(`<use href="#svgView(viewBox(0,0,1,1))"/>`), svgExternalHref},
		{"url( with an absolute URL in quotes is refused", svgWith(`<rect fill="url('https://example.invalid/#a')"/>`), svgExternalURL},
		{"url( hidden by a comment is refused", svgWith(`<rect fill="url(/**/https://example.invalid/#a)"/>`), svgExternalURL},
		{"a url() inside url() is refused", svgWith(`<rect fill="url(url(#r))"/>`), svgExternalURL},
		{"url( in a label attribute is refused", svgWith(`<rect aria-label="url(https://example.invalid/)"/>`), svgExternalURL},
		{"url( in a data- attribute is refused", svgWith(`<rect data-x="url(https://example.invalid/)"/>`), svgExternalURL},
		{"a vendor-prefixed function is refused", svgWith(`<rect style="fill:-webkit-image-set(#a 1x)"/>`), svgCSSFunction},
		{"a custom CSS function is refused", svgWith(`<rect style="fill:--paint(#a)"/>`), svgCSSFunction},
		{"a CSS function in a data- attribute is refused", svgWith(`<rect data-x="env(x)"/>`), svgCSSFunction},
		{"a backslash on an editor element is refused", svgWith(`<i:pgf xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" name="a\b"/>`), svgBackslash},
		{"an external url( on an editor element is refused", svgWith(`<i:pgf xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" bg="url(https://example.invalid/)"/>`), svgExternalURL},
		{"an editor element's href in no namespace must be #id", svgWith(`<i:pgf xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" href="https://example.invalid/"/>`), svgExternalHref},
		{"an editor element's href in mixed case must be #id", svgWith(`<i:pgf xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" hReF="https://example.invalid/"/>`), svgExternalHref},
		{"an editor element's style in mixed case gets the style text check", svgWith(`<i:pgf xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" Style="-moz-binding: url(#r)"/>`), svgStyleText},
		{"an editor element's xlink:href must be #id", svgWith(`<i:pgf xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="https://example.invalid/"/>`), svgExternalHref},
		{"an xml: attribute other than space and lang is refused", svgWith(`<rect xml:id="x"/>`), svgAttributeNamespace},
		{"an attribute in an unbound prefix is refused", svgWith(`<rect ev:event="click"/>`), svgAttributeNamespace},
		{"an editor namespace as the default is refused, even around an SVG script", svgWith(`<g xmlns="http://www.inkscape.org/namespaces/inkscape"><script xmlns="http://www.w3.org/2000/svg"/></g>`), svgDefaultNamespace},
		{"an editor namespace as the default on an editor element is refused", svgWith(`<i:pgf xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" xmlns="http://ns.adobe.com/AdobeIllustrator/10.0/"><script/></i:pgf>`), svgDefaultNamespace},
		{"an empty default namespace puts the element in no namespace and is refused", svgWith(`<g xmlns=""><rect/></g>`), svgElementNamespace},
		{"an empty default namespace on an editor element is refused", svgWith(`<i:pgf xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" xmlns=""/>`), svgDefaultNamespace},
		{"xmlns:xml bound to another URI is refused", svgWith(`<g xmlns:xml="urn:x"/>`), svgNamespaceDeclaration},
		{"xmlns:xml bound to the xmlns namespace is refused", svgWith(`<g xmlns:xml="http://www.w3.org/2000/xmlns/"/>`), svgNamespaceDeclaration},
		{"the xmlns prefix declared with any URI is refused", svgWith(`<g xmlns:xmlns="urn:x"/>`), svgNamespaceDeclaration},
		{"an empty prefixed binding on a nested element is refused", svgWith(`<g xmlns:a=""><rect/></g>`), svgNamespaceDeclaration},
		{"an editor prefix bound to the XML namespace is refused", svgWith(`<g xmlns:inkscape="http://www.w3.org/XML/1998/namespace"/>`), svgNamespaceDeclaration},
		{"xmlns:xlink bound to an editor namespace on a nested element is refused", svgWith(`<g xmlns:xlink="http://ns.adobe.com/AdobeIllustrator/10.0/"/>`), svgXLinkPrefix},
		{"an empty xmlns:xlink is refused", svgWith(`<g xmlns:xlink=""/>`), svgXLinkPrefix},
		{"an xlink prefix in mixed case bound to an editor namespace is refused", svgWith(`<g xmlns:xLiNk="http://ns.adobe.com/AdobeIllustrator/10.0/"><use xLiNk:href="https://example.invalid/x.svg#a"/></g>`), svgXLinkPrefix},
		{"an xlink prefix in upper case bound to another URI is refused", svgWith(`<g xmlns:XLink="urn:x"><use XLink:href="#r"/></g>`), svgXLinkPrefix},
		{"an external href under an xlink prefix in upper case bound to XLink is refused", svgWith(`<g xmlns:XLINK="http://www.w3.org/1999/xlink"><use XLINK:href="https://example.invalid/x.svg#a"/></g>`), svgExternalHref},
		// Go reads an xmlns prefix in another letter case as an unbound prefix, not as a declaration.
		{"XMLNS:xlink is an attribute in an unbound prefix", svgWith(`<g XMLNS:xlink="http://www.inkscape.org/namespaces/inkscape"><use xlink:href="https://example.invalid/x.svg#a"/></g>`), svgAttributeNamespace},
		{"Xmlns:XLink is an attribute in an unbound prefix", svgWith(`<g Xmlns:XLink="http://www.inkscape.org/namespaces/inkscape"><use XLink:href="https://example.invalid/x.svg#a"/></g>`), svgAttributeNamespace},
		{"xlink:HREF is refused", svgWith(`<use xmlns:xlink="http://www.w3.org/1999/xlink" xlink:HREF="https://example.invalid/x.svg#a"/>`), svgAttributeNamespace},
		{"an element local part starting with a hyphen is refused", svgWith(`<i:-a xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/"/>`), svgQualifiedName},
		{"an element name with a leading colon is refused", svgWith(`<:rect/>`), svgQualifiedName},
		{"an element name with a trailing colon is refused", svgWith(`<rect:/>`), svgQualifiedName},
		{"an attribute with a trailing colon on an editor element is refused", svgWith(`<i:pgf xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" x:="1"/>`), svgQualifiedName},
		{"an editor attribute local part starting with a digit is refused", svgWith(`<i:pgf xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" i:1="1"/>`), svgQualifiedName},
		{"an editor attribute local part starting with a dot on an SVG element is refused", svgWith(`<rect xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" i:.a="1"/>`), svgQualifiedName},
		{"xmlns: with no prefix on an editor element is refused", svgWith(`<i:pgf xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" xmlns:="urn:x"/>`), svgQualifiedName},
		{"a declared prefix starting with a hyphen is refused", svgWith(`<g xmlns:-a="http://www.inkscape.org/namespaces/inkscape"/>`), svgQualifiedName},
		{"a declared prefix starting with a dot is refused", svgWith(`<g xmlns:.a="http://www.inkscape.org/namespaces/inkscape"/>`), svgQualifiedName},
		{"a second colon in an element name is not well-formed", svgWith(`<i:a:b xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/"/>`), svgNotWellFormed},
		{"a second colon in an attribute name is not well-formed", svgWith(`<rect xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" i:a:b="1"/>`), svgNotWellFormed},
		{"a second colon in a declared prefix is not well-formed", svgWith(`<g xmlns:a:b="urn:x"/>`), svgNotWellFormed},
		{"the XHTML namespace as the default is refused", svgWith(`<g xmlns="http://www.w3.org/1999/xhtml"><rect/></g>`), svgElementNamespace},
		{"a mask whose content uses another mask is refused", svgWith(`<mask id="a"><rect/></mask><mask id="b"><rect mask="url(#a)"/></mask>`), svgNestedPaintServer},
		{"a <use> in a mask is refused", svgWith(`<mask id="m"><use href="#r"/></mask>`), svgUseInPaintServer},
		{"a mask's own fill counts", svgWith(`<pattern id="p"/><mask id="m" fill="url(#p)"><rect/></mask>`), svgNestedPaintServer},
		// The copy a <use> makes inherits from the <use>, so its paint reaches any clip path, mask or pattern in the target.
		{"a <use> with a pattern fill pointing at a pattern is refused", svgWith(`<pattern id="p"/><pattern id="q"/><use href="#q" fill="url(#p)"/>`), svgNestedPaintServer},
		{"an xlink:href <use> with a pattern stroke pointing at a group with a mask is refused", svgWith(`<pattern id="p"/><g id="g"><mask id="m"/></g><use xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="#g" stroke="url(#p)"/>`), svgNestedPaintServer},
		{"a <use> under a mask-filled group pointing at a nested pattern is refused", svgWith(`<mask id="k"/><g id="g"><g><pattern id="q"/></g></g><g style="fill:url(#k)"><use href="#g"/></g>`), svgNestedPaintServer},
		{"a gradient inside a pattern that points at a pattern is refused", svgWith(`<pattern id="a"/><pattern id="b"><linearGradient href="#a"/></pattern>`), svgNestedPaintServer},
		{"a <use> pointing at a group that holds a <use> is refused", svgWith(`<g id="g"><use href="#r"/></g><use href="#g"/>`), svgUseChain},
		{"an id on an editor element counts for duplicates", svgWith(`<i:pgf xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" id="r"/>`), svgDuplicateID},
	} {
		t.Run(tc.rule, func(t *testing.T) {
			assert.Equal(t, tc.want, checkSVG(tc.data))
		})
	}
}

func TestSVGAcceptsWhatTheRulesAllow(t *testing.T) {
	for _, tc := range []struct {
		rule string
		data []byte
	}{
		{"an empty svg", []byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`)},
		{"whitespace and comments around the root", []byte("<?xml version=\"1.0\"?>\n<!-- a -->\n<svg xmlns=\"http://www.w3.org/2000/svg\"/>\n<!-- b -->\n")},
		{"the full declaration in single quotes with a space before ?>", append([]byte(`<?xml version='1.0' encoding='UTF-8' standalone='no' ?>`), svgWith("")...)},
		{"the declaration with encoding utf-8 in lower case", append([]byte(`<?xml version="1.0" encoding="utf-8"?>`), svgWith("")...)},
		{"the declaration with standalone only", append([]byte(`<?xml version="1.0" standalone="yes"?>`), svgWith("")...)},
		{"tab, LF and CR", svgWith("<g\tfill=\"#fff\"\r\n/>")},
		// Served with charset=utf-8, so a browser reads the same characters as Go.
		{"a multibyte character before ]]> in a file read as UTF-8", svgWith("<text><![CDATA[あ]]></text>")},
		{"text in other scripts and at the edges of the XML character range", svgWith("<text>café 日本語 \u00a0\ud7ff\ue000\ufffd\U0001F600\U00010000\U0010FFFF</text>")},
		{"xmlns:xml bound to the XML namespace", svgWith(`<g xmlns:xml="http://www.w3.org/XML/1998/namespace" xml:space="preserve"><rect/></g>`)},
		{"editor and xlink prefixes declared on a nested element", svgWith(`<g xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:xlink="http://www.w3.org/1999/xlink" inkscape:label="Layer 1"><use xlink:href="#r"/></g>`)},
		{"an xlink prefix in upper case bound to the XLink namespace", svgWith(`<g xmlns:XLINK="http://www.w3.org/1999/xlink"><use XLINK:href="#r"/></g>`)},
		{"names with digits, hyphens and dots after the first character", svgWith(`<i:pgf xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" xmlns:a1.b-c="http://www.inkscape.org/namespaces/inkscape" i:a-1.b="1" i:_x="2" a1.b-c:label="Layer 1"><rect data-a1-b.c="x"/></i:pgf>`)},
		{"an editor element and attribute with non-ASCII letters", svgWith(`<i:é xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/" i:ñame="1"/>`)},
		{"U+3007, a letter-number Go accepts first in a name, as an editor element local part", svgWith("<i:\u3007 xmlns:i=\"http://ns.adobe.com/AdobeIllustrator/10.0/\"/>")},
		{"U+3007 as an editor attribute local part", svgWith("<i:pgf xmlns:i=\"http://ns.adobe.com/AdobeIllustrator/10.0/\" i:\u3007=\"1\"/>")},
		{"U+3007 as a declared prefix", svgWith("<g xmlns:\u3007=\"http://www.inkscape.org/namespaces/inkscape\" \u3007:label=\"Layer 1\"/>")},
		{"a literal U+FFFD", svgWith("<text>\uFFFD</text>")},
		{"character references to U+FFFD, U+10000 and tab", svgWith(`<text aria-label="&#65533;">&#xFFFD;&#x10000;&#9;</text>`)},
		{"signed &# sequences in a comment, which are not references", svgWith(`<!-- &#-1; &#+65; &#x-1; &#x+41; -->`)},
		{"signed &# sequences in a CDATA section, which are not references", svgWith(`<text><![CDATA[&#-1; &#+65; &#x-1;]]></text>`)},
		{"two attributes with a space between them", svgWith(`<rect width="10" height="10"/>`)},
		{"attributes separated by a tab and a line break, and a value holding the other quote", svgWith("<rect width=\"10\"\theight='10'\naria-label='say \"hi\"'/>")},
		{"svg: prefixed elements", []byte(`<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><svg:rect width="1" height="1"/></svg:svg>`)},
		{"an s:rect under an s: prefixed root", []byte(`<s:svg xmlns:s="http://www.w3.org/2000/svg"><s:rect width="1" height="1"/></s:svg>`)},
		{"an unprefixed rect under a default-namespace root", []byte(`<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>`)},
		{"an unprefixed rect under a prefixed root that also declares SVG as the default", []byte(`<s:svg xmlns:s="http://www.w3.org/2000/svg" xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></s:svg>`)},
		{"editor attributes keep backslashes", svgWith(`<g xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" sodipodi:absref="C:\logo.png"/>`)},
		{"url(#id) in quotes and with spaces", svgWith(`<rect fill="url( '#r' )" stroke='url("#r")'/>`)},
		{"url(#id) in upper case", svgWith(`<rect fill="URL(#r)"/>`)},
		{"href and xlink:href to #id", svgWith(`<linearGradient id="a"/><linearGradient id="b" href="#a"/><linearGradient id="c" xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="#a"/>`)},
		{"CSS functions on the list in any case", svgWith(`<rect transform="Rotate(5) translateX(1)" style="fill:RGB(1 2 3);filter:drop-shadow(0 0 1px oklch(0.5 0.1 20))"/>`)},
		{"CSS function names in a label attribute", svgWith(`<rect class="image-set(" aria-label="attr(x)"/>`)},
		{"data-, xml:space, xml:lang and xlink:title", svgWith(`<g data-name="Layer 1" xml:space="preserve" xml:lang="en" xmlns:xlink="http://www.w3.org/1999/xlink" xlink:title="Logo"/>`)},
		{"text that looks like markup, written with character references", svgWith(`<text>&lt;script&gt;alert(1)&lt;/script&gt;</text>`)},
		{"markup written with character references in an element inside <desc>", svgWith(`<desc><g>&lt;img src=x onerror=alert(1)&gt;</g></desc>`)},
		{"a CDATA section without < or > in an element inside <desc>", svgWith(`<desc><g><![CDATA[a & b]]></g></desc>`)},
		{"a gradient referenced from a pattern", svgWith(`<linearGradient id="g"/><pattern id="p"><rect fill="url(#g)"/></pattern><rect fill="url(#p)"/>`)},
		{"a pattern used by an element inside a group with a fill", svgWith(`<pattern id="p"><rect/></pattern><g fill="url(#p)"><rect/></g>`)},
		{"a <use> pointing into a pattern", svgWith(`<pattern id="p"><rect id="in"/></pattern><use href="#in"/>`)},
		// A mask inside a mask is never drawn on its own, and the outer one does not refer to it.
		{"a mask inside a mask that does not refer to it", svgWith(`<mask id="a"><mask id="b"/></mask>`)},
		{"an href with a colon in the id", svgWith(`<path id="a:b"/><use href="#a:b"/>`)},
		{"the SVG namespace as the default on a nested element", svgWith(`<g xmlns="http://www.w3.org/2000/svg"><g xmlns="http://www.w3.org/2000/svg"><rect/></g></g>`)},
		{"editor elements in prefixed editor namespaces", svgWith(`<sodipodi:namedview xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" pagecolor="#ffffff"><inkscape:page xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" x="0" y="0"/></sodipodi:namedview>`)},
		{"literal whitespace before and after the root", []byte("\n \t<svg xmlns=\"http://www.w3.org/2000/svg\"/>\r\n \t\n")},
		{"a <use> with a pattern fill pointing at content without a paint server", svgWith(`<pattern id="p"><rect/></pattern><g id="g"><rect/></g><use href="#g" fill="url(#p)"/>`)},
		{"a <use> with a gradient fill pointing at content with a mask", svgWith(`<linearGradient id="l"/><g id="g"><mask id="m"/></g><use href="#g" fill="url(#l)"/>`)},
	} {
		t.Run(tc.rule, func(t *testing.T) {
			assert.Equal(t, svgRule(""), checkSVG(tc.data))
		})
	}
}

// The texts are written out here because the design doc and the UI depend on them; a test that read them
// from the constants would pass after a change.
func TestSVGRefusalTexts(t *testing.T) {
	structure := []svgRule{svgTooManyUses, svgUseChain, svgUseMissingID, svgDuplicateID, svgUseInPaintServer, svgNestedPaintServer}
	for i, rule := range structure {
		assert.Equal(t, svgTexts[i+1], rule.text())
	}
	for _, rule := range svgHostileFiles {
		if !slices.Contains(structure, rule) {
			assert.Equal(t, svgTexts[0], rule.text(), "every other rule shows the general text")
		}
	}
	assert.Len(t, svgStructureRules, 6, "six structure rules")
}

func TestSVGRefusalsNeverRepeatTheFile(t *testing.T) {
	const canary = "CANARY7f3a"
	for _, tc := range []struct {
		rule string
		data []byte
	}{
		{"an element name", svgWith("<" + canary + "/>")},
		{"an attribute name", svgWith(`<rect ` + canary + `="1"/>`)},
		{"an attribute value", svgWith(`<use href="https://` + canary + `.invalid/"/>`)},
		{"a namespace", svgWith(`<x:a xmlns:x="urn:` + canary + `"/>`)},
		{"a missing id", svgWith(`<use href="#` + canary + `"/>`)},
		{"text after the root", []byte(`<svg xmlns="http://www.w3.org/2000/svg"/>` + canary)},
		{"a comment", svgWith("<!-- <" + canary + "> -->")},
		{"an XML declaration", append([]byte(`<?xml version="1.0" encoding = "`+canary+`"?>`), svgWith("")...)},
		{"broken XML", []byte(`<svg><` + canary + `></svg>`)},
	} {
		t.Run(tc.rule, func(t *testing.T) {
			problem := fileProblem(".svg", tc.data)
			require.NotEmpty(t, problem)
			assert.NotContains(t, problem, canary)
			_, err := ParseStored(map[string]string{KeyProductName: "Acme", "logo-light.svg": string(tc.data)}, nil)
			require.Error(t, err)
			assert.NotContains(t, err.Error(), canary)
		})
	}
}

// The allow-lists in svg.go are the design doc's lists, word for word: nothing is added "for compatibility".
func TestSVGAllowListIsTheDesignDocs(t *testing.T) {
	doc := readAllowListDoc(t)
	for _, tc := range []struct {
		section string
		code    map[string]bool
	}{
		{"Elements:", svgElements},
		{"Attributes:", svgAttributes},
		{"Editor namespaces", svgEditorNamespaces},
		{"CSS functions", svgCSSFunctions},
	} {
		words, ok := doc[tc.section]
		require.True(t, ok, "the doc has no %q list", tc.section)
		assert.ElementsMatch(t, words, keys(tc.code), tc.section)
	}
	assert.ElementsMatch(t, doc["labels"], keys(svgLabelAttributes), "the attributes the CSS function check skips")
	assert.Equal(t, doc["url"], []string{svgLocalURL.String()})
	assert.Equal(t, doc["href"], []string{svgLocalHref.String()})
	assert.Equal(t, doc["style"], []string{svgStyleDanger.String()})
}

// readAllowListDoc reads the text block under "## Allow-List": each list's words by its heading, and the
// three patterns under url, href and style.
func readAllowListDoc(t *testing.T) map[string][]string {
	t.Helper()
	f, err := os.Open(svgAllowListDoc)
	require.NoError(t, err)
	defer f.Close()
	lists := map[string][]string{}
	section, inBlock, inAllowList := "", false, false
	patterns := map[string]string{
		"every url( must be url(#id):":  "url",
		"href and xlink:href only #id:": "href",
		"refused in a style attribute:": "style",
	}
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		switch {
		case strings.HasPrefix(line, "## "):
			inAllowList = line == "## Allow-List"
			continue
		case !inAllowList:
			continue
		case strings.HasPrefix(line, "```"):
			inBlock = !inBlock
			continue
		case !inBlock:
			continue
		}
		matched := false
		for prefix, key := range patterns {
			if p, ok := strings.CutPrefix(line, prefix); ok {
				lists[key] = []string{strings.TrimSpace(p)}
				matched = true
			}
		}
		if skips, ok := strings.CutPrefix(line, "The CSS function check skips "); ok {
			lists["labels"] = strings.Split(strings.ReplaceAll(strings.TrimSuffix(skips, "."), " and ", ", "), ", ")
		}
		switch {
		case matched:
			section = ""
		case line == "", strings.HasPrefix(line, "Also allowed"), strings.HasPrefix(line, "The CSS function check"), line == "Patterns:":
			section = ""
		case line == "Elements:", line == "Attributes:":
			section = line
		case strings.HasPrefix(line, "Editor namespaces"):
			section = "Editor namespaces"
		case strings.HasPrefix(line, "CSS functions"):
			section = "CSS functions"
		case section != "":
			lists[section] = append(lists[section], strings.Fields(line)...)
		}
	}
	require.NoError(t, sc.Err())
	return lists
}

func keys(set map[string]bool) []string {
	out := make([]string, 0, len(set))
	for k := range set {
		out = append(out, k)
	}
	return out
}

// FuzzSVG feeds the checker the corpus and mutations of it. It must not panic, must answer with one of the
// fixed texts, and whatever it accepts must pass svgOracle, a second and simpler reading of the rules.
// svgOracle reads the file with the same Go decoder as the checker, so the fuzzer cannot find a file that
// Go and a browser read differently (a parser differential); the corpus files cover the known cases. Only the
// oracle's byte checks (control characters, U+FFFE and U+FFFF, the declaration's spacing and encoding) do not use the decoder.
func FuzzSVG(f *testing.F) {
	for _, dir := range []string{"handwritten/accept", "refuse", "exports/accept", "exports/refuse", "exports-by-hand/accept", "exports-by-hand/refuse", "unmarked/accept", "unmarked/refuse"} {
		for _, data := range readSVGs(f, dir) {
			f.Add(data)
		}
	}
	f.Add(svgWith(""))
	// Signed &# sequences are not references; the checker accepts them, and so must the oracle.
	f.Add(svgWith(`<!-- &#-1; &#+65; &#x-1; &#x+41; -->`))
	f.Add(svgWith(`<text><![CDATA[&#-1; &#+65; &#x-1;]]></text>`))
	f.Fuzz(func(t *testing.T, data []byte) {
		if len(data) > MaxFileBytes {
			return
		}
		problem := fileProblem(".svg", data)
		if len(data) > 0 && problem != "" {
			assert.Contains(t, svgTexts, problem)
		}
		if checkSVG(data) == "" {
			if reason := svgOracle(data); reason != "" {
				t.Fatalf("accepted, but %s", reason)
			}
		}
	})
}

// svgOracleStartTag is the XML grammar of a start tag: a name, then attributes that each follow white space.
var svgOracleStartTag = regexp.MustCompile(`^<[^\s=/>"']+(\s+[^\s=/>"']+\s*=\s*("[^"]*"|'[^']*'))*\s*/?>$`)

// svgOracle checks an accepted file for the things that must never pass, without the checker's functions (it shares only the editor namespace list):
// control characters, U+FFFE and U+FFFF, a spaced or non-UTF-8 XML declaration, declarations, other processing instructions,
// comments and CDATA sections holding < or >, a root outside the SVG namespace, a reserved or empty namespace declaration, an xlink prefix in any letter case bound to another namespace, a name part that is not an NCName, elements outside the lists, event handlers,
// links that leave the file, url( that is not url(#id), backslashes, more than 32 <use> elements and a start tag
// with no white space between two attributes, and a character reference to a character XML does not allow.
func svgOracle(data []byte) string {
	if !strings.HasPrefix(strings.TrimLeft(string(data), " \t\r\n"), "<") {
		return "it does not start with <"
	}
	for _, r := range string(data) {
		if r < ' ' && r != '\t' && r != '\n' && r != '\r' {
			return "it has a control character"
		}
		if r == 0xFFFE || r == 0xFFFF {
			return "it has U+FFFE or U+FFFF"
		}
	}
	for rest := string(data); ; {
		_, ref, ok := strings.Cut(rest, "&#")
		if !ok {
			break
		}
		rest = ref
		num, _, _ := strings.Cut(ref, ";")
		// ParseUint takes no sign, so &#-1; and &#+65; are not references, as in the checker.
		var n uint64
		var err error
		if hex, isHex := strings.CutPrefix(num, "x"); isHex {
			n, err = strconv.ParseUint(hex, 16, 64)
		} else {
			n, err = strconv.ParseUint(num, 10, 64)
		}
		if err != nil {
			continue
		}
		if n >= 0xD800 && n <= 0xDFFF || n == 0xFFFE || n == 0xFFFF || n > 0x10FFFF || n < 0x20 && n != '\t' && n != '\n' && n != '\r' {
			return "it has a character reference to a character XML does not allow"
		}
	}
	if decl, ok := strings.CutPrefix(string(data), "<?xml"); ok {
		decl, _, _ = strings.Cut(decl, "?>")
		if strings.Contains(decl, " =") || strings.Contains(decl, "= ") || strings.Contains(decl, "  ") {
			return "it has a spaced XML declaration"
		}
		lower := strings.ToLower(decl)
		if strings.Contains(lower, "encoding") && !strings.Contains(lower, `encoding="utf-8"`) && !strings.Contains(lower, `encoding='utf-8'`) {
			return "it declares an encoding other than UTF-8"
		}
	}
	for rest := string(data); ; {
		_, section, ok := strings.Cut(rest, "<![CDATA[")
		if !ok {
			break
		}
		body, after, _ := strings.Cut(section, "]]>")
		if strings.ContainsAny(body, "<>") {
			return "it has a CDATA section holding < or >"
		}
		rest = after
	}
	d := xml.NewDecoder(bytes.NewReader(data))
	depth, roots, nUses := 0, 0, 0
	for first := true; ; first = false {
		offset := d.InputOffset()
		tok, err := d.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return "it is not well-formed: " + err.Error()
		}
		switch t := tok.(type) {
		case xml.Directive:
			return "it has a declaration"
		case xml.ProcInst:
			if t.Target != "xml" || !first {
				return "it has a processing instruction"
			}
		case xml.Comment:
			if strings.ContainsAny(string(t), "<>") {
				return "it has a comment holding < or >"
			}
		case xml.CharData:
			if depth == 0 && strings.TrimSpace(string(t)) != "" {
				return "it has text outside the root"
			}
		case xml.EndElement:
			depth--
		case xml.StartElement:
			if !svgOracleStartTag.Match(data[offset:d.InputOffset()]) {
				return "it has a start tag with no white space between two attributes"
			}
			names := []string{t.Name.Local}
			for _, a := range t.Attr {
				names = append(names, a.Name.Local)
			}
			for _, n := range names {
				if n == "" || strings.Contains(n, ":") || strings.ContainsRune("0123456789-.", rune(n[0])) {
					return "it has a name part that is not an NCName: " + n
				}
			}
			if depth == 0 {
				roots++
				if t.Name.Space != svgNamespace {
					return "its root is not in the SVG namespace"
				}
			}
			depth++
			editor := svgEditorNamespaces[t.Name.Space]
			if !editor && t.Name.Space != svgNamespace {
				return "it has an element in namespace " + t.Name.Space
			}
			if !editor && !slices.Contains(strings.Fields(svgElementList), t.Name.Local) {
				return "it has the element " + t.Name.Local
			}
			if !editor && t.Name.Local == "use" {
				nUses++
			}
			for _, a := range t.Attr {
				if a.Name.Space == "" && a.Name.Local == "xmlns" && a.Value != svgNamespace {
					return "it has a default namespace other than SVG"
				}
				reserved := a.Name.Local == "xmlns" || a.Value == "" || a.Value == "http://www.w3.org/2000/xmlns/" ||
					(a.Name.Local == "xml") != (a.Value == "http://www.w3.org/XML/1998/namespace")
				if a.Name.Space == "xmlns" && reserved {
					return "it has a reserved or empty namespace declaration"
				}
				// An HTML parser lowercases attribute names and reads xlink: ones in the XLink namespace,
				// whatever the prefix is bound to.
				if a.Name.Space == "xmlns" && strings.EqualFold(a.Name.Local, "xlink") && a.Value != "http://www.w3.org/1999/xlink" {
					return "it binds an xlink prefix, in any letter case, to a namespace other than XLink"
				}
				if svgEditorNamespaces[a.Name.Space] {
					continue
				}
				if a.Name.Space != "xmlns" && strings.HasPrefix(strings.ToLower(a.Name.Local), "on") {
					return "it has the event handler " + a.Name.Local
				}
				if strings.Contains(a.Value, `\`) {
					return "it has a backslash"
				}
				// A URL that starts with # is a fragment of this file, whatever follows.
				if strings.EqualFold(a.Name.Local, "href") && a.Name.Space != "xmlns" && !strings.HasPrefix(a.Value, "#") {
					return "it has an href that leaves the file"
				}
				lower := strings.ToLower(a.Value)
				for i := strings.Index(lower, "url"); i >= 0; i = nextIndex(lower, "url", i) {
					rest := strings.TrimLeft(lower[i+3:], " \t\r\n\f")
					if !strings.HasPrefix(rest, "(") {
						continue
					}
					rest = strings.TrimLeft(rest[1:], " \t\r\n\f'\"")
					if !strings.HasPrefix(rest, "#") {
						return "it has a url( that is not url(#id)"
					}
				}
			}
		}
	}
	switch {
	case roots != 1:
		return "it does not have one root"
	case nUses > svgMaxUses:
		return "it has more than 32 <use> elements"
	}
	return ""
}

// svgElementList is the doc's element list once more, typed out for the oracle.
const svgElementList = `svg g defs title desc metadata symbol use path rect circle ellipse line polyline polygon
	text tspan textPath linearGradient radialGradient stop pattern clipPath mask filter feGaussianBlur feOffset
	feBlend feColorMatrix feFlood feComposite feMerge feMergeNode feDropShadow feMorphology`

func nextIndex(s, sub string, after int) int {
	j := strings.Index(s[after+1:], sub)
	if j < 0 {
		return -1
	}
	return after + 1 + j
}

// TestSVGNCNameMatchesTheDecoder walks every code point. For each rune Go's decoder accepts inside a name
// (":" aside), svgNCName must accept the rune on its own exactly when the decoder accepts a name that
// starts with it.
func TestSVGNCNameMatchesTheDecoder(t *testing.T) {
	elementName := func(name string) string {
		tok, err := xml.NewDecoder(strings.NewReader("<" + name + "/>")).Token()
		if start, ok := tok.(xml.StartElement); ok && err == nil {
			return start.Name.Local
		}
		return ""
	}
	for r := rune(0); r <= unicode.MaxRune; r++ {
		c := string(r)
		if r == ':' || !utf8.ValidRune(r) || elementName("a"+c) != "a"+c {
			continue
		}
		if first := elementName(c+"a") == c+"a"; svgNCName(c) != first {
			t.Errorf("U+%04X: svgNCName says %v, the decoder accepts it first: %v", r, svgNCName(c), first)
		}
	}
}
