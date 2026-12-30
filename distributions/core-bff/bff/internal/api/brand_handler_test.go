package api

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"

	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/config"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/models"
)

// newBrandApp is a core-bff whose loader serves cm for ui and reads src from then on.
func newBrandApp(t *testing.T, ui branding.UI, src brandSource, cm *corev1.ConfigMap, overrides ...func(*App)) *App {
	t.Helper()
	app := newTestApp(overrides...)
	app.brand = newBrandLoader(ui, src, quietLogger())
	if writes, ok := src.(brandWriter); ok {
		app.brandWrites = writes
	}
	if cm != nil {
		app.brand.apply(cm)
	}
	t.Cleanup(app.brand.stop)
	return app
}

// storedSource is a source that holds cm, as the API server would after the read that loaded it.
func storedSource(cm *corev1.ConfigMap) *memoryBrandSource {
	s := &memoryBrandSource{}
	s.set(cm)
	return s
}

func serveBrand(app *App, method, url string) *httptest.ResponseRecorder {
	rr := httptest.NewRecorder()
	app.Routes().ServeHTTP(rr, httptest.NewRequest(method, url, nil))
	return rr
}

// withFavicon returns brandCM(rv) with a favicon whose bytes differ.
func withFavicon(rv string) *corev1.ConfigMap {
	cm := brandCM(rv)
	cm.BinaryData["favicon.ico"] = testICO(9)
	return cm
}

func TestBrandFileResponseHeaders(t *testing.T) {
	app := newBrandApp(t, branding.UIDashboard, storedSource(brandCM("7")), brandCM("7"))
	types := map[string]string{"logo-light.png": "image/png", "logo-dark.png": "image/png", "favicon.ico": "image/x-icon"}
	assets := app.brand.current().brand.Assets()
	require.Len(t, assets, 3)
	for _, a := range assets {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			rr := serveBrand(app, method, "/branding/"+a.Name+"?v="+a.Hash)
			require.Equal(t, http.StatusOK, rr.Code, a.Name)
			h := rr.Header()
			assert.Equal(t, types[a.Name], h.Get("Content-Type"), a.Name)
			assert.Equal(t, "nosniff", h.Get("X-Content-Type-Options"), a.Name)
			assert.Equal(t, "default-src 'none'; style-src 'unsafe-inline'; sandbox", h.Get("Content-Security-Policy"), a.Name)
			assert.Equal(t, "same-origin", h.Get("Cross-Origin-Resource-Policy"), a.Name)
			assert.Equal(t, "public, max-age=31536000, immutable", h.Get("Cache-Control"), "the hashed URL may be cached for good")
			assert.Equal(t, strconv.Itoa(len(a.Data)), h.Get("Content-Length"), a.Name)
			assert.Empty(t, h.Get("ETag"))
			if method == http.MethodHead {
				assert.Empty(t, rr.Body.Bytes(), "HEAD sends no body")
			} else {
				assert.Equal(t, a.Data, rr.Body.Bytes(), a.Name)
			}
		}
	}
}

// An SVG file runs nothing when it is opened on its own: it is served with its image type, nosniff and a
// sandbox CSP that allows no script, like the other brand files.
func TestBrandFileServesSVGWithTheSandboxHeaders(t *testing.T) {
	svg := `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>`
	cm := nameOnlyCM("Acme", "7")
	cm.Data["logo-light.svg"] = svg
	app := newBrandApp(t, branding.UIDashboard, storedSource(cm), cm)
	logo := app.brand.current().brand.LogoLight
	require.NotNil(t, logo)

	rr := serveBrand(app, http.MethodGet, "/branding/logo-light.svg?v="+logo.Hash)
	require.Equal(t, http.StatusOK, rr.Code)
	h := rr.Header()
	assert.Equal(t, "image/svg+xml; charset=utf-8", h.Get("Content-Type"))
	assert.Equal(t, "nosniff", h.Get("X-Content-Type-Options"))
	assert.Equal(t, "default-src 'none'; style-src 'unsafe-inline'; sandbox", h.Get("Content-Security-Policy"))
	assert.Equal(t, "same-origin", h.Get("Cross-Origin-Resource-Policy"))
	assert.Equal(t, svg, rr.Body.String())
}

