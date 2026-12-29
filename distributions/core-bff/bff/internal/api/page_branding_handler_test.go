package api

import (
	"bytes"
	"encoding/json"
	"html"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"

	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/constants"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/models"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/repofile"
)

// The pages are the repository's own templates, filled in the way the build and Node fill them: the
// build writes the title and adds the tab icon link, Node writes the federation JSON. Paths are
// from the repository root.
const (
	dashboardPageTemplate = "frontend/src/index.html"
	portalPageTemplate    = "distributions/maas-portal/src/index.html"
	builtFaviconLink      = `<link href="/odh-favicon.svg" rel="icon">`
)

func filledPage(t *testing.T, template, title string) []byte {
	t.Helper()
	raw, err := os.ReadFile(repofile.Path(t, template))
	require.NoError(t, err)
	page := string(raw)
	for _, placeholder := range []string{"<%= htmlRspackPlugin.options.title %>", "</head>", constants.CSPNoncePlaceholder} {
		require.Contains(t, page, placeholder, "%s changed; update this test's page", template)
	}
	page = strings.Replace(page, "<%= htmlRspackPlugin.options.title %>", title, 1)
	page = strings.Replace(page, "<?- mfRemotesJson ?>", `{"remotes":[]}`, 1)
	page = strings.Replace(page, "</head>", builtFaviconLink+"</head>", 1)
	return []byte(page)
}

// portalCM is brandCM with the portal's own tab icon, which the portal serves as favicon.png.
func portalCM(rv string) *corev1.ConfigMap {
	cm := brandCM(rv)
	cm.BinaryData["portal-favicon.png"] = testPNG(6)
	return cm
}

func postPage(app *App, remoteAddr string, page []byte, headers map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, PageBrandingPath, bytes.NewReader(page))
	req.RemoteAddr = remoteAddr
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rr := httptest.NewRecorder()
	app.Routes().ServeHTTP(rr, req)
	return rr
}

func TestPageBrandingAnswersOnlyALoopbackPeer(t *testing.T) {
	app := newBrandApp(t, branding.UIDashboard, storedSource(brandCM("7")), brandCM("7"))
	page := filledPage(t, dashboardPageTemplate, "Red Hat OpenShift AI")

	for _, peer := range []string{"127.0.0.1:41000", "[::1]:41000"} {
		t.Run("allowed: "+peer, func(t *testing.T) {
			rr := postPage(app, peer, page, nil)
			assert.Equal(t, http.StatusOK, rr.Code)
			assert.Contains(t, rr.Body.String(), "<title>Acme AI Cloud</title>")
		})
	}
	spoofed := map[string]string{
		"X-Forwarded-For": "127.0.0.1",
		"Forwarded":       "for=127.0.0.1",
		"X-Real-IP":       "127.0.0.1",
	}
	for _, tc := range []struct {
		name, peer string
		headers    map[string]string
	}{
		{"a pod network peer", "10.128.0.5:41000", nil},
		{"an IPv6 unique local peer", "[fd00::5]:41000", nil},
		{"a peer address that does not parse", "not-an-address", nil},
		{"a pod network peer with forwarded headers naming loopback", "10.128.0.5:41000", spoofed},
		{"an outside peer with forwarded headers naming loopback", "192.0.2.1:1234", spoofed},
	} {
		t.Run("refused: "+tc.name, func(t *testing.T) {
			for _, method := range []string{http.MethodPost, http.MethodGet, http.MethodPut} {
				req := httptest.NewRequest(method, PageBrandingPath, bytes.NewReader(page))
				req.RemoteAddr = tc.peer
				for k, v := range tc.headers {
					req.Header.Set(k, v)
				}
				rr := httptest.NewRecorder()
				app.Routes().ServeHTTP(rr, req)
				assert.Equal(t, http.StatusNotFound, rr.Code, method)
				assert.NotContains(t, rr.Body.String(), "Acme", method)
				assert.Empty(t, rr.Header().Get(constants.HeaderAllow), "a refused peer does not learn the method", method)
			}
		})
	}
	t.Run("allowed over a real loopback connection", func(t *testing.T) {
		ts := httptest.NewServer(app.Routes())
		defer ts.Close()
		req, err := http.NewRequest(http.MethodPost, ts.URL+PageBrandingPath, bytes.NewReader(page))
		require.NoError(t, err)
		req.Header.Set("X-Forwarded-For", "192.0.2.1")
		resp, err := http.DefaultClient.Do(req)
		require.NoError(t, err)
		defer resp.Body.Close()
		assert.Equal(t, http.StatusOK, resp.StatusCode, "a forwarded header does not refuse a loopback peer either")
	})
}

