package branding

import (
	"bytes"
	"encoding/json"
	"html"
	"os"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/constants"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/repofile"
)

// The pages are the repository's own templates, filled in the way the build and Node fill them: the
// build writes the title and adds the tab icon link before </head>, Node writes the federation JSON.
// Paths are from the repository root.
const (
	dashboardTemplate = "frontend/src/index.html"
	portalTemplate    = "distributions/maas-portal/src/index.html"
	builtIconLink     = `<link href="/odh-favicon.svg" rel="icon">`
)

func builtPage(t *testing.T, template, title string) []byte {
	t.Helper()
	raw, err := os.ReadFile(repofile.Path(t, template))
	require.NoError(t, err)
	page := string(raw)
	for _, placeholder := range []string{"<%= htmlRspackPlugin.options.title %>", "</head>", "__CSP_NONCE__"} {
		require.Contains(t, page, placeholder, "%s changed; update this test's page", template)
	}
	page = strings.Replace(page, "<%= htmlRspackPlugin.options.title %>", title, 1)
	page = strings.Replace(page, "<?- mfRemotesJson ?>", `{"remotes":[]}`, 1)
	page = strings.Replace(page, "</head>", builtIconLink+"</head>", 1)
	return []byte(page)
}

func dashboardPage(t *testing.T) []byte {
	return builtPage(t, dashboardTemplate, "Red Hat OpenShift AI")
}

func portalPage(t *testing.T) []byte {
	return builtPage(t, portalTemplate, "Red Hat AI Models")
}

func render(t *testing.T, page []byte, b *Brand) string {
	t.Helper()
	out, err := RenderPage(page, b)
	require.NoError(t, err)
	return string(out)
}

// pageData reads the data block back out of a rendered page the way a browser's JSON.parse of the
// element's text would see it.
func pageData(t *testing.T, page string) PageBranding {
	t.Helper()
	open := `<script id="` + PageElementID + `" type="application/json">`
	require.Equal(t, 1, strings.Count(page, open))
	_, rest, _ := strings.Cut(page, open)
	text, _, found := strings.Cut(rest, "</script>")
	require.True(t, found)
	var data PageBranding
	require.NoError(t, json.Unmarshal([]byte(text), &data))
	return data
}

// title reads the page's one title the way a browser would show it.
func title(t *testing.T, page string) string {
	t.Helper()
	require.Equal(t, 1, strings.Count(page, "<title"))
	_, rest, _ := strings.Cut(page, "<title>")
	text, _, found := strings.Cut(rest, "</title>")
	require.True(t, found)
	require.NotContains(t, text, "<")
	require.Equal(t, html.EscapeString(html.UnescapeString(text)), strings.ReplaceAll(text, "&#95;", "_"),
		"quotes and ampersands in the title are escaped")
	return html.UnescapeString(text)
}

func TestRenderPageRealPages(t *testing.T) {
	for _, tc := range []struct {
		name string
		page func(*testing.T) []byte
		ui   UI
	}{
		{"dashboard", dashboardPage, UIDashboard},
		{"portal", portalPage, UIPortal},
	} {
		t.Run(tc.name+": no brand gives the page back byte for byte", func(t *testing.T) {
			page := tc.page(t)
			want := bytes.Clone(page)
			out, err := RenderPage(page, nil)
			require.NoError(t, err)
			assert.Equal(t, want, out)
		})
		t.Run(tc.name+": the brand's title, data block and tab icon go into the head", func(t *testing.T) {
			data, files := fullBrand()
			b := brandFor(t, tc.ui, data, files)
			page := tc.page(t)
			out := render(t, page, b)

			assert.Equal(t, b.Name, title(t, out))
			assert.Equal(t, b.PageData(), pageData(t, out))
			assert.Contains(t, out, "</title><script id=\""+PageElementID+"\"", "the data block follows the title")
			assert.NotContains(t, out, builtIconLink)
			assert.Equal(t, 1, strings.Count(out, `rel="icon"`))
			assert.Contains(t, out, `<link rel="icon" href="`+html.EscapeString(b.PageData().Favicon)+`">`)

			before, _, _ := strings.Cut(string(page), "<title>")
			assert.True(t, strings.HasPrefix(out, before), "nothing before the title changes")
			_, after, _ := strings.Cut(string(page), "</head>")
			assert.True(t, strings.HasSuffix(out, "</head>"+after), "nothing after the head changes")
			assert.Equal(t, strings.Count(string(page), `nonce="__CSP_NONCE__"`), strings.Count(out, `nonce="__CSP_NONCE__"`),
				"the nonce placeholders are left for the server to fill")
		})
	}
	t.Run("dashboard: Node's federation JSON is left as it is", func(t *testing.T) {
		data, files := fullBrand()
		out := render(t, dashboardPage(t), brandFor(t, UIDashboard, data, files))
		assert.Contains(t, out, `<script id="mf-remotes-json" type="application/json">`+"\n      "+`{"remotes":[]}`)
	})
}

