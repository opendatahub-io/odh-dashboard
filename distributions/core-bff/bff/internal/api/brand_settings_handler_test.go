package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime/schema"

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

// movingBrandSource is a memoryBrandSource whose stored ConfigMap becomes next right after the
// first full read returns, as when an admin saves between the settings handler's own read and
// the loader's read that follows it.
type movingBrandSource struct {
	*memoryBrandSource
	next *corev1.ConfigMap
	once sync.Once
}

func (s *movingBrandSource) Get(ctx context.Context) (*corev1.ConfigMap, error) {
	cm, err := s.memoryBrandSource.Get(ctx)
	s.once.Do(func() { s.set(s.next) })
	return cm, err
}

// The stored version moves between the handler's read (version 8) and the loader's (version 9):
// the answer is whole from 8 and says Loading, because this core-bff does not serve 8. The next
// request reads 9, which the loader already serves, so it reads nothing more and answers Live.
func TestBrandSettingsVersionMovesBetweenTheReads(t *testing.T) {
	next := brandCM("9")
	next.Data[branding.KeyProductName] = "Other AI Cloud"
	src := &movingBrandSource{memoryBrandSource: storedSource(brandCM("8")), next: next}
	app := newSettingsApp(t, src, brandCM("7"))

	out := getBrandSettings(t, app)
	assert.Equal(t, "8", out.ResourceVersion)
	assert.Equal(t, "Acme AI Cloud", out.ProductName)
	assert.Equal(t, models.BrandingStatus{State: models.BrandingStateLoading}, out.Status)
	assert.Equal(t, "9", app.brand.current().seen, "the loader read the version stored after the handler's read")
	assert.Equal(t, "9", app.brand.current().version)

	versions, gets := src.versions.Load(), src.gets.Load()
	out = getBrandSettings(t, app)
	assert.Equal(t, "9", out.ResourceVersion)
	assert.Equal(t, "Other AI Cloud", out.ProductName)
	assert.Equal(t, models.BrandingStatus{State: models.BrandingStateLive}, out.Status)
	assert.Equal(t, app.brand.current().status(), out.Status, "the state the loader has for 9")
	assert.Equal(t, versions, src.versions.Load(), "no loader read for a version it already read")
	assert.Equal(t, gets+1, src.gets.Load(), "only the handler's own read")
}

// The mirror case: the loader already read version 8, and refused it. The handler reads 8, the
// loader reads nothing (the early return in readUnlessCurrent), and the answer has the loader's
// state for 8, Invalid with its reason.
func TestBrandSettingsLoaderAlreadyAtTheVersion(t *testing.T) {
	refused := nameOnlyCM("Acme", "8")
	refused.Data["stray"] = "x"
	src := storedSource(refused)
	app := newSettingsApp(t, src, refused)
	want := app.brand.current().status()
	require.Equal(t, models.BrandingStateInvalid, want.State)

	versions, gets := src.versions.Load(), src.gets.Load()
	out := getBrandSettings(t, app)
	assert.Equal(t, "8", out.ResourceVersion)
	assert.Equal(t, want, out.Status)
	assert.Equal(t, versions, src.versions.Load(), "no loader read")
	assert.Equal(t, gets+1, src.gets.Load(), "only the handler's own read")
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
	assert.Equal(t, models.BrandingStatus{State: models.BrandingStateLoading}, out.Status,
		"this core-bff serves 7, so it is not Live for the stored 8")
}

// hangingVersionSource stores cm, but its metadata read hangs until its context ends, as with an API
// server that takes the connection and never answers. started gets a value when a metadata read
// begins, got when a full read returns.
type hangingVersionSource struct {
	cm       *corev1.ConfigMap
	started  chan struct{}
	got      chan struct{}
	versions atomic.Int32
}

func newHangingVersionSource(cm *corev1.ConfigMap) *hangingVersionSource {
	return &hangingVersionSource{cm: cm, started: make(chan struct{}, 1), got: make(chan struct{}, 1)}
}

func (s *hangingVersionSource) Version(ctx context.Context) (string, error) {
	s.versions.Add(1)
	select {
	case s.started <- struct{}{}:
	default:
	}
	<-ctx.Done()
	return "", ctx.Err()
}

func (s *hangingVersionSource) Get(context.Context) (*corev1.ConfigMap, error) {
	select {
	case s.got <- struct{}{}:
	default:
	}
	return s.cm, nil
}

