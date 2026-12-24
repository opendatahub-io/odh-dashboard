package helper

import (
	"context"
	"crypto/x509"
	"log/slog"
	"sync"
	"time"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

const (
	maasDiscoveryInitialBackoff = 5 * time.Second
	maasDiscoveryMaxBackoff     = 30 * time.Second
)

// MaasApiURLHolder stores the discovered (or configured) MaaS API base URL.
// It is safe for concurrent use.
type MaasApiURLHolder struct {
	mu  sync.RWMutex
	url string
}

// NewMaasApiURLHolder creates a holder, optionally seeded with an initial URL.
func NewMaasApiURLHolder(initialURL string) *MaasApiURLHolder {
	return &MaasApiURLHolder{url: initialURL}
}

// Ready reports whether a non-empty MaaS API URL is available.
func (h *MaasApiURLHolder) Ready() bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.url != ""
}

// URL returns the current MaaS API URL and whether it is set.
func (h *MaasApiURLHolder) URL() (string, bool) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	if h.url == "" {
		return "", false
	}
	return h.url, true
}

// Set stores the MaaS API URL.
func (h *MaasApiURLHolder) Set(url string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.url = url
}

// MaasApiDiscoveryResult contains both URLs resolved by a successful discovery attempt.
type MaasApiDiscoveryResult struct {
	MaasApiURL         string
	TenantDiscoveryURL string
	Tenants            []models.TenantInfo
}

// DiscoverMaasApiURLFunc discovers the MaaS API URLs. Production uses DiscoverMaasApiURL;
// tests may inject a stub.
type DiscoverMaasApiURLFunc func(ctx context.Context, cfg config.EnvConfig, logger *slog.Logger, rootCAs *x509.CertPool) (MaasApiDiscoveryResult, error)

// OnMaasApiURLReady is called when discovery succeeds. Return an error to keep retrying
// (e.g. if wiring repositories failed). On success the holder is updated by the loop.
type OnMaasApiURLReady func(result MaasApiDiscoveryResult) error

// OnTenantDiscoveryReady is called when a discovery attempt resolves an internal
// tenant-discovery URL, even if external MaaS API URL discovery failed.
type OnTenantDiscoveryReady func(tenantDiscoveryURL string) error

// StartMaasApiDiscoveryLoop retries discovery in the background until it succeeds or ctx is cancelled.
// Call this after an initial discovery attempt has already failed so the first retry waits for backoff.
func StartMaasApiDiscoveryLoop(
	ctx context.Context,
	cfg config.EnvConfig,
	logger *slog.Logger,
	rootCAs *x509.CertPool,
	holder *MaasApiURLHolder,
	onReady OnMaasApiURLReady,
	onTenantDiscoveryReady OnTenantDiscoveryReady,
	discover DiscoverMaasApiURLFunc,
) {
	if discover == nil {
		discover = DiscoverMaasApiURL
	}

	go runMaasApiDiscoveryLoop(ctx, cfg, logger, rootCAs, holder, onReady, onTenantDiscoveryReady, discover, maasDiscoveryInitialBackoff, maasDiscoveryMaxBackoff)
}

func runMaasApiDiscoveryLoop(
	ctx context.Context,
	cfg config.EnvConfig,
	logger *slog.Logger,
	rootCAs *x509.CertPool,
	holder *MaasApiURLHolder,
	onReady OnMaasApiURLReady,
	onTenantDiscoveryReady OnTenantDiscoveryReady,
	discover DiscoverMaasApiURLFunc,
	initialBackoff, maxBackoff time.Duration,
) {
	backoff := initialBackoff

	for {
		timer := time.NewTimer(backoff)
		select {
		case <-ctx.Done():
			timer.Stop()
			logger.Info("MaaS API discovery retry loop stopped")
			return
		case <-timer.C:
		}

		attemptCtx, cancel := context.WithTimeout(ctx, MaasDiscoveryAttemptTimeout)
		discovered, err := discover(attemptCtx, cfg, logger, rootCAs)
		cancel()
		if err != nil {
			if discovered.TenantDiscoveryURL != "" && onTenantDiscoveryReady != nil {
				if tenantErr := onTenantDiscoveryReady(discovered.TenantDiscoveryURL); tenantErr != nil {
					logger.Error("Resolved tenant discovery URL but failed to wire client; will retry",
						"url", discovered.TenantDiscoveryURL,
						"error", tenantErr,
						"retryIn", backoff.String())
				} else {
					logger.Info("Wired tenant discovery client after partial MaaS API discovery",
						"url", discovered.TenantDiscoveryURL)
				}
			}
			backoff = nextDiscoveryBackoff(backoff, maxBackoff)
			logger.Warn("MaaS API discovery failed; will retry",
				"error", err,
				"retryIn", backoff.String())
			continue
		}

		if onReady != nil {
			if wireErr := onReady(discovered); wireErr != nil {
				backoff = nextDiscoveryBackoff(backoff, maxBackoff)
				logger.Error("Discovered MaaS API URL but failed to wire clients; will retry",
					"url", discovered.MaasApiURL,
					"error", wireErr,
					"retryIn", backoff.String())
				continue
			}
		} else {
			// onReady (e.g. App.wireMaasApiURL) already updates the holder when present.
			holder.Set(discovered.MaasApiURL)
		}

		logger.Info("MaaS API URL discovered after retry", "url", discovered.MaasApiURL)
		return
	}
}

func nextDiscoveryBackoff(current, maxBackoff time.Duration) time.Duration {
	next := current * 2
	if next > maxBackoff {
		return maxBackoff
	}
	return next
}