func TestPageBrandingAnswers(t *testing.T) {
	loopback := "127.0.0.1:41000"
	page := filledPage(t, dashboardPageTemplate, "Red Hat OpenShift AI")

	t.Run("the dashboard page comes back branded, as text that is never cached", func(t *testing.T) {
		app := newBrandApp(t, branding.UIDashboard, storedSource(brandCM("7")), brandCM("7"))
		b := app.brand.current().brand
		rr := postPage(app, loopback, page, map[string]string{constants.HeaderContentType: "text/html"})
		require.Equal(t, http.StatusOK, rr.Code)

		want, err := branding.RenderPage(page, b)
		require.NoError(t, err)
		assert.Equal(t, string(want), rr.Body.String())
		assert.Contains(t, rr.Body.String(), `<link rel="icon" href="/branding/favicon.ico?v=`+b.Favicon.Hash+`">`)
		assert.NotContains(t, rr.Body.String(), builtFaviconLink)
		assert.Equal(t, strings.Count(string(page), `nonce="`+constants.CSPNoncePlaceholder+`"`),
			strings.Count(rr.Body.String(), `nonce="`+constants.CSPNoncePlaceholder+`"`), "Node fills in the nonce afterwards")

		h := rr.Header()
		assert.Equal(t, "text/plain; charset=utf-8", h.Get(constants.HeaderContentType))
		assert.Equal(t, constants.XContentTypeOptionsNoSniff, h.Get(constants.HeaderXContentTypeOptions))
		assert.Equal(t, "default-src 'none'; sandbox", h.Get(constants.HeaderContentSecurityPolicy))
		assert.Equal(t, constants.CacheControlNoStore, h.Get(constants.HeaderCacheControl))
		assert.Equal(t, len(want), int(rr.Result().ContentLength))
	})
	t.Run("a name with quotes and an ampersand is escaped in the title and the data block", func(t *testing.T) {
		cm := nameOnlyCM(`Acme "AI" & Co`, "8")
		app := newBrandApp(t, branding.UIDashboard, storedSource(cm), cm)
		rr := postPage(app, loopback, page, nil)
		require.Equal(t, http.StatusOK, rr.Code)
		assert.Contains(t, rr.Body.String(), `<title>Acme &#34;AI&#34; &amp; Co</title><script id="branding-json" type="application/json">{"appName":"Acme \"AI\" \u0026 Co"}</script>`)
	})
	for _, tc := range []struct {
		name string
		app  func(t *testing.T) *App
	}{
		{"branding is off", func(t *testing.T) *App { return newTestApp() }},
		{"the brand ConfigMap is empty", func(t *testing.T) *App {
			return newBrandApp(t, branding.UIDashboard, storedSource(emptyCM("3")), emptyCM("3"))
		}},
	} {
		t.Run("204 when "+tc.name, func(t *testing.T) {
			rr := postPage(tc.app(t), loopback, page, nil)
			assert.Equal(t, http.StatusNoContent, rr.Code)
			assert.Empty(t, rr.Body.String())
			assert.Equal(t, constants.CacheControlNoStore, rr.Header().Get(constants.HeaderCacheControl))
		})
	}
	t.Run("405 with Allow: POST for other methods from a loopback peer", func(t *testing.T) {
		app := newBrandApp(t, branding.UIDashboard, storedSource(brandCM("7")), brandCM("7"))
		for _, method := range []string{http.MethodGet, http.MethodHead, http.MethodPut, http.MethodDelete} {
			req := httptest.NewRequest(method, PageBrandingPath, nil)
			req.RemoteAddr = loopback
			rr := httptest.NewRecorder()
			app.Routes().ServeHTTP(rr, req)
			assert.Equal(t, http.StatusMethodNotAllowed, rr.Code, method)
			assert.Equal(t, http.MethodPost, rr.Header().Get(constants.HeaderAllow), method)
		}
	})
	t.Run("413 above 4 MiB; 4 MiB itself is read", func(t *testing.T) {
		app := newBrandApp(t, branding.UIDashboard, storedSource(brandCM("7")), brandCM("7"))
		atLimit := append(bytes.Clone(page), bytes.Repeat([]byte(" "), maxPageBrandingBytes-len(page))...)
		assert.Equal(t, http.StatusOK, postPage(app, loopback, atLimit, nil).Code)
		rr := postPage(app, loopback, append(atLimit, ' '), nil)
		assert.Equal(t, http.StatusRequestEntityTooLarge, rr.Code)
		assert.NotContains(t, rr.Body.String(), "Acme")
	})
}

