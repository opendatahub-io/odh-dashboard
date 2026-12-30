package api

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/models"
	corev1 "k8s.io/api/core/v1"
)

const (
	// brandPollInterval sets how frequently each core-bff polls the brand ConfigMap resourceVersion.
	brandPollInterval = 5 * time.Second
	// brandReadTimeout limits duration of a single read so a wedged API server cannot stall the poller or shutdown.
	brandReadTimeout = 10 * time.Second
	// catchUpTimeout caps the catch-up read (see catchUp), and so how long a brand file request waits for it.
	catchUpTimeout = time.Second
	// catchUpGap is the least time from the end of one catch-up read to the start of the next, so
	// requests that name unknown versions cannot turn into a stream of reads against the API server.
	catchUpGap = time.Second
)

// brandSource obtains the brand ConfigMap; repositories.BrandRepository provides an implementation.
type brandSource interface {
	// Version yields the ConfigMap resourceVersion, or "" if the object is missing.
	Version(ctx context.Context) (string, error)
	// Get fetches the ConfigMap, or nil when the object is absent.
	Get(ctx context.Context) (*corev1.ConfigMap, error)
}

// brandSnapshot holds one point-in-time view of the loader. Values are fixed after publish, so any
// request that captures a snapshot sees the same brand for its entire lifetime.
type brandSnapshot struct {
	// loaded turns true after the first successful read.
	loaded bool
	// failing remains true from a failed read until a subsequent read succeeds.
	failing bool
	// seen holds the resourceVersion from the most recent ConfigMap read; "" if the map was absent.
	seen string
	// refused explains why the ConfigMap at seen was rejected; "" when parsing succeeded.
	refused string
	// version is the resourceVersion of the ConfigMap that sourced the active brand.
	version string
	// brand is the material this UI exposes; nil means default appearance.
	brand *branding.Brand
}

// status derives this core-bff instance's branding state from the snapshot.
func (s *brandSnapshot) status() models.BrandingStatus {
	switch {
	case !s.loaded || s.failing:
		return models.BrandingStatus{State: models.BrandingStateLoading}
	case s.refused != "":
		return models.BrandingStatus{State: models.BrandingStateInvalid, Message: s.refused}
	case s.brand == nil:
		return models.BrandingStatus{State: models.BrandingStateNone}
	default:
		return models.BrandingStatus{State: models.BrandingStateLive}
	}
}

// statusFor is the state for a caller that has read version from the store (the settings API):
// Loading while this core-bff's last read saw another version, so it never says Live for a version
// it does not serve, such as after a read that ran into its deadline or after stop.
func (s *brandSnapshot) statusFor(version string) models.BrandingStatus {
	if s.seen != version {
		return models.BrandingStatus{State: models.BrandingStateLoading}
	}
	return s.status()
}

// brandLoader maintains up-to-date branding for one UI: each tick it queries resourceVersion and
// loads the full ConfigMap only when that value changes. Read I/O occurs without the lock; the lock
// serializes snapshot updates alone.
type brandLoader struct {
	ui          branding.UI
	source      brandSource
	logger      *slog.Logger
	interval    time.Duration
	readTimeout time.Duration

	// mu guards snap, catchUpDone and catchUpEnd, and orders stop against a catch-up read starting.
	mu   sync.Mutex
	snap *brandSnapshot
	// catchUpDone is closed when the catch-up read in flight ends and is nil while none runs;
	// catchUpEnd is when the last one ended.
	catchUpDone chan struct{}
	catchUpEnd  time.Time

	// reading lets one read run at a time, so a poll and a catch-up read never overlap and an
	// older read cannot publish its result after a newer one.
	reading chan struct{}

	// ctx bounds loader lifetime; stop invokes cancel, which also aborts an ongoing read.
	ctx    context.Context
	cancel context.CancelFunc
	wg     sync.WaitGroup
}

func newBrandLoader(ui branding.UI, source brandSource, logger *slog.Logger) *brandLoader {
	ctx, cancel := context.WithCancel(context.Background())
	return &brandLoader{
		ui: ui, source: source, logger: logger,
		interval: brandPollInterval, readTimeout: brandReadTimeout,
		snap: &brandSnapshot{}, reading: make(chan struct{}, 1), ctx: ctx, cancel: cancel,
	}
}