// A brand without a name for the UI leaves the page's own title; everything else is written as with a name.
func TestRenderPageWithoutAName(t *testing.T) {
	for _, tc := range []struct {
		name  string
		page  func(*testing.T) []byte
		ui    UI
		title string
	}{
		{"dashboard", dashboardPage, UIDashboard, "Red Hat OpenShift AI"},
		{"portal", portalPage, UIPortal, "Red Hat AI Models"},
	} {
		t.Run(tc.name+": the page keeps its title and gets the data block and the tab icon", func(t *testing.T) {
			b := brandFor(t, tc.ui, map[string]string{KeyAboutText: "About </script> __CSP_NONCE__"},
				map[string][]byte{"logo-light.png": pngFile(1), "favicon.ico": icoFile(1)})
			page := tc.page(t)
			out := render(t, page, b)

			assert.Equal(t, tc.title, title(t, out))
			assert.Equal(t, b.PageData(), pageData(t, out))
			assert.Contains(t, out, `<title>`+tc.title+`</title><script id="`+PageElementID+`" type="application/json">{"`)
			assert.NotContains(t, out, `"appName"`)
			assert.NotContains(t, out, builtIconLink)
			assert.Contains(t, out, `<link rel="icon" href="`+html.EscapeString(b.PageData().Favicon)+`">`)
			assert.Equal(t, strings.Count(string(page), "</script>")+1, strings.Count(out, "</script>"))
			assert.Equal(t, strings.Count(string(page), "__CSP_NONCE__"), strings.Count(out, "__CSP_NONCE__"))
		})
	}
	t.Run("a name that shows nothing never becomes the title", func(t *testing.T) {
		invisible := string([]rune{0x200E, 0x200D, 0x00AD})
		files := map[string][]byte{"logo-light.png": pngFile(1)}
		b := brandFor(t, UIDashboard, map[string]string{KeyProductName: invisible}, files)
		out := render(t, dashboardPage(t), b)
		assert.Equal(t, "Red Hat OpenShift AI", title(t, out))
		assert.Empty(t, pageData(t, out).AppName)

		b = brandFor(t, UIPortal, map[string]string{KeyProductName: "Acme", KeyPortalName: invisible}, files)
		assert.Equal(t, "Acme", title(t, render(t, portalPage(t), b)), "the portal falls back to the product name")
	})
	t.Run("a brand with nothing for the UI adds an empty data block only", func(t *testing.T) {
		out := render(t, []byte(`<head><title lang="en">x</title><link rel="icon" href="/a.svg"></head>`), &Brand{ui: UIDashboard})
		assert.Equal(t, `<head><title lang="en">x</title><script id="branding-json" type="application/json">{}</script><link rel="icon" href="/a.svg"></head>`, out)
	})
	t.Run("the block follows the page's visible title, not one in a comment or a script", func(t *testing.T) {
		const before = `<head><!-- <title>no</title> --><script>"<title>no</title>"</script><title>Own</title>`
		b := &Brand{Favicon: &Asset{Name: "favicon.png", Hash: "abc"}, ui: UIDashboard}
		out := render(t, []byte(before+`<link rel="icon" href="/a.svg"></head>`), b)
		assert.Equal(t, before+`<script id="branding-json" type="application/json">{"favicon":"/branding/favicon.png?v=abc"}</script><link rel="icon" href="/branding/favicon.png?v=abc"></head>`, out)
	})
	t.Run("a page without a title does not get an empty one", func(t *testing.T) {
		b := &Brand{Favicon: &Asset{Name: "favicon.png", Hash: "abc"}, ui: UIDashboard}
		out := render(t, []byte(`<head><meta charset="utf-8"></head>`), b)
		assert.Equal(t, `<head><meta charset="utf-8"><script id="branding-json" type="application/json">{"favicon":"/branding/favicon.png?v=abc"}</script><link rel="icon" href="/branding/favicon.png?v=abc"></head>`, out)
	})
}