func TestBrandFileByName(t *testing.T) {
	app := newBrandApp(t, branding.UIDashboard, storedSource(brandCM("7")), brandCM("7"))
	favicon := app.brand.current().brand.Favicon

	rr := serveBrand(app, http.MethodGet, "/branding/favicon.ico")
	require.Equal(t, http.StatusOK, rr.Code, "served by name, so a replica that has not seen the hash still answers")
	assert.Equal(t, favicon.Data, rr.Body.Bytes())
	assert.Contains(t, rr.Header().Get("Cache-Control"), "no-store", "without the current hash the file must not be cached")

	rr = serveBrand(app, http.MethodGet, "/branding/favicon.ico?v=0000000000000000")
	require.Equal(t, http.StatusOK, rr.Code)
	assert.Contains(t, rr.Header().Get("Cache-Control"), "no-store", "an old hash gets today's file, not cached")

	for _, url := range []string{
		"/branding/default/favicon.ico",
		"/branding/acme/favicon.ico",
		"/branding/portal-favicon.ico",
		"/branding/favicon.png",
		"/branding/FAVICON.ICO",
		"/branding/",
		"/branding/" + favicon.Hash + "/favicon.ico",
	} {
		rr := serveBrand(app, http.MethodGet, url)
		assert.Equal(t, http.StatusNotFound, rr.Code, url)
		assert.Contains(t, rr.Header().Get("Cache-Control"), "no-store", url)
	}

	nameOnly := newBrandApp(t, branding.UIDashboard, storedSource(nameOnlyCM("Acme", "7")), nameOnlyCM("Acme", "7"))
	assert.Equal(t, http.StatusNotFound, serveBrand(nameOnly, http.MethodGet, "/branding/favicon.ico").Code, "a brand without files")
	assert.Equal(t, http.StatusNotFound, serveBrand(newTestApp(), http.MethodGet, "/branding/favicon.ico").Code,
		"branding off answers 404, not the SPA page")
}

func TestBrandFileOtherMethods(t *testing.T) {
	app := newBrandApp(t, branding.UIDashboard, storedSource(brandCM("7")), brandCM("7"))
	for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodDelete} {
		rr := serveBrand(app, method, "/branding/favicon.ico")
		assert.Equal(t, http.StatusMethodNotAllowed, rr.Code, method)
		assert.Equal(t, "GET, HEAD", rr.Header().Get("Allow"), method)
		assert.Contains(t, rr.Header().Get("Cache-Control"), "no-store", method)
	}
}

// Replica skew: a page from the pod that has the new brand asks for the new file, and the request
// lands on a pod that has not polled since the change. That pod reads the brand once and serves the
// new bytes under the new URL, never the old bytes, so no browser caches the old picture under it.
func TestBrandFileForAVersionAnotherReplicaServes(t *testing.T) {
	src := &memoryBrandSource{}
	src.set(brandCM("7"))
	a := newBrandApp(t, branding.UIDashboard, src, brandCM("7"))
	b := newBrandApp(t, branding.UIDashboard, src, brandCM("7"))
	oldHash := b.brand.current().brand.Favicon.Hash

	src.set(withFavicon("8"))
	a.brand.apply(withFavicon("8")) // the pod that polled first
	newFavicon := a.brand.current().brand.Favicon
	require.NotEqual(t, oldHash, newFavicon.Hash)
	require.Equal(t, oldHash, b.brand.current().brand.Favicon.Hash, "b has not polled yet")

	versionReads := src.versions.Load()
	rr := serveBrand(b, http.MethodGet, "/branding/favicon.ico?v="+newFavicon.Hash)
	require.Equal(t, http.StatusOK, rr.Code)
	assert.Equal(t, newFavicon.Data, rr.Body.Bytes(), "the new bytes, not the old ones under the new URL")
	assert.Contains(t, rr.Header().Get("Cache-Control"), "immutable")
	assert.Equal(t, versionReads+1, src.versions.Load(), "one read of the brand")
	assert.Equal(t, "8", b.brand.current().version, "the read also moved b to the new brand")

	versionReads = src.versions.Load()
	rr = serveBrand(b, http.MethodGet, "/branding/logo-light.png?v="+b.brand.current().brand.LogoLight.Hash)
	require.Equal(t, http.StatusOK, rr.Code)
	assert.Equal(t, versionReads, src.versions.Load(), "the file b already serves needs no read")
}