func decodeSettings(t *testing.T, rr *httptest.ResponseRecorder) models.BrandSettings {
	t.Helper()
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var out models.BrandSettings
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &out))
	return out
}

// A read that runs into the loader's own deadline is not a failed read, but this core-bff still
// does not serve the stored version, so the answer says Loading, not Live.
func TestBrandSettingsReadPastItsDeadlineIsLoading(t *testing.T) {
	src := newHangingVersionSource(brandCM("8"))
	app := newSettingsApp(t, src, brandCM("7"))
	app.brand.readTimeout = 20 * time.Millisecond

	var rr *httptest.ResponseRecorder
	within(t, time.Second, "a settings request whose read hangs", func() {
		rr = serveSettings(app, BrandSettingsPath, settingsAdmin.Token)
	})
	out := decodeSettings(t, rr)
	assert.Equal(t, "8", out.ResourceVersion)
	assert.Equal(t, models.BrandingStatus{State: models.BrandingStateLoading}, out.Status)
	assert.Equal(t, models.BrandingStateLive, app.brand.current().status().State,
		"the deadline is not a failed read: the brand served before is still Live")
}

// stop ends a settings request's read that hangs and waits for it; the request then answers.
func TestBrandSettingsStopDuringAHangingRead(t *testing.T) {
	src := newHangingVersionSource(brandCM("8"))
	app := newSettingsApp(t, src, brandCM("7"))

	answered := make(chan *httptest.ResponseRecorder, 1)
	go func() { answered <- serveSettings(app, BrandSettingsPath, settingsAdmin.Token) }()
	<-src.started
	within(t, time.Second, "stop during a hanging settings read", app.brand.stop)

	var rr *httptest.ResponseRecorder
	within(t, time.Second, "the settings request", func() { rr = <-answered })
	out := decodeSettings(t, rr)
	assert.Equal(t, models.BrandingStateLoading, out.Status.State)
	assert.Equal(t, int32(1), src.versions.Load())
}

// A settings request that goes away while another read holds the loader leaves at once, without
// a read of its own; the other read goes on.
func TestBrandSettingsRequestLeavesWhileAReadRuns(t *testing.T) {
	src := newHangingVersionSource(brandCM("8"))
	app := newSettingsApp(t, src, brandCM("7"))
	polled := make(chan struct{})
	go func() {
		defer close(polled)
		app.brand.read(app.brand.ctx, false)
	}()
	<-src.started

	ctx, cancel := context.WithCancel(context.Background())
	req := httptest.NewRequestWithContext(ctx, http.MethodGet, BrandSettingsPath, nil)
	req.Header.Set(app.config.AuthTokenHeader, app.config.AuthTokenPrefix+settingsAdmin.Token)
	rr := httptest.NewRecorder()
	left := make(chan struct{})
	go func() {
		defer close(left)
		app.Routes().ServeHTTP(rr, req)
	}()
	<-src.got
	cancel()
	within(t, 500*time.Millisecond, "a settings request that left", func() { <-left })
	assert.Equal(t, models.BrandingStateLoading, decodeSettings(t, rr).Status.State)
	assert.Equal(t, int32(1), src.versions.Load(), "the request did not read")

	select {
	case <-polled:
		t.Fatal("the other read ended with the request")
	default:
	}
	within(t, time.Second, "stop", app.brand.stop)
	within(t, time.Second, "the other read", func() { <-polled })
}

// Settings requests that queue behind a read that hangs share one budget, the read timeout, for
// waiting for that read and for their own: all of them answer Loading within it, not one read
// timeout after another.
func TestBrandSettingsRequestsQueuedBehindAHangingRead(t *testing.T) {
	src := newHangingVersionSource(brandCM("8"))
	app := newSettingsApp(t, src, brandCM("7"))
	app.brand.readTimeout = 150 * time.Millisecond
	polled := make(chan struct{})
	go func() {
		defer close(polled)
		app.brand.read(app.brand.ctx, false)
	}()
	<-src.started

	answers := make([]*httptest.ResponseRecorder, 7)
	within(t, 2*app.brand.readTimeout, "seven settings requests behind a hanging read", func() {
		var wg sync.WaitGroup
		for i := range answers {
			wg.Go(func() { answers[i] = serveSettings(app, BrandSettingsPath, settingsAdmin.Token) })
		}
		wg.Wait()
	})
	for i, rr := range answers {
		out := decodeSettings(t, rr)
		assert.Equal(t, "8", out.ResourceVersion, i)
		assert.Equal(t, models.BrandingStatus{State: models.BrandingStateLoading}, out.Status, i)
	}
	within(t, time.Second, "the hanging read", func() { <-polled })
}

