package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"

	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/config"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/constants"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/integrations/kubernetes/k8mocks"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/models"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/repositories"
)

var (
	settingsAdmin    = k8mocks.DefaultTestUsers[0]
	settingsNonAdmin = k8mocks.DefaultTestUsers[1]
)

// onOpenShiftWithTokens makes a test core-bff check tokens and run on OpenShift, where the settings
// API exists.
func onOpenShiftWithTokens(a *App) {
	a.config.AuthMethod = config.AuthMethodUser
	a.config.PlatformType = config.PlatformOpenShift
}

// newSettingsApp is the dashboard's core-bff on OpenShift, serving cm and reading src from then on.
func newSettingsApp(t *testing.T, src brandSource, cm *corev1.ConfigMap) *App {
	t.Helper()
	return newBrandApp(t, branding.UIDashboard, src, cm, onOpenShiftWithTokens)
}

// serveSettings sends a GET with token; an empty token sends none.
func serveSettings(app *App, url, token string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, url, nil)
	if token != "" {
		req.Header.Set(app.config.AuthTokenHeader, app.config.AuthTokenPrefix+token)
	}
	rr := httptest.NewRecorder()
	app.Routes().ServeHTTP(rr, req)
	return rr
}

func getBrandSettings(t *testing.T, app *App) models.BrandSettings {
	t.Helper()
	rr := serveSettings(app, BrandSettingsPath, settingsAdmin.Token)
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var out models.BrandSettings
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &out))
	return out
}

func settingsFile(key, contentType string, data []byte) models.BrandSettingsFile {
	sum := sha256.Sum256(data)
	return models.BrandSettingsFile{Key: key, ContentType: contentType, Size: len(data), SHA256: hex.EncodeToString(sum[:])}
}

func TestBrandSettingsAnswer(t *testing.T) {
	cm := brandCM("7")
	cm.Data[branding.KeyAboutText] = "About Acme"
	cm.Annotations = map[string]string{repositories.BrandChangedAtAnnotation: "2026-12-15T18:00:00Z", "other": "x"}
	app := newSettingsApp(t, storedSource(cm), cm)

	assert.Equal(t, models.BrandSettings{
		ProductName: "Acme AI Cloud",
		PortalName:  "Acme Model Portal",
		AboutText:   "About Acme",
		Files: map[string]models.BrandSettingsFile{
			"logoLight": settingsFile("logo-light.png", "image/png", testPNG(1)),
			"logoDark":  settingsFile("logo-dark.png", "image/png", testPNG(2)),
			"favicon":   settingsFile("favicon.ico", "image/x-icon", testICO(3)),
		},
		ResourceVersion: "7",
		ChangedAt:       "2026-12-15T18:00:00Z",
		Status:          models.BrandingStatus{State: models.BrandingStateLive},
	}, getBrandSettings(t, app))
}

func TestBrandSettingsWithoutTheConfigMap(t *testing.T) {
	app := newSettingsApp(t, &memoryBrandSource{}, nil)

	assert.Equal(t, models.BrandSettings{
		Files:  map[string]models.BrandSettingsFile{},
		Status: models.BrandingStatus{State: models.BrandingStateNone},
	}, getBrandSettings(t, app), "every field is there, and the version is empty")
}

func TestBrandSettingsShowARefusedBrandAsStored(t *testing.T) {
	cm := nameOnlyCM("  Acme  ", "7")
	cm.Data["logo-light.png"] = string(testPNG(1))
	app := newSettingsApp(t, storedSource(cm), nil)

	out := getBrandSettings(t, app)
	assert.Equal(t, "  Acme  ", out.ProductName, "the stored text, not a normalised one")
	assert.Equal(t, map[string]models.BrandSettingsFile{
		"logoLight": settingsFile("logo-light.png", "image/png", testPNG(1)),
	}, out.Files, "a file under data is shown, so an admin can see what to fix")
	assert.Equal(t, models.BrandingStatus{
		State: models.BrandingStateInvalid, Message: "logoLight: must be under binaryData, not data",
	}, out.Status)

	rr := serveSettings(app, BrandSettingsPath+"/files/logoLight", settingsAdmin.Token)
	require.Equal(t, http.StatusOK, rr.Code)
	assert.Equal(t, testPNG(1), rr.Body.Bytes())
}

func TestBrandSettingsReadTheStoredVersionFirst(t *testing.T) {
	src := storedSource(brandCM("7"))
	app := newSettingsApp(t, src, brandCM("7"))

	reads := src.versions.Load()
	assert.Equal(t, models.BrandingStateLive, getBrandSettings(t, app).Status.State)
	assert.Equal(t, reads, src.versions.Load(), "a core-bff that serves the stored version does not read again")

	src.set(nameOnlyCM("Other", "8"))
	out := getBrandSettings(t, app)
	assert.Equal(t, "8", out.ResourceVersion)
	assert.Equal(t, models.BrandingStatus{State: models.BrandingStateLive}, out.Status)
	assert.Equal(t, "8", app.brand.current().version, "the loader read the stored version before the answer")

	bad := nameOnlyCM("Other", "9")
	bad.Data["stray"] = "x"
	src.set(bad)
	out = getBrandSettings(t, app)
	assert.Equal(t, models.BrandingStateInvalid, out.Status.State, "the state is the one of the stored version")
	assert.Equal(t, "8", app.brand.current().version, "the brand served before stays")
}