func TestRenderPageEscaping(t *testing.T) {
	hostile := `Acme "AI" & Co's </title></script><script>alert(1)</script><!--`
	for _, tc := range []struct {
		name string
		b    *Brand
	}{
		{
			// Names from the ConfigMap cannot hold < or >, so quotes and ampersands are what a real name can carry.
			"a stored name with quotes and an ampersand",
			brandFor(t, UIDashboard, map[string]string{
				KeyProductName: `Acme "AI" & Co's`,
				KeyAboutText:   hostile,
			}, map[string][]byte{"favicon.ico": icoFile(1)}),
		},
		{
			// The page does not rely on that check: a name built in code with a closing script tag is escaped too.
			"a name with a closing script tag",
			&Brand{Name: hostile, AboutText: hostile, Favicon: &Asset{Name: `favicon.ico"><script>`, Hash: `&"'`}},
		},
	} {
		for _, page := range []struct {
			name string
			page func(*testing.T) []byte
		}{{"dashboard", dashboardPage}, {"portal", portalPage}} {
			t.Run(tc.name+" on the "+page.name+" page", func(t *testing.T) {
				in := page.page(t)
				out := render(t, in, tc.b)

				assert.Equal(t, tc.b.Name, title(t, out))
				assert.Equal(t, tc.b.PageData(), pageData(t, out))
				assert.Equal(t, strings.Count(string(in), "</script>")+1, strings.Count(out, "</script>"),
					"only the data block adds a closing script tag")
				assert.Equal(t, strings.Count(string(in), "<script"), strings.Count(out, "<script")-1,
					"only the data block adds a script tag")
				assert.Equal(t, strings.Count(string(in), "<!--"), strings.Count(out, "<!--"))
				assert.Equal(t, 1, strings.Count(out, "<link rel=\"icon\""))
			})
		}
	}
}

func TestNoncePlaceholderIsTheServers(t *testing.T) {
	assert.Equal(t, constants.CSPNoncePlaceholder, noncePlaceholder)
}

func TestRenderPageNoncePlaceholderInBrandText(t *testing.T) {
	// Back-to-back __CSP_NONCE__ substrings verify encoding does not preserve a recognizable placeholder.
	b := brandFor(t, UIDashboard, map[string]string{
		KeyProductName: "Acme __CSP_NONCE__ AI",
		KeyAboutText:   "About __CSP_NONCE__CSP_NONCE__ and __CSP_NONCE__",
	}, nil)
	for _, page := range []struct {
		name string
		page func(*testing.T) []byte
	}{{"dashboard", dashboardPage}, {"portal", portalPage}} {
		t.Run("the "+page.name+" page keeps the brand text through the nonce fill-in", func(t *testing.T) {
			in := page.page(t)
			out := render(t, in, b)

			templateNonces := strings.Count(string(in), `nonce="__CSP_NONCE__"`)
			assert.Equal(t, templateNonces, strings.Count(out, "__CSP_NONCE__"),
				"only the page's own nonce attributes carry the placeholder")
			assert.Equal(t, templateNonces, strings.Count(out, `nonce="__CSP_NONCE__"`))
			assert.Equal(t, b.Name, title(t, out))
			assert.Equal(t, b.PageData(), pageData(t, out))

			filled := strings.ReplaceAll(out, "__CSP_NONCE__", "abc123")
			assert.Equal(t, b.Name, title(t, filled))
			assert.Equal(t, b.PageData(), pageData(t, filled))
			assert.Equal(t, templateNonces, strings.Count(filled, `nonce="abc123"`))
		})
	}
}

