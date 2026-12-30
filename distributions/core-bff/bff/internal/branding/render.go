package branding

import (
	"bytes"
	"encoding/json"
	"html"
	"regexp"
)

// PageElementID is the id of the script element that carries the brand data in the page.
const PageElementID = "branding-json"

// noncePlaceholder mirrors constants.CSPNoncePlaceholder; only stdlib is imported here, and a test
// asserts both strings stay aligned.
const noncePlaceholder = "__CSP_NONCE__"

var (
	titleElement = regexp.MustCompile(`(?is)<title\b[^>]*>.*?</title\s*>`)
	headEnd      = regexp.MustCompile(`(?i)</head\s*>`)
	// iconLink matches a link whose rel is icon or shortcut icon, not apple-touch-icon.
	iconLink = regexp.MustCompile(`(?i)<link\b[^>]*\brel\s*=\s*["']?(?:shortcut\s+)?icon(?:["'\s/][^>]*)?>`)
	// notMarkup matches a comment, script or style; one that never ends runs to the end of the page.
	notMarkup = regexp.MustCompile(`(?is)<!--.*?(?:-->|\z)|<script\b.*?(?:</script\s*>|\z)|<style\b.*?(?:</style\s*>|\z)`)
)

// RenderPage writes b into page, an HTML page a UI serves: the title is the brand's name, the tab icon
// link points to the brand's tab icon when it has one (the first icon link is replaced and any other
// removed, else one is added after the title), and the brand data block follows the title. A brand without
// a name for this UI leaves the page's own title, so a brand never makes the title empty. The name and
// the icon address are HTML-escaped, and json.Marshal escapes <, > and & in the data block, so nothing in
// a brand can end an element. Text in comments, scripts and styles is not searched. With b nil, or a page
// without a title or a head end to place them by, the page is returned unchanged.
func RenderPage(page []byte, b *Brand) ([]byte, error) {
	if b == nil {
		return page, nil
	}
	data, err := json.Marshal(b.PageData())
	if err != nil {
		return nil, err
	}
	// Later stages swap script placeholder nonces for real CSP values once branding finishes; without
	// neutralizing placeholders inside brand text, those strings would be damaged. For each match, the leading
	// underscore becomes &#95; in the title and a JSON \u005f escape in data—clients still see the
	// original character after decode.
	name := withoutNoncePlaceholder([]byte(html.EscapeString(b.Name)), "&#95;")
	data = withoutNoncePlaceholder(data, "\\u005f")
	head := []byte(`<script id="` + PageElementID + `" type="application/json">` + string(data) + `</script>`)
	if b.Name != "" {
		head = concat([]byte("<title>"+string(name)+"</title>"), head)
	}

	// The patterns search a copy of the same length with that text blanked; the page itself is cut.
	visible := notMarkup.ReplaceAllFunc(page, func(m []byte) []byte { return bytes.Repeat([]byte(" "), len(m)) })
	var from, to int
	if loc := titleElement.FindIndex(visible); loc != nil {
		from, to = loc[0], loc[1]
		if b.Name == "" {
			from = to // the page's own title stays
		}
	} else if loc := headEnd.FindIndex(visible); loc != nil {
		from, to = loc[0], loc[0]
	} else {
		return page, nil
	}
	out, visible := splice(page, from, to, head), splice(visible, from, to, head)
	if b.Favicon == nil {
		return out, nil
	}
	icon := []byte(`<link rel="icon" href="` + html.EscapeString(b.PageData().Favicon) + `">`)
	links := iconLink.FindAllIndex(visible, -1)
	if links == nil {
		return splice(out, from+len(head), from+len(head), icon), nil
	}
	// One pass over the page, however many icon links it holds: the first is replaced, the others go.
	branded := make([]byte, 0, len(out)+len(icon))
	last := 0
	for _, loc := range links {
		branded = append(append(branded, out[last:loc[0]]...), icon...)
		icon, last = nil, loc[1]
	}
	return append(branded, out[last:]...), nil
}

// withoutNoncePlaceholder rewrites the leading underscore of each CSP nonce placeholder in text using
// underscore as the replacement encoding. The loop repeats until no placeholders remain, since one pass
// might not catch back-to-back occurrences.
func withoutNoncePlaceholder(text []byte, underscore string) []byte {
	placeholder := []byte(noncePlaceholder)
	encoded := append([]byte(underscore), placeholder[1:]...)
	for bytes.Contains(text, placeholder) {
		text = bytes.ReplaceAll(text, placeholder, encoded)
	}
	return text
}

// splice returns page with page[from:to] replaced by insert, in a new slice.
func splice(page []byte, from, to int, insert []byte) []byte {
	out := make([]byte, 0, len(page)-(to-from)+len(insert))
	out = append(out, page[:from]...)
	out = append(out, insert...)
	return append(out, page[to:]...)
}

func concat(a, b []byte) []byte { return append(append([]byte{}, a...), b...) }
