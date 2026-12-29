package api

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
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
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/models"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/repositories"
)

// memoryBrandSource keeps a single brand ConfigMap in RAM and tracks how often it is fetched.
type memoryBrandSource struct {
	mu       sync.Mutex
	cm       *corev1.ConfigMap
	err      error
	versions atomic.Int32
	gets     atomic.Int32
	// updates counts writes; updateErr refuses them.
	updates   atomic.Int32
	updateErr error
	// creates counts creates; createErr refuses them; created is the object a create stored.
	creates   atomic.Int32
	createErr error
	created   *corev1.ConfigMap
	// reviews counts the caller's access reviews; reviewDenied and reviewErr answer them.
	reviews      atomic.Int32
	reviewDenied bool
	reviewErr    error
}

func (s *memoryBrandSource) set(cm *corev1.ConfigMap) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cm = cm
}

func (s *memoryBrandSource) setErr(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.err = err
}

// Update stores cm as the API server would: only over the stored version (Conflict otherwise,
// NotFound when nothing is stored), with the next resourceVersion. updateErr refuses every write.
func (s *memoryBrandSource) Update(_ context.Context, cm *corev1.ConfigMap) (*corev1.ConfigMap, error) {
	s.updates.Add(1)
	s.mu.Lock()
	defer s.mu.Unlock()
	gr := schema.GroupResource{Resource: "configmaps"}
	switch {
	case s.updateErr != nil:
		return nil, s.updateErr
	case s.cm == nil:
		return nil, k8serrors.NewNotFound(gr, cm.Name)
	case cm.ResourceVersion != s.cm.ResourceVersion:
		return nil, k8serrors.NewConflict(gr, cm.Name, errors.New("the object has been modified"))
	}
	rv, err := strconv.Atoi(s.cm.ResourceVersion)
	if err != nil {
		return nil, err
	}
	saved := cm.DeepCopy()
	saved.ResourceVersion = strconv.Itoa(rv + 1)
	if saved.Annotations == nil {
		saved.Annotations = map[string]string{}
	}
	saved.Annotations[repositories.BrandChangedAtAnnotation] = "2026-12-16T15:30:00Z"
	s.cm = saved.DeepCopy()
	return saved, nil
}

func (s *memoryBrandSource) setUpdateErr(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.updateErr = err
}

// CreateEmpty stores the ConfigMap with only its name at resourceVersion 1, as the API server
// would: AlreadyExists when one is stored. createErr refuses every create.
func (s *memoryBrandSource) CreateEmpty(context.Context) (*corev1.ConfigMap, error) {
	s.creates.Add(1)
	s.mu.Lock()
	defer s.mu.Unlock()
	switch {
	case s.createErr != nil:
		return nil, s.createErr
	case s.cm != nil:
		return nil, k8serrors.NewAlreadyExists(schema.GroupResource{Resource: "configmaps"}, branding.ConfigMapName)
	}
	s.cm = emptyCM("1")
	s.created = s.cm.DeepCopy()
	return s.cm.DeepCopy(), nil
}

func (s *memoryBrandSource) setCreateErr(err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.createErr = err
}

// CallerMayUpdate answers the caller's access review: reviewErr when set, else allowed unless
// reviewDenied.
func (s *memoryBrandSource) CallerMayUpdate(context.Context) (bool, error) {
	s.reviews.Add(1)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.reviewErr != nil {
		return false, s.reviewErr
	}
	return !s.reviewDenied, nil
}

func (s *memoryBrandSource) setReview(denied bool, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reviewDenied, s.reviewErr = denied, err
}

func (s *memoryBrandSource) Version(context.Context) (string, error) {
	s.versions.Add(1)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return "", s.err
	}
	if s.cm == nil {
		return "", nil
	}
	return s.cm.ResourceVersion, nil
}

func (s *memoryBrandSource) Get(context.Context) (*corev1.ConfigMap, error) {
	s.gets.Add(1)
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.cm, s.err
}

// hangingBrandSource blocks until the request context is cancelled—similar to a kube API that
// takes the connection but sends no response body.
type hangingBrandSource struct {
	started chan struct{}
	calls   atomic.Int32
}

func (s *hangingBrandSource) Version(ctx context.Context) (string, error) {
	s.calls.Add(1)
	select {
	case s.started <- struct{}{}:
	default:
	}
	<-ctx.Done()
	return "", ctx.Err()
}

func (s *hangingBrandSource) Get(ctx context.Context) (*corev1.ConfigMap, error) {
	<-ctx.Done()
	return nil, ctx.Err()
}

