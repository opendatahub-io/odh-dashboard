package tenantdiscovery

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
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

type blockingTenantDiscoveryClient struct {
	mu          sync.Mutex
	calls       int
	startedOnce sync.Once
	started     chan struct{}
	release     chan struct{}
	tenants     []models.TenantInfo
}

func (client *blockingTenantDiscoveryClient) GetTenants(ctx context.Context, _ string) (TenantDiscoveryResponse, error) {
	client.mu.Lock()
	client.calls++
	tenants := client.tenants
	client.mu.Unlock()

	client.startedOnce.Do(func() { close(client.started) })
	select {
	case <-ctx.Done():
		return TenantDiscoveryResponse{}, ctx.Err()
	case <-client.release:
		return TenantDiscoveryResponse{Tenants: tenants}, nil
	}
}

func (client *blockingTenantDiscoveryClient) snapshotCalls() int {
	client.mu.Lock()
	defer client.mu.Unlock()
	return client.calls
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
	if calls, _ := discoveryClient.snapshot(); calls != 1 {
		t.Fatalf("calls after first missing tenant = %d, want 1", calls)
	}
	*currentTime = currentTime.Add(90 * time.Second)
	_, status, err = cache.Lookup(context.Background(), "missing")
	if err != nil || status != TenantCacheNotFound {
		t.Fatalf("second lookup status = %v, err = %v; want not found, nil", status, err)
	}
	if calls, _ := discoveryClient.snapshot(); calls != 1 {
		t.Fatalf("calls inside negative window = %d, want 1", calls)
	}

	*currentTime = currentTime.Add(90 * time.Second)
	_, status, err = cache.Lookup(context.Background(), "missing")
	if err != nil || status != TenantCacheNotFound {
		t.Fatalf("third lookup status = %v, err = %v; want not found, nil", status, err)
	}
	if calls, _ := discoveryClient.snapshot(); calls != 2 {
		t.Fatalf("calls after negative TTL = %d, want 2", calls)
	}
}