// Settings requests while the poll loop runs and the stored brand changes: every answer is whole,
// and once the changes stop, an answer reports the last stored version as Live.
func TestBrandSettingsWhileThePollRuns(t *testing.T) {
	src := storedSource(brandCM("7"))
	app := newSettingsApp(t, src, nil)
	app.brand.interval = time.Millisecond
	app.brand.start()

	var wg sync.WaitGroup
	wg.Go(func() {
		for i := range 50 {
			src.set(brandCM(strconv.Itoa(8 + i)))
			time.Sleep(time.Millisecond)
		}
	})
	for range 8 {
		wg.Go(func() {
			for range 10 {
				rr := serveSettings(app, BrandSettingsPath, settingsAdmin.Token)
				if !assert.Equal(t, http.StatusOK, rr.Code) {
					return
				}
				var out models.BrandSettings
				assert.NoError(t, json.Unmarshal(rr.Body.Bytes(), &out))
				assert.Contains(t, []string{models.BrandingStateLive, models.BrandingStateLoading}, out.Status.State)
				assert.Len(t, out.Files, 3, "an answer is from one stored version")
			}
		})
	}
	within(t, 30*time.Second, "settings requests during polls", wg.Wait)
	last := 8 + 49

	out := getBrandSettings(t, app)
	assert.Equal(t, strconv.Itoa(last), out.ResourceVersion)
	assert.Equal(t, models.BrandingStatus{State: models.BrandingStateLive}, out.Status)
	within(t, time.Second, "stop with the poll loop running", app.brand.stop)
}

func TestBrandSettingsStoreReadError(t *testing.T) {
	src := storedSource(brandCM("7"))
	app := newSettingsApp(t, src, brandCM("7"))
	src.setErr(errors.New("api server down"))
	for _, url := range []string{BrandSettingsPath, BrandSettingsPath + "/files/favicon"} {
		assert.Equal(t, http.StatusInternalServerError, serveSettings(app, url, settingsAdmin.Token).Code, url)
	}
}

// A failed read of the brand ConfigMap answers the status the failure names on both routes: a
// Kubernetes status keeps its code (and Retry-After when it carries retry seconds), a local
// network failure is classified as for every other core-bff route. Forbidden and Unauthorized are
// the exception: they are about core-bff's own service account, so they answer 500.
func TestBrandSettingsStoreReadFailures(t *testing.T) {
	for _, tc := range []struct {
		name       string
		err        error
		status     int
		code       string
		retryAfter string
	}{
		{"forbidden", k8serrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, branding.ConfigMapName, errors.New("denied")), 500, "INTERNAL_SERVER_ERROR", ""},
		{"unauthorized", k8serrors.NewUnauthorized("token expired"), 500, "INTERNAL_SERVER_ERROR", ""},
		{"too many requests with retry seconds", k8serrors.NewTooManyRequests("slow down", 3), 429, "TOO_MANY_REQUESTS", "3"},
		{"too many requests without retry seconds", k8serrors.NewTooManyRequests("slow down", 0), 429, "TOO_MANY_REQUESTS", ""},
		{"unavailable", k8serrors.NewServiceUnavailable("offline"), 503, "SERVICE_UNAVAILABLE", ""},
		{"internal", k8serrors.NewInternalError(errors.New("etcd timeout")), 500, "INTERNAL_SERVER_ERROR", ""},
		{"network error, not a timeout", fmt.Errorf("get: %w", &url.Error{Op: "Get", URL: "https://k8s.example", Err: &net.OpError{Op: "read", Net: "tcp", Err: syscall.ECONNRESET}}), 502, "BAD_GATEWAY", ""},
		{"connection refused", fmt.Errorf("get: %w", &url.Error{Op: "Get", URL: "https://k8s.example", Err: &net.OpError{Op: "dial", Net: "tcp", Err: syscall.ECONNREFUSED}}), 503, "SERVICE_UNAVAILABLE", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			src := storedSource(brandCM("7"))
			app := newSettingsApp(t, src, brandCM("7"))
			src.setErr(tc.err)
			for _, route := range []string{BrandSettingsPath, BrandSettingsPath + "/files/favicon"} {
				rr := serveSettings(app, route, settingsAdmin.Token)
				assert.Equal(t, tc.status, rr.Code, route)
				assert.Contains(t, rr.Body.String(), `"code":"`+tc.code+`"`, route)
				assert.Equal(t, tc.retryAfter, rr.Header().Get("Retry-After"), route)
			}
		})
	}
}