func testPNG(extra byte) []byte { return []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', extra} }
func testICO(extra byte) []byte { return []byte{0, 0, 1, 0, extra} }

// brandCM builds an in-memory brand ConfigMap at resourceVersion rv carrying dashboard and portal labels plus three binary assets.
func brandCM(rv string) *corev1.ConfigMap {
	return &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{Name: branding.ConfigMapName, ResourceVersion: rv},
		Data:       map[string]string{branding.KeyProductName: "Acme AI Cloud", branding.KeyPortalName: "Acme Model Portal"},
		BinaryData: map[string][]byte{"logo-light.png": testPNG(1), "logo-dark.png": testPNG(2), "favicon.ico": testICO(3)},
	}
}

func nameOnlyCM(name, rv string) *corev1.ConfigMap {
	return &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{Name: branding.ConfigMapName, ResourceVersion: rv},
		Data:       map[string]string{branding.KeyProductName: name},
	}
}

func emptyCM(rv string) *corev1.ConfigMap {
	return &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: branding.ConfigMapName, ResourceVersion: rv}}
}

func quietLogger() *slog.Logger { return slog.New(slog.NewTextHandler(io.Discard, nil)) }

func within(t *testing.T, d time.Duration, what string, f func()) {
	t.Helper()
	done := make(chan struct{})
	go func() {
		defer close(done)
		f()
	}()
	select {
	case <-done:
	case <-time.After(d):
		t.Fatalf("%s did not return within %s", what, d)
	}
}

func TestBrandLoaderLifecycle(t *testing.T) {
	src := &memoryBrandSource{}
	l := newBrandLoader(branding.UIPortal, src, quietLogger())
	assert.Equal(t, models.BrandingStateLoading, l.current().status().State, "nothing read yet")

	l.read(context.Background(), false)
	assert.Equal(t, models.BrandingStateNone, l.current().status().State, "no ConfigMap: the default look")
	assert.Zero(t, src.gets.Load(), "no full read without a ConfigMap")

	src.set(brandCM("7"))
	l.read(context.Background(), false)
	s := l.current()
	assert.Equal(t, models.BrandingStateLive, s.status().State)
	assert.Equal(t, "7", s.version)
	assert.Equal(t, "Acme Model Portal", s.brand.Name, "the portal's fields")
	assert.Equal(t, int32(1), src.gets.Load())

	for range 3 {
		l.read(context.Background(), false)
	}
	assert.Equal(t, int32(1), src.gets.Load(), "an unchanged resourceVersion costs a metadata read only")
	assert.Same(t, s, l.current(), "and swaps nothing")

	src.set(emptyCM("8"))
	l.read(context.Background(), false)
	assert.Nil(t, l.current().brand, "an emptied ConfigMap serves the default look")
	assert.Equal(t, models.BrandingStateNone, l.current().status().State)

	src.set(brandCM("9"))
	l.read(context.Background(), false)
	src.set(nameOnlyCM("  ", "10"))
	l.read(context.Background(), false)
	assert.Nil(t, l.current().brand, "a brand with no value and no file serves the default look")
	assert.Equal(t, models.BrandingStateNone, l.current().status().State)

	src.set(brandCM("11"))
	l.read(context.Background(), false)
	src.set(nil)
	l.read(context.Background(), false)
	assert.Nil(t, l.current().brand, "a deleted ConfigMap serves the default look")
	assert.Equal(t, models.BrandingStateNone, l.current().status().State)
}

func TestBrandLoaderKeepsTheBrandServedBefore(t *testing.T) {
	src := &memoryBrandSource{}
	l := newBrandLoader(branding.UIDashboard, src, quietLogger())

	src.set(nameOnlyCM("<bad>", "3"))
	l.read(context.Background(), false)
	s := l.current()
	assert.Nil(t, s.brand, "no valid brand since start: the default look")
	assert.Equal(t, models.BrandingStatus{State: models.BrandingStateInvalid,
		Message: "productName: must not contain <, > or control characters"}, s.status())

	src.set(nameOnlyCM("Acme", "4"))
	l.read(context.Background(), false)
	good := l.current()
	require.NotNil(t, good.brand)

	src.set(nameOnlyCM("<bad>", "5"))
	l.read(context.Background(), false)
	s = l.current()
	assert.Same(t, good.brand, s.brand, "a refused brand keeps the one served before")
	assert.Equal(t, "4", s.version)
	assert.Equal(t, models.BrandingStateInvalid, s.status().State)
	gets := src.gets.Load()
	l.read(context.Background(), false)
	assert.Equal(t, gets, src.gets.Load(), "a refused version is not read again")

	src.setErr(errors.New("API down"))
	l.read(context.Background(), false)
	assert.Same(t, s.brand, l.current().brand, "a failed read keeps the current brand")
	assert.Equal(t, models.BrandingStateLoading, l.current().status().State, "a failed read shows Loading")
	src.setErr(nil)
	l.read(context.Background(), false)
	assert.Equal(t, models.BrandingStateInvalid, l.current().status().State, "a working read restores the state")
}

