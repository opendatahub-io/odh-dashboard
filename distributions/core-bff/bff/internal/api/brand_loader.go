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

// brandLoader maintains up-to-date branding for one UI: each tick it queries resourceVersion and
// loads the full ConfigMap only when that value changes. Read I/O occurs without the lock; the lock
// serializes snapshot updates alone.
type brandLoader struct {
	ui          branding.UI
	source      brandSource
	logger      *slog.Logger
	interval    time.Duration
	readTimeout time.Duration

	mu   sync.Mutex
	snap *brandSnapshot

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
		snap: &brandSnapshot{}, ctx: ctx, cancel: cancel,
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
	l.read(l.ctx)
	l.wg.Go(l.pollLoop)
}

// stop cancels polling and blocks until the poller goroutine has finished.
func (l *brandLoader) stop() {
	l.cancel()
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
			l.read(l.ctx)
		}
	}
}

// read compares resourceVersion against the last observed value and fetches the full ConfigMap only
// on mismatch. A failed read leaves the currently served brand unchanged.
func (l *brandLoader) read(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, l.readTimeout)
	defer cancel()
	version, err := l.source.Version(ctx)
	if err != nil {
		l.readFailed(err)
		return
	}
	if cur := l.current(); cur.loaded && cur.seen == version {
		l.readWorked()
		return
	}
	var cm *corev1.ConfigMap
	if version != "" {
		if cm, err = l.source.Get(ctx); err != nil {
			l.readFailed(err)
			return
		}
	}
	l.apply(cm)
}

// readFailed logs the first error in a consecutive failure streak. Reads canceled during shutdown do
// not count as failures.
func (l *brandLoader) readFailed(err error) {
	if errors.Is(err, context.Canceled) {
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

// apply publishes branding from cm, or default appearance when cm is nil or empty. When validation
// refuses the payload, the prior served brand remains in effect. The parse runs before mu is taken,
// so requests that read the snapshot never wait for it.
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
	app.brand.start()
}