// When core-bff's service account may not read the ConfigMap, the log says so with the cause, and a
// caller who is not an admin is still refused by the admin check, which uses the caller's token and
// runs before the read.
func TestBrandSettingsServiceAccountRefused(t *testing.T) {
	var logs bytes.Buffer
	src := storedSource(brandCM("7"))
	app := newBrandApp(t, branding.UIDashboard, src, brandCM("7"), onOpenShiftWithTokens,
		func(a *App) { a.logger = slog.New(slog.NewTextHandler(&logs, nil)) })
	src.setErr(k8serrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, branding.ConfigMapName, errors.New("denied")))
	for _, route := range []string{BrandSettingsPath, BrandSettingsPath + "/files/favicon"} {
		logs.Reset()
		rr := serveSettings(app, route, settingsAdmin.Token)
		assert.Equal(t, http.StatusInternalServerError, rr.Code, route)
		assert.Contains(t, logs.String(), "level=ERROR", route)
		assert.Contains(t, logs.String(), "cause=Forbidden", route)
		assert.Contains(t, logs.String(), "service account may not read the brand ConfigMap", route)

		rr = serveSettings(app, route, settingsNonAdmin.Token)
		assert.Equal(t, http.StatusForbidden, rr.Code, route)
		assert.Contains(t, rr.Body.String(), `"code":"FORBIDDEN"`, route)
	}
}

// deadlineSource records the deadline of every call, in order.
type deadlineSource struct {
	*memoryBrandSource
	mu        sync.Mutex
	deadlines []time.Time
}

func (s *deadlineSource) record(ctx context.Context) {
	d, _ := ctx.Deadline()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.deadlines = append(s.deadlines, d)
}

func (s *deadlineSource) Version(ctx context.Context) (string, error) {
	s.record(ctx)
	return s.memoryBrandSource.Version(ctx)
}

func (s *deadlineSource) Get(ctx context.Context) (*corev1.ConfigMap, error) {
	s.record(ctx)
	return s.memoryBrandSource.Get(ctx)
}

// A settings GET has one deadline for its own read of the ConfigMap and for the loader's read that
// follows, not one read timeout each: every call to the API server carries the same deadline.
func TestBrandSettingsOneDeadlinePerRequest(t *testing.T) {
	src := &deadlineSource{memoryBrandSource: storedSource(brandCM("8"))}
	app := newSettingsApp(t, src, brandCM("7"))
	src.mu.Lock()
	src.deadlines = nil
	src.mu.Unlock()

	out := getBrandSettings(t, app)
	require.Equal(t, models.BrandingStatus{State: models.BrandingStateLive}, out.Status)
	src.mu.Lock()
	defer src.mu.Unlock()
	require.Len(t, src.deadlines, 3, "the handler's read, then the loader's version and full reads")
	require.False(t, src.deadlines[0].IsZero(), "the handler's read has a deadline")
	for i, d := range src.deadlines[1:] {
		assert.True(t, d.Equal(src.deadlines[0]), "call %d has the request's deadline", i+1)
	}
}

// The handlers' own read of the ConfigMap has the loader's read deadline, so an API server that
// never answers cannot hold a settings request.
func TestBrandSettingsStoreReadHasADeadline(t *testing.T) {
	app := newSettingsApp(t, &hangingBrandSource{started: make(chan struct{}, 1)}, brandCM("7"))
	app.brand.readTimeout = 20 * time.Millisecond
	for _, url := range []string{BrandSettingsPath, BrandSettingsPath + "/files/favicon"} {
		var rr *httptest.ResponseRecorder
		within(t, time.Second, url, func() { rr = serveSettings(app, url, settingsAdmin.Token) })
		assert.Equal(t, http.StatusGatewayTimeout, rr.Code, url)
	}
}