// State transitions emit a single log line: one for a rejected version, one for consecutive read
// failures, one when reads succeed again, and one when a pod boots with bad brand data and falls back to defaults.
func TestBrandLoaderLogsEachChangeOnce(t *testing.T) {
	var logs bytes.Buffer
	src := &memoryBrandSource{}
	l := newBrandLoader(branding.UIDashboard, src, slog.New(slog.NewTextHandler(&logs, nil)))
	count := func(msg string) int { return strings.Count(logs.String(), `msg="`+msg) }

	src.set(nameOnlyCM("<bad>", "3"))
	for range 3 {
		l.read(context.Background(), false)
	}
	assert.Equal(t, 1, count("stored brand refused; serving the default page"))
	assert.Zero(t, count("stored brand refused; keeping the brand served before"))

	src.set(nameOnlyCM("Acme", "4"))
	l.read(context.Background(), false)
	l.read(context.Background(), false)
	assert.Equal(t, 1, count("brand loaded"))

	src.set(nameOnlyCM("<bad>", "5"))
	l.read(context.Background(), false)
	l.read(context.Background(), false)
	assert.Equal(t, 1, count("stored brand refused; keeping the brand served before"))
	assert.Contains(t, logs.String(), "servedVersion=4")

	src.setErr(errors.New("API down"))
	for range 3 {
		l.read(context.Background(), false)
	}
	assert.Equal(t, 1, count("brand read failed; keeping the current brand"))
	src.setErr(nil)
	l.read(context.Background(), false)
	l.read(context.Background(), false)
	assert.Equal(t, 1, count("brand read works again"))

	src.setErr(context.Canceled)
	l.read(context.Background(), false)
	assert.Equal(t, 1, count("brand read failed; keeping the current brand"), "a cancelled read is not a failure")
	src.setErr(nil)

	src.set(nil)
	l.read(context.Background(), false)
	l.read(context.Background(), false)
	src.set(emptyCM("6"))
	l.read(context.Background(), false)
	assert.Equal(t, 1, count("no brand stored; serving the default page"), "missing then empty is one state")
}

// Hung reads abort after readTimeout while preserving the last good brand; stop() on the poller
// completes immediately even when a read is still blocked.
func TestBrandLoaderHangingRead(t *testing.T) {
	src := &hangingBrandSource{started: make(chan struct{}, 1)}
	l := newBrandLoader(branding.UIDashboard, src, quietLogger())
	l.readTimeout = 200 * time.Millisecond
	l.apply(nameOnlyCM("Acme", "7"))

	within(t, 2*time.Second, "a hanging read", func() { l.read(context.Background(), false) })
	assert.Equal(t, "Acme", l.current().brand.Name)
	<-src.started // the token of the read above, so the wait below is for the poller's own read

	l.interval = 5 * time.Millisecond
	l.readTimeout = time.Hour
	l.wg.Go(l.pollLoop)
	<-src.started
	require.Equal(t, int32(2), src.calls.Load(), "the poller's read hangs now")
	within(t, time.Second, "stopping the poller while its read hangs, far below its 1 h timeout", l.stop)
}

// A failed Get, then a poll that finds a new version and refuses it: the status is Invalid, not
// Loading, and the end of the failed reads is logged.
func TestBrandLoaderRefusedVersionAfterAFailedGet(t *testing.T) {
	var logs bytes.Buffer
	src := &failingGetSource{}
	l := newBrandLoader(branding.UIDashboard, src, slog.New(slog.NewTextHandler(&logs, nil)))
	src.set(brandCM("7"))
	l.read(context.Background(), false)

	src.set(brandCM("8"))
	src.failGet.Store(true)
	l.read(context.Background(), false)
	require.Equal(t, models.BrandingStateLoading, l.current().status().State, "the Get failed")

	refused := brandCM("9")
	refused.Data["stray"] = "x"
	src.set(refused)
	src.failGet.Store(false)
	l.read(context.Background(), false)
	s := l.current()
	assert.Equal(t, models.BrandingStateInvalid, s.status().State)
	assert.Equal(t, "7", s.version, "the brand served before stays")
	assert.Contains(t, logs.String(), "brand read works again")
}

// failingGetSource reports versions as memoryBrandSource does, but its Get fails while failGet is set.
type failingGetSource struct {
	memoryBrandSource
	failGet atomic.Bool
}

func (s *failingGetSource) Get(ctx context.Context) (*corev1.ConfigMap, error) {
	if s.failGet.Load() {
		return nil, errors.New("connection reset")
	}
	return s.memoryBrandSource.Get(ctx)
}