// current exposes the snapshot used for serving; the return value is always non-nil.
func (l *brandLoader) current() *brandSnapshot {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.snap
}

// start performs an initial brand read so the first request can be served, then polls until stop.
func (l *brandLoader) start() {
	l.read(l.ctx, false)
	l.wg.Go(l.pollLoop)
}

// stop cancels polling and blocks until the poller goroutine and any catch-up read have finished.
func (l *brandLoader) stop() {
	l.mu.Lock()
	l.cancel()
	l.mu.Unlock()
	l.wg.Wait()
}

func (l *brandLoader) pollLoop() {
	ticker := time.NewTicker(l.interval)
	defer ticker.Stop()
	for {
		select {
		case <-l.ctx.Done():
			return
		case <-ticker.C:
			l.read(l.ctx, false)
		}
	}
}

// read compares resourceVersion against the last observed value and fetches the full ConfigMap only
// on mismatch. A failed read leaves the currently served brand unchanged. catchUp marks the bounded
// catch-up read, whose own deadline is not a failure.
func (l *brandLoader) read(ctx context.Context, catchUp bool) {
	// A done context reads nothing. The select below alone would pick at random when both cases are ready.
	if ctx.Err() != nil {
		return
	}
	select {
	case l.reading <- struct{}{}:
	case <-ctx.Done():
		return
	}
	defer func() { <-l.reading }()
	ctx, cancel := context.WithTimeout(ctx, l.readTimeout)
	defer cancel()
	version, err := l.source.Version(ctx)
	if err != nil {
		l.readFailed(ctx, err, catchUp)
		return
	}
	if cur := l.current(); cur.loaded && cur.seen == version {
		l.readWorked()
		return
	}
	var cm *corev1.ConfigMap
	if version != "" {
		if cm, err = l.source.Get(ctx); err != nil {
			l.readFailed(ctx, err, catchUp)
			return
		}
	}
	l.apply(cm)
}

// catchUp reads the brand once for a request that names a brand file version (?v=) this core-bff
// does not serve. Replicas poll on their own, so a page from a replica that already serves a new
// brand can ask another, which has not polled yet, for the new files; reading now lets that replica
// send the new bytes instead of the old ones.
//
// One catch-up read runs at a time. A request that comes while it runs does not start another: it
// waits until that read ends or its own request ends, whichever is first. The read belongs to no
// request (it runs in the loader's context, which stop cancels), so a caller that leaves does not
// cut it short for the others; catchUpTimeout bounds it, so no request waits longer than that. A
// new read starts no sooner than catchUpGap after the last one ended; a request inside the gap
// answers with what is served now.
func (l *brandLoader) catchUp(ctx context.Context) {
	l.mu.Lock()
	done := l.catchUpDone
	if done == nil {
		if l.ctx.Err() != nil || (!l.catchUpEnd.IsZero() && time.Since(l.catchUpEnd) < catchUpGap) {
			l.mu.Unlock()
			return
		}
		done = make(chan struct{})
		l.catchUpDone = done
		l.wg.Go(func() { l.catchUpRead(done) })
	}
	l.mu.Unlock()
	select {
	case <-done:
	case <-ctx.Done():
	}
}

// readUnlessCurrent reads the brand now unless this core-bff's last read already saw version and
// worked, so a caller that has just read the stored ConfigMap (the settings API) reports this
// core-bff's state for that version. The read runs in the caller's goroutine and ends with the
// caller's request, with stop, or readTimeout after the call, whichever comes first. That one
// budget covers waiting for a read already running as well as the read, as catchUpTimeout does in
// catchUpRead, so callers that queue behind a read that hangs do not each wait a readTimeout in turn.
// As with a catch-up read, running into that deadline is not a read failure; an error from the API
// server is.
func (l *brandLoader) readUnlessCurrent(ctx context.Context, version string) {
	if cur := l.current(); cur.loaded && !cur.failing && cur.seen == version {
		return
	}
	// Same order as catchUp: stop cancels under mu before it waits, so a read counted here after
	// the check is one stop waits for.
	l.mu.Lock()
	if l.ctx.Err() != nil {
		l.mu.Unlock()
		return
	}
	l.wg.Add(1)
	l.mu.Unlock()
	defer l.wg.Done()
	ctx, cancel := context.WithTimeout(ctx, l.readTimeout)
	defer cancel()
	defer context.AfterFunc(l.ctx, cancel)()
	l.read(ctx, true)
}