func TestTenantCacheRefreshesMissingTenantBeforeNegativeCaching(t *testing.T) {
	discoveryClient := &fakeTenantDiscoveryClient{tenants: []models.TenantInfo{testTenant("t1")}}
	cache, _ := newTestTenantCache(discoveryClient)
	cache.Start(context.Background(), StartupTenantFetch{
		Attempted: true,
		Tenants:   []models.TenantInfo{testTenant("t0")},
	})
	cache.Stop()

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

func TestTenantCacheRetainsNegativeEntriesAcrossSuccessfulRefresh(t *testing.T) {
	discoveryClient := &fakeTenantDiscoveryClient{tenants: []models.TenantInfo{testTenant("known")}}
	cache, currentTime := newTestTenantCache(discoveryClient)
	cache.Start(context.Background(), StartupTenantFetch{
		Attempted: true,
		Tenants:   discoveryClient.tenants,
	})
	cache.Stop()

	_, status, err := cache.Lookup(context.Background(), "missing-a")
	if err != nil || status != TenantCacheNotFound {
		t.Fatalf("first lookup status = %v, err = %v; want not found, nil", status, err)
	}

	*currentTime = currentTime.Add(TenantCacheLookupRefreshInterval + time.Second)
	_, status, err = cache.Lookup(context.Background(), "missing-b")
	if err != nil || status != TenantCacheNotFound {
		t.Fatalf("second lookup status = %v, err = %v; want not found, nil", status, err)
	}

	*currentTime = currentTime.Add(time.Second)
	_, status, err = cache.Lookup(context.Background(), "missing-a")
	if err != nil || status != TenantCacheNotFound {
		t.Fatalf("repeated lookup status = %v, err = %v; want not found, nil", status, err)
	}

	if calls, _ := discoveryClient.snapshot(); calls != 2 {
		t.Fatalf("discovery calls = %d, want 2", calls)
	}
}

func TestTenantCacheClearsNegativeEntryWhenTenantAppears(t *testing.T) {
	discoveryClient := &fakeTenantDiscoveryClient{tenants: []models.TenantInfo{testTenant("known")}}
	cache, currentTime := newTestTenantCache(discoveryClient)
	cache.Start(context.Background(), StartupTenantFetch{
		Attempted: true,
		Tenants:   discoveryClient.tenants,
	})
	cache.Stop()

	_, status, err := cache.Lookup(context.Background(), "new-tenant")
	if err != nil || status != TenantCacheNotFound {
		t.Fatalf("initial lookup status = %v, err = %v; want not found, nil", status, err)
	}

	discoveryClient.tenants = append(discoveryClient.tenants, testTenant("new-tenant"))
	*currentTime = currentTime.Add(TenantCacheNegativeTTL + time.Second)
	tenant, status, err := cache.Lookup(context.Background(), "new-tenant")
	if err != nil || status != TenantCacheFound || tenant.Name != "new-tenant" {
		t.Fatalf("lookup after tenant appears status = %v, tenant = %q, err = %v; want found, new-tenant, nil", status, tenant.Name, err)
	}
	if calls, _ := discoveryClient.snapshot(); calls != 2 {
		t.Fatalf("discovery calls = %d, want 2", calls)
	}
}

func TestTenantCacheDoesNotConfirmMissWhenLookupRefreshIsThrottled(t *testing.T) {
	discoveryClient := &fakeTenantDiscoveryClient{tenants: []models.TenantInfo{testTenant("known")}}
	cache, currentTime := newTestTenantCache(discoveryClient)
	cache.Start(context.Background(), StartupTenantFetch{
		Attempted: true,
		Tenants:   discoveryClient.tenants,
	})
	cache.Stop()

	_, status, err := cache.Lookup(context.Background(), "missing-a")
	if err != nil || status != TenantCacheNotFound {
		t.Fatalf("initial lookup status = %v, err = %v; want not found, nil", status, err)
	}

	discoveryClient.tenants = append(discoveryClient.tenants, testTenant("new-tenant"))
	*currentTime = currentTime.Add(time.Second)
	_, status, err = cache.Lookup(context.Background(), "new-tenant")
	if err == nil || status != TenantCacheUnavailable {
		t.Fatalf("throttled lookup status = %v, err = %v; want unavailable, error", status, err)
	}
	if !strings.Contains(err.Error(), "tenant existence is unconfirmed") {
		t.Fatalf("throttled lookup error = %v, want unconfirmed existence", err)
	}
	if _, exists := cache.negative["new-tenant"]; exists {
		t.Fatal("throttled lookup negatively cached tenant")
	}

	*currentTime = currentTime.Add(TenantCacheLookupRefreshInterval)
	tenant, status, err := cache.Lookup(context.Background(), "new-tenant")
	if err != nil || status != TenantCacheFound || tenant.Name != "new-tenant" {
		t.Fatalf("lookup after refresh interval status = %v, tenant = %q, err = %v; want found, new-tenant, nil", status, tenant.Name, err)
	}
	if calls, _ := discoveryClient.snapshot(); calls != 2 {
		t.Fatalf("discovery calls = %d, want 2", calls)
	}
}

func TestTenantCacheSetClientResetsLookupCooldown(t *testing.T) {
	initialClient := &fakeTenantDiscoveryClient{tenants: []models.TenantInfo{testTenant("tenant-a")}}
	recoveredClient := &fakeTenantDiscoveryClient{tenants: []models.TenantInfo{testTenant("tenant-b")}}
	cache, currentTime := newTestTenantCache(initialClient)
	cache.Start(context.Background(), StartupTenantFetch{
		Attempted: true,
		Tenants:   initialClient.tenants,
	})
	cache.Stop()
	cache.lastLookupRefresh = *currentTime

	cache.SetClient(recoveredClient)
	if !cache.lastLookupRefresh.IsZero() {
		t.Fatal("SetClient did not reset the lookup refresh cooldown")
	}

	tenant, status, err := cache.Lookup(context.Background(), "tenant-b")
	if err != nil || status != TenantCacheFound || tenant.Name != "tenant-b" {
		t.Fatalf("lookup status = %v, tenant = %q, err = %v; want found tenant-b", status, tenant.Name, err)
	}
	calls, _ := recoveredClient.snapshot()
	if calls != 1 {
		t.Fatalf("recovered client calls = %d, want 1", calls)
	}
}

func TestTenantCacheBoundsDistinctUnknownTenantLookups(t *testing.T) {
	discoveryClient := &fakeTenantDiscoveryClient{tenants: []models.TenantInfo{testTenant("known")}}
	cache, currentTime := newTestTenantCache(discoveryClient)
	cache.Start(context.Background(), StartupTenantFetch{
		Attempted: true,
		Tenants:   discoveryClient.tenants,
	})
	cache.Stop()

	tests := []struct {
		tenantName string
		status     TenantCacheStatus
	}{
		{tenantName: "missing-a", status: TenantCacheNotFound},
		{tenantName: "missing-b", status: TenantCacheUnavailable},
		{tenantName: "missing-a", status: TenantCacheNotFound},
	}
	for _, test := range tests {
		_, status, err := cache.Lookup(context.Background(), test.tenantName)
		if status != test.status {
			t.Fatalf("%s lookup status = %v, want %v", test.tenantName, status, test.status)
		}
		if test.status == TenantCacheUnavailable && err == nil {
			t.Fatalf("%s unconfirmed lookup returned no error", test.tenantName)
		}
		if test.status != TenantCacheUnavailable && err != nil {
			t.Fatalf("%s lookup error = %v, want nil", test.tenantName, err)
		}
	}
	if calls, _ := discoveryClient.snapshot(); calls != 1 {
		t.Fatalf("discovery calls inside refresh interval = %d, want 1", calls)
	}

	*currentTime = currentTime.Add(TenantCacheLookupRefreshInterval + time.Second)
	_, status, err := cache.Lookup(context.Background(), "missing-c")
	if err != nil || status != TenantCacheNotFound {
		t.Fatalf("lookup after interval status = %v, err = %v; want not found, nil", status, err)
	}
	if calls, _ := discoveryClient.snapshot(); calls != 2 {
		t.Fatalf("discovery calls after interval = %d, want 2", calls)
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

func TestTenantCacheCoalescesConcurrentLookups(t *testing.T) {
	discoveryClient := &blockingTenantDiscoveryClient{
		started: make(chan struct{}),
		release: make(chan struct{}),
		tenants: []models.TenantInfo{testTenant("t1")},
	}
	cache, currentTime := newTestTenantCache(discoveryClient)
	cache.Start(context.Background(), StartupTenantFetch{
		Attempted: true,
		Tenants:   []models.TenantInfo{testTenant("t0")},
	})
	cache.Stop()
	*currentTime = currentTime.Add(TenantCacheTTL + time.Second)

	const callerCount = 5
	results := make(chan TenantCacheStatus, callerCount)
	entered := make(chan struct{}, callerCount)
	for caller := 0; caller < callerCount; caller++ {
		lookupCtx, cancel := context.WithCancel(context.Background())
		go func() {
			defer cancel()
			entered <- struct{}{}
			_, status, err := cache.Lookup(lookupCtx, "t1")
			if err != nil {
				t.Errorf("Lookup: %v", err)
			}
			results <- status
		}()
	}
	for caller := 0; caller < callerCount; caller++ {
		<-entered
	}
	<-discoveryClient.started
	close(discoveryClient.release)
	for caller := 0; caller < callerCount; caller++ {
		if status := <-results; status != TenantCacheFound {
			t.Fatalf("lookup status = %v, want found", status)
		}
	}
	if discoveryClient.snapshotCalls() != 1 {
		t.Fatalf("discovery calls = %d, want 1", discoveryClient.snapshotCalls())
	}
}

func TestTenantCacheCallerCancellationDoesNotInvalidateSharedRefresh(t *testing.T) {
	discoveryClient := &blockingTenantDiscoveryClient{
		started: make(chan struct{}),
		release: make(chan struct{}),
		tenants: []models.TenantInfo{testTenant("t1")},
	}
	cache, currentTime := newTestTenantCache(discoveryClient)
	cache.Start(context.Background(), StartupTenantFetch{
		Attempted: true,
		Tenants:   []models.TenantInfo{testTenant("t0")},
	})
	cache.Stop()
	*currentTime = currentTime.Add(TenantCacheTTL + time.Second)

	ownerCtx, ownerCancel := context.WithCancel(context.Background())
	defer ownerCancel()
	ownerDone := make(chan TenantCacheStatus, 1)
	go func() {
		_, status, err := cache.Lookup(ownerCtx, "t1")
		if err != nil {
			t.Errorf("owner Lookup: %v", err)
		}
		ownerDone <- status
	}()

	<-discoveryClient.started

	waiterCtx, waiterCancel := context.WithCancel(context.Background())
	defer waiterCancel()
	waiterDone := make(chan TenantCacheStatus, 1)
	go func() {
		_, status, err := cache.Lookup(waiterCtx, "t1")
		if err != nil {
			t.Errorf("waiter Lookup: %v", err)
		}
		waiterDone <- status
	}()

	time.Sleep(10 * time.Millisecond)
	ownerCancel()
	close(discoveryClient.release)
	for caller := 0; caller < 2; caller++ {
		var status TenantCacheStatus
		select {
		case status = <-ownerDone:
		case status = <-waiterDone:
		}
		if status != TenantCacheFound {
			t.Fatalf("lookup status = %v, want found", status)
		}
	}
	if discoveryClient.snapshotCalls() != 1 {
		t.Fatalf("discovery calls = %d, want 1", discoveryClient.snapshotCalls())
	}
	if _, status, err := cache.Lookup(context.Background(), "t1"); err != nil || status != TenantCacheFound {
		t.Fatalf("post-refresh lookup status = %v, err = %v; want found, nil", status, err)
	}
}

func TestTenantCacheBoundsNegativeEntries(t *testing.T) {
	cache, currentTime := newTestTenantCache(&fakeTenantDiscoveryClient{})
	now := *currentTime
	for entry := 0; entry < TenantCacheNegativeEntryLimit; entry++ {
		cache.setNegative(fmt.Sprintf("tenant-%d", entry), now)
	}

	cache.setNegative("overflow", now.Add(TenantCacheNegativeTTL+time.Second))
	if len(cache.negative) != 1 {
		t.Fatalf("negative entries = %d, want 1 after pruning", len(cache.negative))
	}
	if _, exists := cache.negative["overflow"]; !exists {
		t.Fatal("expected overflow entry after pruning expired entries")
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