func TestBrandLoaderPollsUntilStopped(t *testing.T) {
	src := &memoryBrandSource{}
	l := newBrandLoader(branding.UIDashboard, src, quietLogger())
	l.interval = 5 * time.Millisecond
	l.start()
	src.set(nameOnlyCM("Acme", "7"))
	require.Eventually(t, func() bool {
		b := l.current().brand
		return b != nil && b.Name == "Acme"
	}, 2*time.Second, 5*time.Millisecond, "a change shows within a poll, without a restart")
	within(t, 2*time.Second, "stop", l.stop)
	calls := src.versions.Load()
	time.Sleep(30 * time.Millisecond)
	assert.Equal(t, calls, src.versions.Load(), "no reads after stop")
}

// Concurrent readers see atomic snapshots even as loads swap state; no view mixes partial brands. Use -race.
func TestBrandLoaderSnapshotsDuringSwaps(t *testing.T) {
	src := &memoryBrandSource{}
	l := newBrandLoader(branding.UIDashboard, src, quietLogger())
	l.apply(nameOnlyCM("Brand 100", "100"))

	ctx, cancel := context.WithCancel(context.Background())
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			for ctx.Err() == nil {
				s := l.current()
				if s.brand == nil || s.brand.Name != "Brand "+s.version {
					t.Errorf("a snapshot mixes two brands: %q at version %q", s.brand.Name, s.version)
					return
				}
			}
		})
	}
	for i := 101; i <= 300; i++ {
		src.set(nameOnlyCM("Brand "+strconv.Itoa(i), strconv.Itoa(i)))
		l.read(context.Background(), false)
	}
	cancel()
	wg.Wait()
	assert.Equal(t, "Brand 300", l.current().brand.Name)
}

func TestInitBrandOff(t *testing.T) {
	var logs bytes.Buffer
	app := newTestApp(func(a *App) { a.logger = slog.New(slog.NewTextHandler(&logs, nil)) })
	app.initBrand()
	assert.Nil(t, app.brand, "no loader")
	assert.Contains(t, logs.String(), "branding off: no --branding-ui, no loader, no reads")
	assert.NoError(t, app.Shutdown())
}

// envtest exercises live API behavior: version-only metadata fetch, full ConfigMap fetch, and
// picking up updates on the following poll cycle without restarting the loader.
func TestBrandReadPathOnARealAPIServer(t *testing.T) {
	ctx := context.Background()
	ns, err := testSAClientset.CoreV1().Namespaces().Create(ctx,
		&corev1.Namespace{ObjectMeta: metav1.ObjectMeta{GenerateName: "brands-"}}, metav1.CreateOptions{})
	require.NoError(t, err)
	t.Cleanup(func() {
		_ = testSAClientset.CoreV1().Namespaces().Delete(context.Background(), ns.Name, metav1.DeleteOptions{})
	})
	repos := repositories.NewRepositories(repositories.RepositoriesConfig{
		Platform: config.PlatformOpenShift, PlatformConfirmed: true, SAClientset: testSAClientset, Namespace: ns.Name,
	})

	version, err := repos.Brand.Version(ctx)
	require.NoError(t, err)
	assert.Empty(t, version, "no ConfigMap yet")

	cms := testSAClientset.CoreV1().ConfigMaps(ns.Name)
	cm, err := cms.Create(ctx, nameOnlyCM("Acme AI Cloud", ""), metav1.CreateOptions{})
	require.NoError(t, err)
	version, err = repos.Brand.Version(ctx)
	require.NoError(t, err)
	assert.Equal(t, cm.ResourceVersion, version, "the metadata-only read returns the resourceVersion")

	app := newTestApp(func(a *App) {
		a.config.BrandingUI = string(branding.UIDashboard)
		a.repositories = repos
	})
	app.initBrand()
	t.Cleanup(func() { _ = app.Shutdown() })
	s := app.brand.current()
	require.NotNil(t, s.brand, "the first read happens before initBrand returns")
	assert.Equal(t, "Acme AI Cloud", s.brand.Name)
	assert.Equal(t, cm.ResourceVersion, s.version)

	cm.Data[branding.KeyProductName] = "Acme Next"
	cm, err = cms.Update(ctx, cm, metav1.UpdateOptions{})
	require.NoError(t, err)
	app.brand.read(ctx, false)
	assert.Equal(t, "Acme Next", app.brand.current().brand.Name, "a change is served on the next poll")
	assert.Equal(t, cm.ResourceVersion, app.brand.current().version)

	require.NoError(t, cms.Delete(ctx, branding.ConfigMapName, metav1.DeleteOptions{}))
	app.brand.read(ctx, false)
	assert.Nil(t, app.brand.current().brand, "a deleted ConfigMap is the default look")
	assert.Equal(t, models.BrandingStateNone, app.brand.current().status().State)
}
