package tenantdiscovery

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

const (
	// TenantCachePollInterval refreshes the shared SA-token cache.
	TenantCachePollInterval = 10 * time.Minute
	// TenantCacheTTL is longer than the poll interval so a successful poll
	// keeps the cache continuously warm.
	TenantCacheTTL = 15 * time.Minute
	// TenantCacheNegativeTTL limits repeated lookups for a missing tenant.
	TenantCacheNegativeTTL = 2 * time.Minute
	// TenantCacheNegativeEntryLimit bounds memory used by negative lookups.
	TenantCacheNegativeEntryLimit = 1024
	// TenantCacheLookupRefreshInterval bounds lookup-triggered refreshes so
	// distinct unknown tenant names cannot force unbounded upstream calls.
	TenantCacheLookupRefreshInterval = 30 * time.Second
)

// TenantCacheStatus reports whether a cache lookup found the tenant.
type TenantCacheStatus int

var ErrTenantCacheUnavailable = fmt.Errorf("tenant discovery cache has no valid tenant data")

const (
	// TenantCacheFound means the tenant is present in the current cache.
	TenantCacheFound TenantCacheStatus = iota
	// TenantCacheNotFound means the tenant is absent from a valid cache.
	TenantCacheNotFound
	// TenantCacheUnavailable means discovery failed and no valid tenant data
	// is available for the requested lookup.
	TenantCacheUnavailable
)

// StartupTenantFetch records an SA-token tenant fetch already attempted by
// startup discovery. Attempted prevents Start from issuing a duplicate call.
type StartupTenantFetch struct {
	Attempted bool
	Tenants   []models.TenantInfo
	Err       error
}

// TenantCache is a process-shared tenant cache built with the dashboard SA
// token. It is not caller-token or per-user scoped.
type TenantCache struct {
	client                APIClient
	bearerToken           func() (string, error)
	logger                *slog.Logger
	pollInterval          time.Duration
	ttl                   time.Duration
	negativeTTL           time.Duration
	lookupRefreshInterval time.Duration
	now                   func() time.Time

	refreshMu         sync.Mutex
	mu                sync.RWMutex
	generation        uint64
	lastLookupRefresh time.Time
	tenants           map[string]models.TenantInfo
	expiry            time.Time
	negative          map[string]time.Time
	degraded          bool

	cancel context.CancelFunc
}

// NewTenantCache creates the shared tenant cache. bearerToken is called for
// every fetch so token rotation is picked up by the background poll.
func NewTenantCache(client APIClient, bearerToken func() (string, error), logger *slog.Logger) *TenantCache {
	return &TenantCache{
		client:                client,
		bearerToken:           bearerToken,
		logger:                logger,
		pollInterval:          TenantCachePollInterval,
		ttl:                   TenantCacheTTL,
		negativeTTL:           TenantCacheNegativeTTL,
		lookupRefreshInterval: TenantCacheLookupRefreshInterval,
		now:                   time.Now,
		tenants:               make(map[string]models.TenantInfo),
		negative:              make(map[string]time.Time),
	}
}

// Start performs or consumes the startup fetch and begins background polling.
func (cache *TenantCache) Start(ctx context.Context, startup StartupTenantFetch) {
	if startup.Attempted {
		cache.applyFetch(startup.Tenants, startup.Err)
		if startup.Err == nil {
			cache.logSuccess("Tenant discovery cache initialized from startup fetch", len(startup.Tenants))
		}
	} else {
		_ = cache.Refresh(ctx)
	}

	pollCtx, cancel := context.WithCancel(ctx)
	cache.cancel = cancel
	go cache.runPollLoop(pollCtx)
}

// Stop cancels background polling.
func (cache *TenantCache) Stop() {
	if cache.cancel != nil {
		cache.cancel()
	}
}