func TestRenderPageIconLink(t *testing.T) {
	b := &Brand{Name: "Acme", Favicon: &Asset{Name: "favicon.png", Hash: "abc"}, ui: UIDashboard}
	icon := `<link rel="icon" href="/branding/favicon.png?v=abc">`
	for _, tc := range []struct {
		name, page, want string
	}{
		{
			"a page without a tab icon gets one after the data block",
			`<head><title>x</title></head>`,
			`<head><title>Acme</title><script id="branding-json" type="application/json">{"appName":"Acme","favicon":"/branding/favicon.png?v=abc"}</script>` + icon + `</head>`,
		},
		{
			"a shortcut icon and a second icon link are replaced by one link",
			`<head><title>x</title><link rel="shortcut icon" href="/a.ico"><link REL=icon href=/b.png></head>`,
			`<head><title>Acme</title><script id="branding-json" type="application/json">{"appName":"Acme","favicon":"/branding/favicon.png?v=abc"}</script>` + icon + `</head>`,
		},
		{
			"an unquoted rel=icon link right before the head ends is replaced, and the next tag stays",
			`<head><title>x</title><link rel=icon><meta name="next" content="kept"></head>`,
			`<head><title>Acme</title><script id="branding-json" type="application/json">{"appName":"Acme","favicon":"/branding/favicon.png?v=abc"}</script>` + icon + `<meta name="next" content="kept"></head>`,
		},
		{
			"a quoted shortcut icon link is replaced",
			`<head><title>x</title><link rel="shortcut icon" href="/a.ico"></head>`,
			`<head><title>Acme</title><script id="branding-json" type="application/json">{"appName":"Acme","favicon":"/branding/favicon.png?v=abc"}</script>` + icon + `</head>`,
		},
		{
			"an unquoted shortcut icon link is replaced, and the next tag stays",
			`<head><title>x</title><link rel=shortcut icon><meta name="next" content="kept"></head>`,
			`<head><title>Acme</title><script id="branding-json" type="application/json">{"appName":"Acme","favicon":"/branding/favicon.png?v=abc"}</script>` + icon + `<meta name="next" content="kept"></head>`,
		},
		{
			"a self-closing icon link is replaced",
			`<head><title>x</title><link rel="icon" href="/a.svg"/></head>`,
			`<head><title>Acme</title><script id="branding-json" type="application/json">{"appName":"Acme","favicon":"/branding/favicon.png?v=abc"}</script>` + icon + `</head>`,
		},
		{
			"an apple-touch-icon link is not a tab icon and stays",
			`<head><title>x</title><link rel="apple-touch-icon" href="/t.png"></head>`,
			`<head><title>Acme</title><script id="branding-json" type="application/json">{"appName":"Acme","favicon":"/branding/favicon.png?v=abc"}</script>` + icon + `<link rel="apple-touch-icon" href="/t.png"></head>`,
		},
		{
			"a page without a title gets one before the head ends",
			`<head><meta charset="utf-8"></head>`,
			`<head><meta charset="utf-8"><title>Acme</title><script id="branding-json" type="application/json">{"appName":"Acme","favicon":"/branding/favicon.png?v=abc"}</script>` + icon + `</head>`,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, render(t, []byte(tc.page), b))
		})
	}
	t.Run("a brand without a tab icon leaves the page's icon link", func(t *testing.T) {
		out := render(t, []byte(`<head><title>x</title><link rel="icon" href="/a.svg"></head>`), &Brand{Name: "Acme", ui: UIDashboard})
		assert.Equal(t, `<head><title>Acme</title><script id="branding-json" type="application/json">{"appName":"Acme"}</script><link rel="icon" href="/a.svg"></head>`, out)
	})
	t.Run("a page with neither a title nor a head end comes back unchanged", func(t *testing.T) {
		page := []byte(`<p>not a page</p>`)
		out, err := RenderPage(page, b)
		require.NoError(t, err)
		assert.Equal(t, page, out)
	})
}