// With ALLOWED_ORIGINS set, a CORS preflight to the page route gets the route's own answer; every
// other path keeps its preflight answer.
func TestPageBrandingIsLeftOutOfCORS(t *testing.T) {
	const origin = "https://browser.example"
	app := newBrandApp(t, branding.UIDashboard, storedSource(brandCM("7")), brandCM("7"), func(a *App) {
		a.config.AllowedOrigins = []string{origin}
	})
	preflight := func(path, peer string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodOptions, path, nil)
		req.RemoteAddr = peer
		req.Header.Set("Origin", origin)
		req.Header.Set("Access-Control-Request-Method", http.MethodPost)
		rr := httptest.NewRecorder()
		app.Routes().ServeHTTP(rr, req)
		return rr
	}

	t.Run("404 for a peer that is not loopback", func(t *testing.T) {
		rr := preflight(PageBrandingPath, "10.128.0.5:41000")
		assert.Equal(t, http.StatusNotFound, rr.Code)
		assert.Empty(t, rr.Header().Get(constants.HeaderAllow))
		assert.Empty(t, rr.Header().Get("Access-Control-Allow-Origin"))
	})
	t.Run("405 with Allow: POST for a loopback peer", func(t *testing.T) {
		rr := preflight(PageBrandingPath, "127.0.0.1:41000")
		assert.Equal(t, http.StatusMethodNotAllowed, rr.Code)
		assert.Equal(t, http.MethodPost, rr.Header().Get(constants.HeaderAllow))
		assert.Empty(t, rr.Header().Get("Access-Control-Allow-Origin"))
	})
	t.Run("another path keeps its preflight answer", func(t *testing.T) {
		rr := preflight(BrandSettingsPath, "10.128.0.5:41000")
		assert.Equal(t, http.StatusNoContent, rr.Code)
		assert.Equal(t, origin, rr.Header().Get("Access-Control-Allow-Origin"))
	})
}

// The portal's core-bff serves its own page: the brand is written in on every request, before the
// nonce is filled in, and the page is never cached.
func TestPortalPageCarriesTheBrand(t *testing.T) {
	t.Setenv(constants.CSPModeEnvVar, "enforce")
	page := filledPage(t, portalPageTemplate, "Red Hat AI Models")
	serve := func(t *testing.T, app *App, path string) (*http.Response, string) {
		t.Helper()
		ts := httptest.NewServer(app.Routes())
		t.Cleanup(ts.Close)
		resp, err := http.Get(ts.URL + path)
		require.NoError(t, err)
		defer resp.Body.Close()
		body, err := io.ReadAll(resp.Body)
		require.NoError(t, err)
		return resp, string(body)
	}
	staticDir := func(t *testing.T) func(*App) {
		dir := t.TempDir()
		require.NoError(t, os.WriteFile(filepath.Join(dir, constants.IndexHTMLFileName), page, 0600))
		return func(a *App) { a.config.StaticAssetsDir = dir }
	}

	for _, path := range []string{"/", "/models", "/" + constants.IndexHTMLFileName} {
		t.Run("with a brand: "+path, func(t *testing.T) {
			app := newBrandApp(t, branding.UIPortal, storedSource(portalCM("7")), portalCM("7"), staticDir(t))
			b := app.brand.current().brand
			require.NotNil(t, b.Favicon)
			resp, body := serve(t, app, path)
			require.Equal(t, http.StatusOK, resp.StatusCode)

			nonce := cspNonce(t, resp.Header.Get(constants.HeaderContentSecurityPolicy))
			want, err := branding.RenderPage(page, b)
			require.NoError(t, err)
			assert.Equal(t, strings.ReplaceAll(string(want), constants.CSPNoncePlaceholder, nonce), body)
			assert.Contains(t, body, "<title>Acme Model Portal</title><script id=\"branding-json\"")
			assert.Contains(t, body, `<link rel="icon" href="/maas-portal/branding/favicon.png?v=`+b.Favicon.Hash+`">`)
			assert.Equal(t, strings.Count(string(page), "<script nonce="), strings.Count(body, `<script nonce="`+nonce+`"`),
				"every script tag of the page carries the nonce")
			assert.NotContains(t, body, constants.CSPNoncePlaceholder)
			assert.Equal(t, constants.CacheControlNoStore, resp.Header.Get(constants.HeaderCacheControl))
		})
	}
	t.Run("a brand text holding the nonce placeholder is not filled in with the nonce", func(t *testing.T) {
		cm := portalCM("9")
		cm.Data[branding.KeyPortalName] = "Acme " + constants.CSPNoncePlaceholder + " Portal"
		cm.Data[branding.KeyAboutText] = "About " + constants.CSPNoncePlaceholder
		app := newBrandApp(t, branding.UIPortal, storedSource(cm), cm, staticDir(t))
		b := app.brand.current().brand
		resp, body := serve(t, app, "/")
		require.Equal(t, http.StatusOK, resp.StatusCode)
		nonce := cspNonce(t, resp.Header.Get(constants.HeaderContentSecurityPolicy))

		_, rest, _ := strings.Cut(body, "<title>")
		titleText, _, found := strings.Cut(rest, "</title>")
		require.True(t, found)
		assert.Equal(t, "Acme "+constants.CSPNoncePlaceholder+" Portal", html.UnescapeString(titleText))

		_, rest, _ = strings.Cut(body, `<script id="`+branding.PageElementID+`" type="application/json">`)
		dataText, _, found := strings.Cut(rest, "</script>")
		require.True(t, found)
		var data branding.PageBranding
		require.NoError(t, json.Unmarshal([]byte(dataText), &data))
		assert.Equal(t, b.PageData(), data)
		assert.Equal(t, "Acme "+constants.CSPNoncePlaceholder+" Portal", data.AppName)

		assert.NotContains(t, body, nonce+" Portal")
		assert.Equal(t, strings.Count(string(page), "<script nonce="), strings.Count(body, `<script nonce="`+nonce+`"`),
			"every script tag of the page carries the header's nonce")
		assert.Equal(t, strings.Count(string(page), "nonce="), strings.Count(body, `nonce="`+nonce+`"`))
	})
	for _, tc := range []struct {
		name string
		app  func(t *testing.T) *App
	}{
		{"branding is off", func(t *testing.T) *App { return newTestApp(staticDir(t)) }},
		{"the brand ConfigMap is empty", func(t *testing.T) *App {
			return newBrandApp(t, branding.UIPortal, storedSource(emptyCM("3")), emptyCM("3"), staticDir(t))
		}},
	} {
		t.Run("no brand gives the page byte for byte when "+tc.name, func(t *testing.T) {
			resp, body := serve(t, tc.app(t), "/")
			require.Equal(t, http.StatusOK, resp.StatusCode)
			nonce := cspNonce(t, resp.Header.Get(constants.HeaderContentSecurityPolicy))
			assert.Equal(t, strings.ReplaceAll(string(page), constants.CSPNoncePlaceholder, nonce), body)
			assert.Equal(t, constants.CacheControlNoStore, resp.Header.Get(constants.HeaderCacheControl))
		})
	}
}