// SetClient replaces the upstream client and invalidates cached tenant data so
// the next refresh uses the recovered discovery endpoint.
func (cache *TenantCache) SetClient(client APIClient) {
	cache.refreshMu.Lock()
	defer cache.refreshMu.Unlock()

	cache.mu.Lock()
	defer cache.mu.Unlock()
	cache.client = client
	cache.degraded = true
	cache.expiry = time.Time{}
	cache.negative = make(map[string]time.Time)
	cache.lastLookupRefresh = time.Time{}
	cache.generation++
}

func (cache *TenantCache) runPollLoop(ctx context.Context) {
	ticker := time.NewTicker(cache.pollInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := cache.Refresh(ctx); err != nil {
				cache.logger.Warn("Tenant discovery cache poll failed", slog.Any("error", err))
			}
		}
	}
}

// Refresh fetches the tenant list once with the dashboard SA token.
func (cache *TenantCache) Refresh(ctx context.Context) error {
	cache.refreshMu.Lock()
	defer cache.refreshMu.Unlock()

	return cache.refreshLocked(ctx)
}

func (cache *TenantCache) refreshForLookup(ctx context.Context, observedGeneration uint64) (bool, error) {
	cache.refreshMu.Lock()
	defer cache.refreshMu.Unlock()

	if cache.currentGeneration() != observedGeneration {
		return false, nil
	}

	now := cache.now()
	if !cache.lastLookupRefresh.IsZero() && now.Sub(cache.lastLookupRefresh) < cache.lookupRefreshInterval {
		return false, nil
	}
	cache.lastLookupRefresh = now

	if err := cache.refreshLocked(context.WithoutCancel(ctx)); err != nil {
		return false, err
	}
	return true, nil
}

func (cache *TenantCache) refreshLocked(ctx context.Context) error {
	if cache.client == nil || cache.bearerToken == nil {
		err := fmt.Errorf("tenant discovery client or SA token provider is unavailable")
		cache.applyFetch(nil, err)
		return err
	}

	bearerToken, err := cache.bearerToken()
	if err != nil {
		cache.applyFetch(nil, err)
		return err
	}

	response, err := cache.client.GetTenants(ctx, bearerToken)
	if err != nil {
		cache.applyFetch(nil, err)
		return err
	}

	cache.applyFetch(response.Tenants, nil)
	cache.logSuccess("Tenant discovery cache refreshed", len(response.Tenants))
	return nil
}

func (cache *TenantCache) logSuccess(message string, tenantCount int) {
	if cache.logger != nil {
		cache.logger.Info(message, slog.Int("tenantCount", tenantCount))
	}
}

// Lookup returns a tenant from the warm cache. A missing cache, expired cache,
// or missing tenant is refreshed once before resolving the lookup. Missing
// tenants are negatively cached for TenantCacheNegativeTTL only when a
// lookup-triggered refresh ran.
func (cache *TenantCache) Lookup(ctx context.Context, tenantName string) (models.TenantInfo, TenantCacheStatus, error) {
	tenantName = canonicalTenantName(tenantName)
	observedGeneration := cache.currentGeneration()
	now := cache.now()
	if tenant, ok := cache.warmTenant(tenantName, now); ok {
		return tenant, TenantCacheFound, nil
	}
	_, negativeActive := cache.negativeState(tenantName, now)
	if negativeActive {
		return models.TenantInfo{}, TenantCacheNotFound, nil
	}
	refreshed, err := cache.refreshForLookup(ctx, observedGeneration)
	if err != nil {
		return models.TenantInfo{}, TenantCacheUnavailable, err
	}

	now = cache.now()
	if tenant, ok := cache.warmTenant(tenantName, now); ok {
		return tenant, TenantCacheFound, nil
	}
	if cache.cacheValid(now) {
		if refreshed {
			cache.setNegative(tenantName, now)
			return models.TenantInfo{}, TenantCacheNotFound, nil
		}
		return models.TenantInfo{}, TenantCacheUnavailable, fmt.Errorf("tenant lookup refresh is throttled; tenant existence is unconfirmed")
	}

	return models.TenantInfo{}, TenantCacheUnavailable, ErrTenantCacheUnavailable
}