func TestRenderPageManyIconLinks(t *testing.T) {
	// A copy of the page per link takes over 1000 times the page's size here, and about a minute of CPU
	// on a page at the route's size limit. Bytes are counted, not time, so a slow machine cannot fail this.
	b := &Brand{Name: "Acme", Favicon: &Asset{Name: "favicon.png", Hash: "abc"}, ui: UIDashboard}
	const links = 2000
	page := []byte(`<head><title>x</title>` + strings.Repeat(`<link rel="icon" href="/a.png"><meta name="k">`, links) + `</head>`)

	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	out, err := RenderPage(page, b)
	runtime.ReadMemStats(&after)
	require.NoError(t, err)

	want := `<head><title>Acme</title><script id="branding-json" type="application/json">{"appName":"Acme","favicon":"/branding/favicon.png?v=abc"}</script>` +
		`<link rel="icon" href="/branding/favicon.png?v=abc">` + strings.Repeat(`<meta name="k">`, links) + `</head>`
	assert.True(t, want == string(out), "the first link is replaced, the others go, everything between them stays")
	assert.Less(t, after.TotalAlloc-before.TotalAlloc, uint64(50*len(page)), "the page is not copied once per link")
}

func TestRenderPageSkipsCommentsScriptsAndStyles(t *testing.T) {
	b := &Brand{Name: "Acme", Favicon: &Asset{Name: "favicon.png", Hash: "abc"}, ui: UIDashboard}
	const head = `<title>Acme</title><script id="branding-json" type="application/json">{"appName":"Acme","favicon":"/branding/favicon.png?v=abc"}</script>`
	const icon = `<link rel="icon" href="/branding/favicon.png?v=abc">`
	for _, tc := range []struct {
		name, page, want string
	}{
		{
			"a title and an icon link in comments",
			`<head><!-- <title>old</title> --><title>Actual</title> <!-- <link rel="icon" href="/old.ico"> --></head>`,
			`<head><!-- <title>old</title> -->` + head + icon + ` <!-- <link rel="icon" href="/old.ico"> --></head>`,
		},
		{
			"a commented icon link before the page's own",
			`<head><title>x</title><!-- <link rel="icon" href="/old.ico"> --><link rel="icon" href="/a.ico"></head>`,
			`<head>` + head + `<!-- <link rel="icon" href="/old.ico"> -->` + icon + `</head>`,
		},
		{
			"a head end in a comment",
			`<head><!-- </head> --><meta charset="utf-8"></head>`,
			`<head><!-- </head> --><meta charset="utf-8">` + head + icon + `</head>`,
		},
		{
			"a title and an icon link in a script that also opens a comment",
			`<head><script nonce="__CSP_NONCE__">'<!--<title>s</title><link rel="icon">'</script><title>x</title></head>`,
			`<head><script nonce="__CSP_NONCE__">'<!--<title>s</title><link rel="icon">'</script>` + head + icon + `</head>`,
		},
		{
			"a title and an icon link in a style",
			`<head><style>/* <title>s</title><link rel="icon"> */</style><title>x</title></head>`,
			`<head><style>/* <title>s</title><link rel="icon"> */</style>` + head + icon + `</head>`,
		},
		{
			"a comment after the title that never ends",
			`<head><title>x</title><!-- <link rel="icon"></head>`,
			`<head>` + head + icon + `<!-- <link rel="icon"></head>`,
		},
		{
			"a comment before the title that never ends: the page has no title and comes back unchanged",
			`<head><!-- <title>x</title></head>`,
			`<head><!-- <title>x</title></head>`,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, render(t, []byte(tc.page), b))
		})
	}
}

func TestRenderPageLargeUnendedParts(t *testing.T) {
	// notMarkup must treat a part that never ends as running to the end of the page. Else the search for
	// the end of the first script reads the whole page again after each comment. The page is at the
	// route's 4 MiB limit, and the time limit leaves room for a slow machine.
	const part = `<script <!-- -->`
	rest := strings.Repeat(part, 4<<20/len(part))
	started := time.Now()
	out := render(t, []byte(`<title>x</title>`+rest), &Brand{Name: "Acme", ui: UIDashboard})
	assert.Less(t, time.Since(started), time.Minute)
	assert.True(t, strings.HasPrefix(out, `<title>Acme</title>`) && strings.HasSuffix(out, rest))
}