func TestBrandSettingsAfterAFailedRead(t *testing.T) {
	src := storedSource(brandCM("7"))
	app := newSettingsApp(t, src, brandCM("7"))
	src.setErr(errors.New("api server down"))
	app.brand.read(t.Context(), false)
	require.Equal(t, models.BrandingStateLoading, app.brand.current().status().State)

	src.setErr(nil)
	assert.Equal(t, models.BrandingStateLive, getBrandSettings(t, app).Status.State,
		"a core-bff whose last read failed reads again before it answers")
}

func TestBrandSettingsReadFailsLoading(t *testing.T) {
	// The settings read works, the loader's read of the version fails: the state says so.
	src := &failingVersionSource{cm: brandCM("8")}
	app := newSettingsApp(t, src, brandCM("7"))
	out := getBrandSettings(t, app)
	assert.Equal(t, "8", out.ResourceVersion)
	assert.Equal(t, models.BrandingStateLoading, out.Status.State)
}

// failingVersionSource stores cm, but its metadata read fails.
type failingVersionSource struct{ cm *corev1.ConfigMap }

func (s *failingVersionSource) Version(context.Context) (string, error) {
	return "", errors.New("metadata read failed")
}
func (s *failingVersionSource) Get(context.Context) (*corev1.ConfigMap, error) { return s.cm, nil }

func TestBrandSettingsAfterStopReadNothing(t *testing.T) {
	src := storedSource(brandCM("7"))
	app := newSettingsApp(t, src, brandCM("7"))
	app.brand.stop()
	src.set(brandCM("8"))
	reads := src.versions.Load()

	out := getBrandSettings(t, app)
	assert.Equal(t, "8", out.ResourceVersion)
	assert.Equal(t, reads, src.versions.Load(), "a stopped loader reads nothing")
	assert.Equal(t, "7", app.brand.current().version)
}

func TestBrandSettingsStoreReadError(t *testing.T) {
	src := storedSource(brandCM("7"))
	app := newSettingsApp(t, src, brandCM("7"))
	src.setErr(errors.New("api server down"))
	for _, url := range []string{BrandSettingsPath, BrandSettingsPath + "/files/favicon"} {
		assert.Equal(t, http.StatusInternalServerError, serveSettings(app, url, settingsAdmin.Token).Code, url)
	}
}

func TestBrandSettingsFile(t *testing.T) {
	app := newSettingsApp(t, storedSource(brandCM("7")), brandCM("7"))
	for slot, want := range map[string]struct {
		contentType string
		data        []byte
	}{
		"logoLight": {"image/png", testPNG(1)},
		"logoDark":  {"image/png", testPNG(2)},
		"favicon":   {"image/x-icon", testICO(3)},
	} {
		rr := serveSettings(app, BrandSettingsPath+"/files/"+slot, settingsAdmin.Token)
		require.Equal(t, http.StatusOK, rr.Code, slot)
		h := rr.Header()
		assert.Equal(t, want.contentType, h.Get("Content-Type"), slot)
		assert.Equal(t, "nosniff", h.Get("X-Content-Type-Options"), slot)
		assert.Equal(t, "default-src 'none'; style-src 'unsafe-inline'; sandbox", h.Get("Content-Security-Policy"), slot)
		assert.Equal(t, "same-origin", h.Get("Cross-Origin-Resource-Policy"), slot)
		assert.Equal(t, constants.CacheControlNoStore, h.Get("Cache-Control"), slot)
		assert.Equal(t, strconv.Itoa(len(want.data)), h.Get("Content-Length"), slot)
		assert.Empty(t, h.Get("ETag"), slot)
		assert.Equal(t, want.data, rr.Body.Bytes(), slot)
	}

	for _, slot := range []string{"portalLogoLight", "portalFavicon", "unknown", "logo-light", "logo-light.png", "LOGOLIGHT"} {
		rr := serveSettings(app, BrandSettingsPath+"/files/"+slot, settingsAdmin.Token)
		assert.Equal(t, http.StatusNotFound, rr.Code, slot)
	}
	assert.Equal(t, http.StatusNotFound, serveSettings(app, BrandSettingsPath+"/files/", settingsAdmin.Token).Code)

	missing := newSettingsApp(t, &memoryBrandSource{}, nil)
	assert.Equal(t, http.StatusNotFound, serveSettings(missing, BrandSettingsPath+"/files/logoLight", settingsAdmin.Token).Code,
		"a missing ConfigMap")
}

func TestBrandSettingsAccess(t *testing.T) {
	urls := []string{BrandSettingsPath, BrandSettingsPath + "/files/favicon"}
	app := newSettingsApp(t, storedSource(brandCM("7")), brandCM("7"))
	for _, url := range urls {
		assert.Equal(t, http.StatusOK, serveSettings(app, url, settingsAdmin.Token).Code, url)
		assert.Equal(t, http.StatusUnauthorized, serveSettings(app, url, "").Code, url)
		assert.Equal(t, http.StatusForbidden, serveSettings(app, url, settingsNonAdmin.Token).Code, url)
	}

	portal := newBrandApp(t, branding.UIPortal, storedSource(brandCM("7")), brandCM("7"), onOpenShiftWithTokens)
	xks := newBrandApp(t, branding.UIDashboard, storedSource(brandCM("7")), brandCM("7"), onOpenShiftWithTokens,
		func(a *App) { a.config.PlatformType = config.PlatformXKS })
	off := newTestApp(onOpenShiftWithTokens)
	for name, other := range map[string]*App{"portal": portal, "xKS": xks, "branding off": off} {
		for _, url := range urls {
			assert.Equal(t, http.StatusNotFound, serveSettings(other, url, settingsAdmin.Token).Code, name+" "+url)
		}
	}
}