func (cache *TenantCache) warmTenant(tenantName string, now time.Time) (models.TenantInfo, bool) {
	cache.mu.RLock()
	defer cache.mu.RUnlock()
	if !cache.cacheValidLocked(now) {
		return models.TenantInfo{}, false
	}
	tenant, ok := cache.tenants[tenantName]
	return tenant, ok
}

func (cache *TenantCache) negativeState(tenantName string, now time.Time) (recorded, active bool) {
	cache.mu.RLock()
	defer cache.mu.RUnlock()
	expiresAt, ok := cache.negative[tenantName]
	return ok, ok && now.Before(expiresAt)
}

func (cache *TenantCache) cacheValid(now time.Time) bool {
	cache.mu.RLock()
	defer cache.mu.RUnlock()
	return cache.cacheValidLocked(now)
}

// GatewayKeys returns the gateways represented by the current service-account
// cache, or ErrTenantCacheUnavailable when the cache is not valid.
func (cache *TenantCache) GatewayKeys() (map[string]struct{}, error) {
	now := cache.now()
	cache.mu.RLock()
	defer cache.mu.RUnlock()
	if !cache.cacheValidLocked(now) {
		return nil, ErrTenantCacheUnavailable
	}
	keys := make(map[string]struct{}, len(cache.tenants))
	for _, tenant := range cache.tenants {
		name := strings.TrimSpace(tenant.Gateway.Name)
		namespace := strings.TrimSpace(tenant.Gateway.Namespace)
		if name != "" && namespace != "" {
			keys[strings.ToLower(name)+"/"+strings.ToLower(namespace)] = struct{}{}
		}
	}
	return keys, nil
}

func (cache *TenantCache) currentGeneration() uint64 {
	cache.mu.RLock()
	defer cache.mu.RUnlock()
	return cache.generation
}

func (cache *TenantCache) cacheValidLocked(now time.Time) bool {
	return !cache.degraded && now.Before(cache.expiry)
}

func (cache *TenantCache) setNegative(tenantName string, now time.Time) {
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if _, exists := cache.negative[tenantName]; !exists && len(cache.negative) >= TenantCacheNegativeEntryLimit {
		cache.pruneExpiredNegativeLocked(now)
		if len(cache.negative) >= TenantCacheNegativeEntryLimit {
			return
		}
	}
	cache.negative[tenantName] = now.Add(cache.negativeTTL)
}

func (cache *TenantCache) pruneExpiredNegativeLocked(now time.Time) {
	for tenantName, expiresAt := range cache.negative {
		if !now.Before(expiresAt) {
			delete(cache.negative, tenantName)
		}
	}
}

func (cache *TenantCache) applyFetch(tenants []models.TenantInfo, fetchErr error) {
	now := cache.now()
	cache.mu.Lock()
	defer cache.mu.Unlock()

	cache.generation++
	if fetchErr != nil {
		cache.degraded = true
		cache.expiry = time.Time{}
		cache.tenants = make(map[string]models.TenantInfo)
		cache.negative = make(map[string]time.Time)
		return
	}

	tenantMap := make(map[string]models.TenantInfo, len(tenants))
	for _, tenant := range tenants {
		tenantMap[canonicalTenantName(tenant.Name)] = tenant
	}
	cache.tenants = tenantMap
	negative := make(map[string]time.Time, len(cache.negative))
	for tenantName, expiresAt := range cache.negative {
		if now.Before(expiresAt) {
			if _, exists := tenantMap[tenantName]; !exists {
				negative[tenantName] = expiresAt
			}
		}
	}
	cache.negative = negative
	cache.expiry = now.Add(cache.ttl)
	cache.degraded = false
}

func canonicalTenantName(tenantName string) string {
	return strings.ToLower(strings.TrimSpace(tenantName))
}