// Many requests for a version this core-bff does not serve while the API server hangs: exactly one
// read runs for all of them, and a request inside the gap after it does not start another. The time
// bound only guards against a hang; the read count is the check.
func TestCatchUpRunsOneReadForConcurrentRequests(t *testing.T) {
	src := &hangingBrandSource{started: make(chan struct{}, 1)}
	app := newBrandApp(t, branding.UIDashboard, src, brandCM("7"))

	var wg sync.WaitGroup
	for range 6 {
		wg.Go(func() {
			rr := serveBrand(app, http.MethodGet, "/branding/favicon.ico?v=0000000000000000")
			assert.Equal(t, http.StatusOK, rr.Code)
		})
	}
	within(t, 10*catchUpTimeout, "concurrent file requests during a hanging read", wg.Wait)
	assert.Equal(t, int32(1), src.calls.Load(), "one read for all of them")

	serveBrand(app, http.MethodGet, "/branding/favicon.ico?v=0000000000000001")
	assert.Equal(t, int32(1), src.calls.Load(), "the gap counts from the end of the read")
}

// Replica skew where the new brand adds a file the old one lacked: the request for it catches up
// and gets the new file instead of a 404.
func TestBrandFileAddedOnAnotherReplica(t *testing.T) {
	old := brandCM("7")
	delete(old.BinaryData, "favicon.ico")
	src := storedSource(brandCM("8"))
	app := newBrandApp(t, branding.UIDashboard, src, old)
	require.Nil(t, app.brand.current().brand.Favicon)

	other := newBrandApp(t, branding.UIDashboard, src, brandCM("8"))
	favicon := other.brand.current().brand.Favicon
	rr := serveBrand(app, http.MethodGet, "/branding/favicon.ico?v="+favicon.Hash)
	require.Equal(t, http.StatusOK, rr.Code)
	assert.Equal(t, favicon.Data, rr.Body.Bytes())
	assert.Equal(t, int32(1), src.versions.Load())
}

// Only a request that names a version this core-bff does not serve, for a name a brand file can
// have, starts a read.
func TestBrandFileRequestsThatDoNotRead(t *testing.T) {
	src := storedSource(brandCM("7"))
	app := newBrandApp(t, branding.UIDashboard, src, brandCM("7"))
	for _, url := range []string{
		"/branding/favicon.ico",
		"/branding/logo-light.png",
		"/branding/whatever?v=1",
		"/branding/favicon.gif?v=1",
		"/branding/portal-favicon.png?v=1",
		"/branding/portal-favicon.ico?v=1",
		"/branding/portal-logo-light.png?v=1",
		"/branding/portal-logo-dark.png?v=1",
		"/branding/logo-light.ico?v=1",
		"/branding/acme/favicon.ico?v=1",
		"/branding/favicon.ico?v=" + app.brand.current().brand.Favicon.Hash,
	} {
		rr := serveBrand(app, http.MethodGet, url)
		assert.Equal(t, int32(0), src.versions.Load(), url)
		if strings.HasPrefix(url, "/branding/portal-") {
			assert.Equal(t, http.StatusNotFound, rr.Code, "a storage key is not served: %s", url)
		}
	}
}

// debugLogs makes an App log at debug level into logs.
func debugLogs(logs *bytes.Buffer) func(*App) {
	return func(a *App) {
		a.logger = slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	}
}

// assertLogged checks that logs hold a line with msg whose own attributes, after the request's
// correlation values, end with attrs.
func assertLogged(t *testing.T, logs, msg, attrs string, what string) {
	t.Helper()
	for _, line := range strings.Split(logs, "\n") {
		if strings.Contains(line, "msg=\""+msg+"\"") && strings.HasSuffix(line, " "+attrs) {
			return
		}
	}
	t.Errorf("%s: no line %q ending with %q in\n%s", what, msg, attrs, logs)
}

// assertNoBrandContent checks that logs hold no brand name, About text or file bytes of brandCM.
func assertNoBrandContent(t *testing.T, logs string) {
	t.Helper()
	assert.NotContains(t, logs, "Acme")
	assert.NotContains(t, logs, "About")
	for _, data := range brandCM("0").BinaryData {
		assert.NotContains(t, logs, string(data))
	}
}

// Each 404 and each catch-up read of a brand file is logged at debug level with its reason.
func TestBrandFileDebugLogs(t *testing.T) {
	var logs bytes.Buffer
	stored := brandCM("8")
	stored.Data[branding.KeyAboutText] = "About Acme"
	stored.BinaryData["favicon.ico"] = testICO(9)
	app := newBrandApp(t, branding.UIDashboard, storedSource(stored), brandCM("7"), debugLogs(&logs))

	for _, tc := range []struct{ url, msg, attrs string }{
		{"/branding/whatever.png?v=1", "brand file not found", `reason="not a served file name"`},
		{"/branding/portal-favicon.png", "brand file not found", `reason="not a served file name"`},
		{"/branding/favicon.png", "brand file not found", `reason="the served brand has no such file" file=favicon.png version=7`},
		{"/branding/favicon.ico?v=0000000000000000", "brand file catch-up", "file=favicon.ico version_before=7 version=8 requested_version_served=false"},
	} {
		logs.Reset()
		serveBrand(app, http.MethodGet, tc.url)
		assertLogged(t, logs.String(), tc.msg, tc.attrs, tc.url)
		assertNoBrandContent(t, logs.String())
	}

	logs.Reset()
	off := newTestApp(debugLogs(&logs))
	require.Equal(t, http.StatusNotFound, serveBrand(off, http.MethodGet, "/branding/favicon.ico").Code)
	assertLogged(t, logs.String(), "brand file not found", `reason="branding is off"`, "branding off")
}

