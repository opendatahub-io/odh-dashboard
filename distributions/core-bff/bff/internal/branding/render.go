package branding

import (
	"bytes"
	"encoding/json"
	"html"
	"regexp"
)

// PageElementID is the id of the script element that carries the brand data in the page.
const PageElementID = "branding-json"

var (
	titleElement = regexp.MustCompile(`(?is)<title\b[^>]*>.*?</title\s*>`)
	headEnd      = regexp.MustCompile(`(?i)</head\s*>`)
	// iconLink matches a link whose rel is icon or shortcut icon, not apple-touch-icon.
	iconLink = regexp.MustCompile(`(?i)<link\b[^>]*\brel\s*=\s*["']?(?:shortcut\s+)?icon(?:["'\s/][^>]*)?>`)
)

// RenderPage writes b into page, an HTML page a UI serves: the title is the brand's name, the tab icon
// link points to the brand's tab icon when it has one (the first icon link is replaced and any other
// removed, else one is added after the title), and the brand data block follows the title. The name and
// the icon address are HTML-escaped, and json.Marshal escapes <, > and & in the data block, so nothing in
// a brand can end an element. With b nil, or a page without a title or a head end to place them by, the
// page is returned unchanged.
func RenderPage(page []byte, b *Brand) ([]byte, error) {
	if b == nil {
		return page, nil
	}
	data, err := json.Marshal(b.PageData())
	if err != nil {
		return nil, err
	}
	title := []byte("<title>" + html.EscapeString(b.Name) + "</title>")
	block := []byte(`<script id="` + PageElementID + `" type="application/json">` + string(data) + `</script>`)

	var out []byte
	if loc := titleElement.FindIndex(page); loc != nil {
		out = splice(page, loc[0], loc[1], concat(title, block))
	} else if loc := headEnd.FindIndex(page); loc != nil {
		out = splice(page, loc[0], loc[0], concat(title, block))
	} else {
		return page, nil
	}
	if b.Favicon == nil {
		return out, nil
	}
	icon := []byte(`<link rel="icon" href="` + html.EscapeString(b.PageData().Favicon) + `">`)
	links := iconLink.FindAllIndex(out, -1)
	if len(links) == 0 {
		at := bytes.Index(out, block) + len(block)
		return splice(out, at, at, icon), nil
	}
	// Remove from the last match backwards so the earlier offsets stay valid; the first is replaced.
	for i := len(links) - 1; i > 0; i-- {
		out = splice(out, links[i][0], links[i][1], nil)
	}
	return splice(out, links[0][0], links[0][1], icon), nil
}

// splice returns page with page[from:to] replaced by insert, in a new slice.
func splice(page []byte, from, to int, insert []byte) []byte {
	out := make([]byte, 0, len(page)-(to-from)+len(insert))
	out = append(out, page[:from]...)
	out = append(out, insert...)
	return append(out, page[to:]...)
}

func concat(a, b []byte) []byte { return append(append([]byte{}, a...), b...) }