// Each 404 of the settings files route is logged at debug level with its reason.
func TestBrandSettingsFileDebugLogs(t *testing.T) {
	var logs bytes.Buffer
	stored := brandCM("7")
	stored.Data[branding.KeyAboutText] = "About Acme"
	src := storedSource(stored)
	app := newBrandApp(t, branding.UIDashboard, src, stored, onOpenShiftWithTokens, debugLogs(&logs))
	for _, tc := range []struct{ slot, attrs string }{
		{"nope", `reason="not a slot"`},
		{"portalFavicon", `reason="the slot is empty" slot=portalFavicon version=7`},
	} {
		logs.Reset()
		rr := serveSettings(app, BrandSettingsPath+"/files/"+tc.slot, settingsAdmin.Token)
		assert.Equal(t, http.StatusNotFound, rr.Code, tc.slot)
		assertLogged(t, logs.String(), "brand settings file not found", tc.attrs, tc.slot)
		assertNoBrandContent(t, logs.String())
	}

	src.set(nil)
	logs.Reset()
	rr := serveSettings(app, BrandSettingsPath+"/files/favicon", settingsAdmin.Token)
	assert.Equal(t, http.StatusNotFound, rr.Code)
	assertLogged(t, logs.String(), "brand settings file not found", `reason="the brand ConfigMap is missing" slot=favicon`, "missing")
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

// A slot with more than one stored file is a brand the rules refuse ("there are two files"). The
// settings API then shows and sends the file the rules name first: the slot's extensions in order
// (.png before .ico, wherever each is stored), and for one key binaryData before data.
func TestBrandSettingsCompetingFilesForOneSlot(t *testing.T) {
	for name, tc := range map[string]struct {
		slot        string
		binaryData  map[string][]byte
		data        map[string]string
		key         string
		contentType string
		want        []byte
	}{
		"png and ico, both in binaryData": {
			slot:       "favicon",
			binaryData: map[string][]byte{"favicon.png": testPNG(4), "favicon.ico": testICO(5)},
			key:        "favicon.png", contentType: "image/png", want: testPNG(4),
		},
		"png in data, ico in binaryData": {
			slot:       "favicon",
			binaryData: map[string][]byte{"favicon.ico": testICO(5)},
			data:       map[string]string{"favicon.png": string(testPNG(6))},
			key:        "favicon.png", contentType: "image/png", want: testPNG(6),
		},
		"one png key in binaryData and in data": {
			slot:       "logoLight",
			binaryData: map[string][]byte{"logo-light.png": testPNG(7)},
			data:       map[string]string{"logo-light.png": string(testPNG(8))},
			key:        "logo-light.png", contentType: "image/png", want: testPNG(7),
		},
		"one ico key in binaryData and in data": {
			slot:       "portalFavicon",
			binaryData: map[string][]byte{"portal-favicon.ico": testICO(9)},
			data:       map[string]string{"portal-favicon.ico": string(testICO(10))},
			key:        "portal-favicon.ico", contentType: "image/x-icon", want: testICO(9),
		},
	} {
		t.Run(name, func(t *testing.T) {
			cm := &corev1.ConfigMap{
				ObjectMeta: metav1.ObjectMeta{Name: branding.ConfigMapName, ResourceVersion: "7"},
				Data:       tc.data,
				BinaryData: tc.binaryData,
			}
			_, err := branding.ParseStored(cm.Data, cm.BinaryData)
			require.ErrorContains(t, err, "there are two files, "+strconv.Quote(tc.key),
				"the brand rules name the same file first")

			app := newSettingsApp(t, storedSource(cm), nil)
			out := getBrandSettings(t, app)
			assert.Equal(t, map[string]models.BrandSettingsFile{tc.slot: settingsFile(tc.key, tc.contentType, tc.want)}, out.Files)
			assert.Equal(t, models.BrandingStateInvalid, out.Status.State)

			rr := serveSettings(app, BrandSettingsPath+"/files/"+tc.slot, settingsAdmin.Token)
			require.Equal(t, http.StatusOK, rr.Code)
			assert.Equal(t, tc.contentType, rr.Header().Get("Content-Type"))
			assert.Equal(t, tc.want, rr.Body.Bytes())
		})
	}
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