// A served file is not logged.
func TestBrandFileServedIsNotLogged(t *testing.T) {
	var logs bytes.Buffer
	app := newBrandApp(t, branding.UIDashboard, storedSource(brandCM("7")), brandCM("7"), debugLogs(&logs))
	require.Equal(t, http.StatusOK, serveBrand(app, http.MethodGet, "/branding/favicon.ico").Code)
	assert.NotContains(t, logs.String(), "brand file")
}

func TestBrandFilesWithBrandingOffAre404ForEveryMethod(t *testing.T) {
	app := newTestApp()
	for _, method := range []string{http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodDelete} {
		rr := serveBrand(app, method, "/branding/favicon.ico")
		assert.Equal(t, http.StatusNotFound, rr.Code, method)
		assert.Empty(t, rr.Header().Get("Allow"), method)
	}
}

// A read with a done context calls nothing, every time.
func TestBrandReadWithADoneContextReadsNothing(t *testing.T) {
	src := &memoryBrandSource{}
	l := newBrandLoader(branding.UIDashboard, src, quietLogger())
	t.Cleanup(l.stop)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	for range 100 {
		l.read(ctx, false)
	}
	assert.Equal(t, int32(0), src.versions.Load())
}

// A request that goes away while it waits for the catch-up read leaves at once; the read goes on
// for the others.
func TestCatchUpWaiterLeavesWhenItsRequestEnds(t *testing.T) {
	src := &hangingBrandSource{started: make(chan struct{}, 1)}
	l := newBrandLoader(branding.UIDashboard, src, quietLogger())
	t.Cleanup(l.stop)

	first := make(chan struct{})
	go func() {
		defer close(first)
		l.catchUp(context.Background())
	}()
	<-src.started

	ctx, cancel := context.WithCancel(context.Background())
	left := make(chan struct{})
	go func() {
		defer close(left)
		l.catchUp(ctx)
	}()
	cancel()
	within(t, 200*time.Millisecond, "a cancelled waiter", func() { <-left })
	within(t, catchUpTimeout+time.Second, "the catch-up read", func() { <-first })
	assert.Equal(t, int32(1), src.calls.Load())
}

// A catch-up read that runs into its own short deadline is not a failed read: it is not logged and
// the status does not turn to Loading.
func TestCatchUpDeadlineIsNotAFailure(t *testing.T) {
	var logs bytes.Buffer
	src := &hangingBrandSource{started: make(chan struct{}, 1)}
	l := newBrandLoader(branding.UIDashboard, src, slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(l.stop)
	l.apply(brandCM("7"))
	within(t, catchUpTimeout+time.Second, "the catch-up read", func() { l.catchUp(context.Background()) })
	assert.NotContains(t, logs.String(), "brand read failed")
	assert.Equal(t, models.BrandingStateLive, l.current().status().State)
}

func TestCatchUpAfterStopReadsNothing(t *testing.T) {
	src := &memoryBrandSource{}
	l := newBrandLoader(branding.UIDashboard, src, quietLogger())
	l.stop()
	within(t, 200*time.Millisecond, "a catch-up after stop", func() { l.catchUp(context.Background()) })
	assert.Equal(t, int32(0), src.versions.Load())
}

// overlapSource records how many reads run at the same time.
type overlapSource struct {
	inFlight, most atomic.Int32
}

func (s *overlapSource) Version(context.Context) (string, error) {
	n := s.inFlight.Add(1)
	defer s.inFlight.Add(-1)
	for {
		m := s.most.Load()
		if n <= m || s.most.CompareAndSwap(m, n) {
			break
		}
	}
	time.Sleep(5 * time.Millisecond)
	return "7", nil
}

func (s *overlapSource) Get(context.Context) (*corev1.ConfigMap, error) { return brandCM("7"), nil }

// Polls and a catch-up read never run at the same time, so an older read cannot publish its
// result after a newer one.
func TestBrandReadsDoNotOverlap(t *testing.T) {
	src := &overlapSource{}
	l := newBrandLoader(branding.UIDashboard, src, quietLogger())
	t.Cleanup(l.stop)
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() { l.read(context.Background(), false) })
	}
	wg.Go(func() { l.catchUp(context.Background()) })
	within(t, 2*time.Second, "the reads", wg.Wait)
	assert.Equal(t, int32(1), src.most.Load())
}