// A brand without a product name, on both UIs: the config, the page title and the files.
func TestBrandWithoutAProductName(t *testing.T) {
	logoOnly := emptyCM("7")
	logoOnly.BinaryData = map[string][]byte{"logo-light.png": testPNG(1)}
	portalNameOnly := emptyCM("7")
	portalNameOnly.Data = map[string]string{branding.KeyPortalName: "Acme Model Portal"}
	dashboardTitle, portalTitle := "Red Hat OpenShift AI", "Red Hat AI Models"
	for _, tc := range []struct {
		name    string
		ui      branding.UI
		cm      *corev1.ConfigMap
		title   string
		appName any
		logo    string
	}{
		{"only a logo, dashboard", branding.UIDashboard, logoOnly, dashboardTitle, nil, "/branding/logo-light.png"},
		{"only a logo, portal", branding.UIPortal, logoOnly, portalTitle, nil, "/maas-portal/branding/logo-light.png"},
		{"only a portal name, dashboard", branding.UIDashboard, portalNameOnly, dashboardTitle, nil, ""},
		{"only a portal name, portal", branding.UIPortal, portalNameOnly, "Acme Model Portal", "Acme Model Portal", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			require.NoError(t, os.WriteFile(filepath.Join(dir, constants.IndexHTMLFileName), filledPage(t, portalPageTemplate, portalTitle), 0600))
			app := newBrandApp(t, tc.ui, storedSource(tc.cm), tc.cm, func(a *App) { a.config.StaticAssetsDir = dir })

			var page *httptest.ResponseRecorder
			if tc.ui == branding.UIDashboard {
				page = postPage(app, "127.0.0.1:41000", filledPage(t, dashboardPageTemplate, dashboardTitle), nil)
			} else {
				page = serveBrand(app, http.MethodGet, "/")
			}
			require.Equal(t, http.StatusOK, page.Code)
			assert.Contains(t, page.Body.String(), "<title>"+tc.title+`</title><script id="branding-json"`)

			var config struct {
				Status models.BrandingStatus
				Page   map[string]any
			}
			rr := serveBrand(app, http.MethodGet, BrandConfigPath)
			require.Equal(t, http.StatusOK, rr.Code)
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &config))
			assert.Equal(t, models.BrandingStateLive, config.Status.State)
			require.NotNil(t, config.Page)
			assert.Equal(t, tc.appName, config.Page["appName"], "left out, not blank, without a name")

			file := serveBrand(app, http.MethodGet, "/branding/logo-light.png")
			if tc.logo == "" {
				assert.Equal(t, http.StatusNotFound, file.Code)
				return
			}
			assert.Contains(t, config.Page["logoLight"], tc.logo+"?v=")
			assert.Equal(t, http.StatusOK, file.Code)
			assert.Equal(t, testPNG(1), file.Body.Bytes())
		})
	}
}
