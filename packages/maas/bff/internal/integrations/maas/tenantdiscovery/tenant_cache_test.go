package tenantdiscovery

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

type fakeTenantDiscoveryClient struct {
	mu      sync.Mutex
	calls   int
	tenants []models.TenantInfo
	err     error
	tokens  []string
}

func (client *fakeTenantDiscoveryClient) GetTenants(_ context.Context, bearerToken string) (TenantDiscoveryResponse, error) {
	client.mu.Lock()
	defer client.mu.Unlock()
	client.calls++
	client.tokens = append(client.tokens, bearerToken)
	if client.err != nil {
		return TenantDiscoveryResponse{}, client.err
	}
	return TenantDiscoveryResponse{Tenants: client.tenants}, nil
}

func (client *fakeTenantDiscoveryClient) snapshot() (int, []string) {
	client.mu.Lock()
	defer client.mu.Unlock()
	return client.calls, append([]string(nil), client.tokens...)
}

func newTestTenantCache(client APIClient) (*TenantCache, *time.Time) {
	currentTime := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	cache := NewTenantCache(client, func() (string, error) { return "sa-token", nil }, slog.New(slog.DiscardHandler))
	cache.now = func() time.Time { return currentTime }
	return cache, &currentTime
}

func testTenant(name string) models.TenantInfo {
	return models.TenantInfo{
		Name: name,
		Gateway: models.GatewayMetadata{
			Name:        "gateway-" + name,
			ExternalURL: "https://" + name + ".example.test",
		},
	}
}

func TestTenantCacheConstants(t *testing.T) {
	if TenantCachePollInterval != 10*time.Minute {
		t.Fatalf("poll interval = %s, want 10m", TenantCachePollInterval)
	}
	if TenantCacheTTL != 15*time.Minute {
		t.Fatalf("TTL = %s, want 15m", TenantCacheTTL)
	}
	if TenantCacheNegativeTTL != 2*time.Minute {
		t.Fatalf("negative TTL = %s, want 2m", TenantCacheNegativeTTL)
	}
}

func TestTenantCacheStartConsumesStartupFetch(t *testing.T) {
	discoveryClient := &fakeTenantDiscoveryClient{}
	cache, _ := newTestTenantCache(discoveryClient)
	cache.Start(context.Background(), StartupTenantFetch{
		Attempted: true,
		Tenants:   []models.TenantInfo{testTenant("t1")},
	})
	defer cache.Stop()

	_, status, err := cache.Lookup(context.Background(), "t1")
	if err != nil {
		t.Fatalf("Lookup: %v", err)
	}
	if status != TenantCacheFound {
		t.Fatalf("status = %v, want found", status)
	}
	if calls, _ := discoveryClient.snapshot(); calls != 0 {
		t.Fatalf("discovery calls = %d, want 0", calls)
	}
}

func TestTenantCacheStartFetchesOnceWhenStartupDidNot(t *testing.T) {
	discoveryClient := &fakeTenantDiscoveryClient{tenants: []models.TenantInfo{testTenant("t1")}}
	cache, _ := newTestTenantCache(discoveryClient)
	cache.Start(context.Background(), StartupTenantFetch{})
	defer cache.Stop()

	if calls, _ := discoveryClient.snapshot(); calls != 1 {
		t.Fatalf("startup discovery calls = %d, want 1", calls)
	}
}

func TestTenantCacheNegativeLookupRefreshesAfterTTL(t *testing.T) {
	discoveryClient := &fakeTenantDiscoveryClient{tenants: []models.TenantInfo{testTenant("t1")}}
	cache, currentTime := newTestTenantCache(discoveryClient)
	cache.Start(context.Background(), StartupTenantFetch{
		Attempted: true,
		Tenants:   discoveryClient.tenants,
	})
	cache.Stop()

	_, status, err := cache.Lookup(context.Background(), "missing")
	if err != nil || status != TenantCacheNotFound {
		t.Fatalf("first lookup status = %v, err = %v; want not found, nil", status, err)
	}
	*currentTime = currentTime.Add(90 * time.Second)
	_, status, err = cache.Lookup(context.Background(), "missing")
	if err != nil || status != TenantCacheNotFound {
		t.Fatalf("second lookup status = %v, err = %v; want not found, nil", status, err)
	}
	if calls, _ := discoveryClient.snapshot(); calls != 0 {
		t.Fatalf("calls inside negative window = %d, want 0", calls)
	}

	*currentTime = currentTime.Add(90 * time.Second)
	_, status, err = cache.Lookup(context.Background(), "missing")
	if err != nil || status != TenantCacheNotFound {
		t.Fatalf("third lookup status = %v, err = %v; want not found, nil", status, err)
	}
	if calls, _ := discoveryClient.snapshot(); calls != 1 {
		t.Fatalf("calls after negative TTL = %d, want 1", calls)
	}
}

func TestTenantCacheRefreshesExpiredEntryOnce(t *testing.T) {
	discoveryClient := &fakeTenantDiscoveryClient{tenants: []models.TenantInfo{testTenant("t1")}}
	cache, currentTime := newTestTenantCache(discoveryClient)
	cache.Start(context.Background(), StartupTenantFetch{
		Attempted: true,
		Tenants:   []models.TenantInfo{testTenant("t0")},
	})
	cache.Stop()
	*currentTime = currentTime.Add(TenantCacheTTL + time.Second)

	tenant, status, err := cache.Lookup(context.Background(), "t1")
	if err != nil {
		t.Fatalf("Lookup: %v", err)
	}
	if status != TenantCacheFound || tenant.Name != "t1" {
		t.Fatalf("lookup status = %v, tenant = %q; want found t1", status, tenant.Name)
	}
	if calls, _ := discoveryClient.snapshot(); calls != 1 {
		t.Fatalf("refresh calls = %d, want 1", calls)
	}
}

func TestTenantCacheStartupFailureIsDegraded(t *testing.T) {
	discoveryErr := errors.New("startup discovery failed")
	discoveryClient := &fakeTenantDiscoveryClient{err: discoveryErr}
	cache, _ := newTestTenantCache(discoveryClient)
	cache.Start(context.Background(), StartupTenantFetch{
		Attempted: true,
		Err:       discoveryErr,
	})
	cache.Stop()

	_, status, err := cache.Lookup(context.Background(), "t1")
	if status != TenantCacheUnavailable || err == nil {
		t.Fatalf("lookup status = %v, err = %v; want unavailable and an error", status, err)
	}
	if calls, _ := discoveryClient.snapshot(); calls != 1 {
		t.Fatalf("refresh calls after failed startup fetch = %d, want 1", calls)
	}
}

func TestTenantCachePollsInBackground(t *testing.T) {
	discoveryClient := &fakeTenantDiscoveryClient{tenants: []models.TenantInfo{testTenant("t1")}}
	cache, _ := newTestTenantCache(discoveryClient)
	cache.pollInterval = time.Millisecond
	cache.Start(context.Background(), StartupTenantFetch{})
	defer cache.Stop()

	deadline := time.Now().Add(time.Second)
	for {
		calls, _ := discoveryClient.snapshot()
		if calls >= 2 {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("polled %d times, want at least 2", calls)
		}
		time.Sleep(time.Millisecond)
	}
}