func getBrandConfig(t *testing.T, app *App, url string) (int, models.BrandConfig, http.Header) {
	t.Helper()
	rr := serveBrand(app, http.MethodGet, url)
	var out models.BrandConfig
	if rr.Code == http.StatusOK {
		require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &out))
	}
	return rr.Code, out, rr.Header()
}

func TestBrandConfigAPI(t *testing.T) {
	app := newBrandApp(t, branding.UIPortal, &memoryBrandSource{}, nil)

	code, out, h := getBrandConfig(t, app, BrandConfigPath)
	require.Equal(t, http.StatusOK, code)
	assert.Equal(t, models.BrandConfig{Status: models.BrandingStatus{State: models.BrandingStateLoading}}, out,
		"no read has worked yet")
	assert.Contains(t, h.Get("Cache-Control"), "no-store")
	assert.Empty(t, h.Get("ETag"))

	app.brand.apply(brandCM("7"))
	b := app.brand.current().brand
	want := models.BrandConfig{
		Version: "7",
		Status:  models.BrandingStatus{State: models.BrandingStateLive},
		Page: &branding.PageBranding{
			AppName:   "Acme Model Portal",
			LogoLight: "/maas-portal/branding/logo-light.png?v=" + b.LogoLight.Hash,
			LogoDark:  "/maas-portal/branding/logo-dark.png?v=" + b.LogoDark.Hash,
			Favicon:   "/maas-portal/branding/favicon.ico?v=" + b.Favicon.Hash,
		},
	}
	for _, url := range []string{BrandConfigPath, BrandConfigPath + "?ui=dashboard&brand=other", PathPrefix + BrandConfigPath} {
		code, out, _ = getBrandConfig(t, app, url)
		require.Equal(t, http.StatusOK, code, url)
		assert.Equal(t, want, out, url)
	}
	code, _, _ = getBrandConfig(t, app, BrandConfigPath+"/x")
	assert.Equal(t, http.StatusNotFound, code)

	bad := brandCM("8")
	bad.Data["stray"] = "x"
	app.brand.apply(bad)
	_, out, _ = getBrandConfig(t, app, BrandConfigPath)
	assert.Equal(t, models.BrandingStateInvalid, out.Status.State)
	assert.NotEmpty(t, out.Status.Message)
	assert.Equal(t, "7", out.Version, "the brand served before stays")
	assert.Equal(t, want.Page, out.Page)

	app.brand.apply(emptyCM("9"))
	_, out, _ = getBrandConfig(t, app, BrandConfigPath)
	assert.Equal(t, models.BrandConfig{Version: "9", Status: models.BrandingStatus{State: models.BrandingStateNone}}, out)
}

func TestBrandConfigAPIOnTheDashboard(t *testing.T) {
	cm := brandCM("7")
	cm.Data[branding.KeyAboutText] = "About Acme"
	app := newBrandApp(t, branding.UIDashboard, storedSource(cm), cm)
	_, out, _ := getBrandConfig(t, app, BrandConfigPath)
	require.NotNil(t, out.Page)
	assert.Equal(t, "Acme AI Cloud", out.Page.AppName)
	assert.Equal(t, "About Acme", out.Page.AboutText)
	assert.Equal(t, "/branding/logo-light.png?v="+app.brand.current().brand.LogoLight.Hash, out.Page.LogoLight)
}

func TestBrandConfigAPIIsOffWithoutBrandingUI(t *testing.T) {
	code, _, _ := getBrandConfig(t, newTestApp(), BrandConfigPath)
	assert.Equal(t, http.StatusNotFound, code)
}

func TestBrandRoutesAuth(t *testing.T) {
	app := newBrandApp(t, branding.UIDashboard, storedSource(brandCM("7")), brandCM("7"), func(a *App) {
		a.config.AuthMethod = config.AuthMethodUser
	})
	assert.Equal(t, http.StatusUnauthorized, serveBrand(app, http.MethodGet, BrandConfigPath).Code, "the read API needs a token")
	assert.Equal(t, http.StatusOK, serveBrand(app, http.MethodGet, "/branding/favicon.ico").Code, "brand files do not")
}