// catchUpRead runs the catch-up read, then records its end and releases the requests waiting for it.
func (l *brandLoader) catchUpRead(done chan struct{}) {
	ctx, cancel := context.WithTimeout(l.ctx, catchUpTimeout)
	defer cancel()
	l.read(ctx, true)
	l.mu.Lock()
	l.catchUpDone = nil
	l.catchUpEnd = time.Now()
	l.mu.Unlock()
	close(done)
}

// readFailed logs the first error in a consecutive failure streak. Reads canceled during shutdown do
// not count as failures, and neither does a catch-up read that ran into its own short deadline: the
// next poll, with the full readTimeout, decides.
func (l *brandLoader) readFailed(ctx context.Context, err error, catchUp bool) {
	if errors.Is(err, context.Canceled) || (catchUp && ctx.Err() != nil) {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.snap.failing {
		return
	}
	next := *l.snap
	next.failing = true
	l.snap = &next
	l.logger.Warn("brand read failed; keeping the current brand", slog.Any("error", err))
}

// readWorked marks the end of a stretch of failed reads.
func (l *brandLoader) readWorked() {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.recovered()
}

// recovered drops failing on the snapshot and logs recovery once; the caller already holds mu.
func (l *brandLoader) recovered() {
	if !l.snap.failing {
		return
	}
	next := *l.snap
	next.failing = false
	l.snap = &next
	l.logger.Info("brand read works again")
}

// apply publishes branding from cm, or default appearance when cm is nil or holds no value and no
// file. When validation refuses the payload, the prior served brand remains in effect. The parse runs
// before mu is taken, so requests that read the snapshot never wait for it.
func (l *brandLoader) apply(cm *corev1.ConfigMap) {
	var rv string
	var data map[string]string
	var binaryData map[string][]byte
	if cm != nil {
		rv, data, binaryData = cm.ResourceVersion, cm.Data, cm.BinaryData
	}
	stored, err := branding.ParseStored(data, binaryData)
	var brand *branding.Brand
	if err == nil {
		brand = stored.For(l.ui)
	}

	l.mu.Lock()
	defer l.mu.Unlock()
	l.recovered()
	cur := l.snap
	if err != nil {
		next := *cur
		next.loaded, next.seen, next.refused = true, rv, err.Error()
		l.snap = &next
		if cur.brand == nil {
			l.logger.Warn("stored brand refused; serving the default page",
				slog.String("version", rv), slog.String("reason", err.Error()))
			return
		}
		l.logger.Warn("stored brand refused; keeping the brand served before",
			slog.String("version", rv), slog.String("reason", err.Error()),
			slog.String("servedVersion", cur.version))
		return
	}

	l.snap = &brandSnapshot{loaded: true, seen: rv, version: rv, brand: brand}
	if brand == nil {
		if !cur.loaded || cur.brand != nil || cur.refused != "" {
			l.logger.Info("no brand stored; serving the default page", slog.String("version", rv))
		}
		return
	}
	l.logger.Info("brand loaded", slog.String("version", rv),
		slog.String("ui", string(l.ui)), slog.Int("assets", len(brand.Assets())))
}

// initBrand constructs and starts the loader when --branding-ui specifies a UI; otherwise branding
// stays off with no loader and no ConfigMap reads.
func (app *App) initBrand() {
	ui := branding.UI(app.config.BrandingUI)
	if ui == branding.UINone {
		app.logger.Info("branding off: no --branding-ui, no loader, no reads")
		return
	}
	app.brand = newBrandLoader(ui, app.repositories.Brand, app.logger)
	app.brandWrites = app.repositories.Brand
	app.brand.start()
}
