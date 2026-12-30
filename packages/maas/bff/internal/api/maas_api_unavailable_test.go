package api

import (
	"context"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/maas-library/bff/internal/config"
	helper "github.com/opendatahub-io/maas-library/bff/internal/helpers"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas/tenantdiscovery"
	"github.com/opendatahub-io/maas-library/bff/internal/repositories"
)

func TestRequireMaasApiReady_Returns503WhenUnavailable(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	repos, err := repositories.NewRepositories(logger, nil, config.EnvConfig{}, nil, nil, nil, nil, nil, nil, nil)
	if err != nil {
		t.Fatalf("NewRepositories: %v", err)
	}
	app := &App{
		config:       config.EnvConfig{},
		logger:       logger,
		repositories: repos,
		maasApiURL:   helper.NewMaasApiURLHolder(""),
	}

	rr := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/models", nil)
	if app.requireMaasApiReady(rr, req) {
		t.Fatal("expected requireMaasApiReady to return false")
	}

	res := rr.Result()
	defer res.Body.Close()
	if res.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503", res.StatusCode)
	}

	var body HTTPError
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body.Error.Message != "maas-api is not available" {
		t.Fatalf("message = %q", body.Error.Message)
	}
}

func TestHandlerWithMaasApi_Returns503WhenUnavailable(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	repos, err := repositories.NewRepositories(logger, nil, config.EnvConfig{}, nil, nil, nil, nil, nil, nil, nil)
	if err != nil {
		t.Fatalf("NewRepositories: %v", err)
	}
	app := &App{
		config:       config.EnvConfig{},
		logger:       logger,
		repositories: repos,
		maasApiURL:   helper.NewMaasApiURLHolder(""),
	}

	called := false
	handle := handlerWithMaasApi(app, func(*App, http.ResponseWriter, *http.Request, httprouter.Params) {
		called = true
	})

	rr := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/models", nil)
	handle(rr, req, nil)

	if called {
		t.Fatal("handler should not run when maas-api is unavailable")
	}
	if rr.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503", rr.Code)
	}
}

func TestHandlerWithMaasApi_AllowsRequestWhenReady(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	maasFakeServer := maas.CreateMaasFakeServer()
	defer maasFakeServer.Close()

	envConfig := config.EnvConfig{MaasApiUrl: maasFakeServer.URL}
	repos, err := repositories.NewRepositories(logger, nil, envConfig, nil, nil, nil, nil, nil, nil, nil)
	if err != nil {
		t.Fatalf("NewRepositories: %v", err)
	}

	app := &App{
		config:       envConfig,
		repositories: repos,
		logger:       logger,
		maasApiURL:   helper.NewMaasApiURLHolder(maasFakeServer.URL),
	}

	called := false
	handle := handlerWithMaasApi(app, func(*App, http.ResponseWriter, *http.Request, httprouter.Params) {
		called = true
	})

	rr := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/models", nil)
	handle(rr, req, nil)

	if !called {
		t.Fatal("handler should run when maas-api URL is ready")
	}
}

func TestWireMaasApiURL_EnablesReadyHandlers(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	maasFakeServer := maas.CreateMaasFakeServer()
	defer maasFakeServer.Close()

	envConfig := config.EnvConfig{MaasApiUrl: ""}
	repos, err := repositories.NewRepositories(logger, nil, envConfig, nil, nil, nil, nil, nil, nil, nil)
	if err != nil {
		t.Fatalf("NewRepositories: %v", err)
	}

	holder := helper.NewMaasApiURLHolder("")
	app := &App{
		config:                envConfig,
		repositories:          repos,
		logger:                logger,
		maasApiURL:            holder,
		tenantDiscoveryConfig: config.EnvConfig{MaasApiInternalUrl: maasFakeServer.URL},
	}

	if app.requireMaasApiReady(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil)) {
		t.Fatal("expected not ready before wire")
	}

	discoveryResult := helper.MaasApiDiscoveryResult{
		MaasApiURL:         maasFakeServer.URL,
		TenantDiscoveryURL: maasFakeServer.URL,
	}
	if err := app.wireMaasApiURL(discoveryResult); err != nil {
		t.Fatalf("wireMaasApiURL: %v", err)
	}

	if !app.requireMaasApiReady(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil)) {
		t.Fatal("expected ready after wire")
	}
	if got, ok := holder.URL(); !ok || got != maasFakeServer.URL {
		t.Fatalf("holder URL = (%q, %v), want %q", got, ok, maasFakeServer.URL)
	}
}

func TestWireMaasApiURLReplacesTenantDiscoveryClient(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	maasFakeServer := maas.CreateMaasFakeServer()
	defer maasFakeServer.Close()

	repos, err := repositories.NewRepositories(logger, nil, config.EnvConfig{}, nil, nil, nil, nil, nil, nil, nil)
	if err != nil {
		t.Fatalf("NewRepositories: %v", err)
	}
	app := &App{
		config:                config.EnvConfig{},
		repositories:          repos,
		logger:                logger,
		maasApiURL:            helper.NewMaasApiURLHolder(""),
		tenantDiscoveryConfig: config.EnvConfig{MaasApiInternalUrl: maasFakeServer.URL},
	}

	if app.getTenantDiscoveryClient() != nil {
		t.Fatal("expected no tenant discovery client before wire")
	}
	discoveryResult := helper.MaasApiDiscoveryResult{
		MaasApiURL:         "https://external-gateway.example.test/maas-api",
		TenantDiscoveryURL: maasFakeServer.URL,
	}
	if err := app.wireMaasApiURL(discoveryResult); err != nil {
		t.Fatalf("wireMaasApiURL: %v", err)
	}

	client := app.getTenantDiscoveryClient()
	if client == nil {
		t.Fatal("expected tenant discovery client after wire")
	}
	response, err := client.GetTenants(context.Background(), "caller-token")
	if err != nil {
		t.Fatalf("GetTenants: %v", err)
	}
	if len(response.Tenants) == 0 {
		t.Fatal("expected tenant discovery response to contain a tenant")
	}
	if _, ok := client.(*tenantdiscovery.MaasTenantDiscoveryAPIClient); !ok {
		t.Fatalf("client type = %T, want *tenantdiscovery.MaasTenantDiscoveryAPIClient", client)
	}
}

func TestNewAppPreservesTenantDiscoveryConfigBeforeDiscovery(t *testing.T) {
	const discoveredURL = "https://discovered-gateway.example.test/maas-api"
	const discoveredInternalURL = "https://maas-api.example.svc.cluster.local:8443"
	const configuredURL = "https://configured-gateway.example.test/maas-api"

	tests := []struct {
		name                  string
		maasAPIURL            string
		wantDiscoveryCalls    int
		wantTenantMaasAPIURL  string
		wantTenantInternalURL string
		wantRuntimeMaasAPIURL string
	}{
		{
			name:                  "discovery succeeds without MAAS API overrides",
			maasAPIURL:            "",
			wantDiscoveryCalls:    1,
			wantTenantMaasAPIURL:  "",
			wantTenantInternalURL: discoveredInternalURL,
			wantRuntimeMaasAPIURL: discoveredURL,
		},
		{
			name:                  "manually configured MAAS API URL bypasses discovery",
			maasAPIURL:            configuredURL,
			wantDiscoveryCalls:    0,
			wantTenantMaasAPIURL:  configuredURL,
			wantTenantInternalURL: "",
			wantRuntimeMaasAPIURL: configuredURL,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			logger := slog.New(slog.NewTextHandler(io.Discard, nil))
			cfg := config.EnvConfig{
				AuthMethod:      config.AuthMethodUser,
				AuthTokenHeader: config.DefaultAuthTokenHeader,
				AuthTokenPrefix: config.DefaultAuthTokenPrefix,
				MaasApiUrl:      test.maasAPIURL,
			}

			discoveryCalls := 0
			var discoveryConfig config.EnvConfig
			var tenantDiscoveryConfig config.EnvConfig
			app, err := newApp(
				cfg,
				logger,
				func(_ context.Context, receivedConfig config.EnvConfig, _ *slog.Logger, _ *x509.CertPool) (helper.MaasApiDiscoveryResult, error) {
					discoveryCalls++
					discoveryConfig = receivedConfig
					return helper.MaasApiDiscoveryResult{
						MaasApiURL:         discoveredURL,
						TenantDiscoveryURL: discoveredInternalURL,
					}, nil
				},
				func(_ context.Context, receivedConfig config.EnvConfig, _ *slog.Logger, _ *x509.CertPool) (tenantdiscovery.APIClient, error) {
					tenantDiscoveryConfig = receivedConfig
					return &fakeTenantDiscoveryClient{}, nil
				},
			)
			if err != nil {
				t.Fatalf("newApp: %v", err)
			}

			if discoveryCalls != test.wantDiscoveryCalls {
				t.Fatalf("discovery calls = %d, want %d", discoveryCalls, test.wantDiscoveryCalls)
			}
			if tenantDiscoveryConfig.MaasApiUrl != test.wantTenantMaasAPIURL {
				t.Fatalf("tenant discovery MaasApiUrl = %q, want %q", tenantDiscoveryConfig.MaasApiUrl, test.wantTenantMaasAPIURL)
			}
			if tenantDiscoveryConfig.MaasApiInternalUrl != test.wantTenantInternalURL {
				t.Fatalf("tenant discovery MaasApiInternalUrl = %q, want %q", tenantDiscoveryConfig.MaasApiInternalUrl, test.wantTenantInternalURL)
			}
			if app.config.MaasApiUrl != test.wantRuntimeMaasAPIURL {
				t.Fatalf("runtime MaasApiUrl = %q, want %q", app.config.MaasApiUrl, test.wantRuntimeMaasAPIURL)
			}
			if test.wantDiscoveryCalls == 1 && discoveryConfig.MaasApiUrl != "" {
				t.Fatalf("discovery MaasApiUrl = %q, want empty pre-discovery value", discoveryConfig.MaasApiUrl)
			}
		})
	}
}

func TestNewAppSkipsTenantDiscoveryInitializationWhenURLDiscoveryFails(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.EnvConfig{
		AuthMethod:      config.AuthMethodUser,
		AuthTokenHeader: config.DefaultAuthTokenHeader,
		AuthTokenPrefix: config.DefaultAuthTokenPrefix,
	}

	tenantDiscoveryCalls := 0
	app, err := newApp(
		cfg,
		logger,
		func(_ context.Context, _ config.EnvConfig, _ *slog.Logger, _ *x509.CertPool) (helper.MaasApiDiscoveryResult, error) {
			return helper.MaasApiDiscoveryResult{}, errors.New("transient DSC lookup failure")
		},
		func(_ context.Context, _ config.EnvConfig, _ *slog.Logger, _ *x509.CertPool) (tenantdiscovery.APIClient, error) {
			tenantDiscoveryCalls++
			return &fakeTenantDiscoveryClient{}, nil
		},
	)
	if err != nil {
		t.Fatalf("newApp: %v", err)
	}
	defer func() { _ = app.Shutdown() }()

	if tenantDiscoveryCalls != 0 {
		t.Fatalf("tenant discovery calls = %d, want 0", tenantDiscoveryCalls)
	}
	if app.getTenantDiscoveryClient() != nil {
		t.Fatal("expected no tenant discovery client after failed URL discovery")
	}
	if app.tenantDiscoveryConfig.MaasApiInternalUrl != "" {
		t.Fatalf("tenant discovery internal URL = %q, want empty", app.tenantDiscoveryConfig.MaasApiInternalUrl)
	}
}

func TestWireTenantDiscoveryURLCreatesAndReplacesTenantCacheClient(t *testing.T) {
	newTenantServer := func(tenantName string) *httptest.Server {
		return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = fmt.Fprintf(w, `{"tenants":[{"name":%q,"gateway":{"name":"gateway","externalUrl":"https://%s.example.test"}}]}`, tenantName, tenantName)
		}))
	}
	firstServer := newTenantServer("tenant-a")
	defer firstServer.Close()
	secondServer := newTenantServer("tenant-b")
	defer secondServer.Close()

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	app := &App{
		config: config.EnvConfig{
			AuthMethod:      config.AuthMethodUser,
			AuthTokenHeader: config.DefaultAuthTokenHeader,
			AuthTokenPrefix: config.DefaultAuthTokenPrefix,
			MockHTTPClient:  true,
		},
		logger:     logger,
		maasApiURL: helper.NewMaasApiURLHolder("https://default.example.test/maas-api"),
	}

	if err := app.wireTenantDiscoveryURL(firstServer.URL); err != nil {
		t.Fatalf("wire first tenant discovery URL: %v", err)
	}
	cache := app.getTenantCache()
	if cache == nil {
		t.Fatal("expected tenant cache to be created during recovery")
	}
	cache.Stop()

	tenant, status, err := cache.Lookup(context.Background(), "tenant-a")
	if err != nil || status != tenantdiscovery.TenantCacheFound {
		t.Fatalf("first lookup status = %v, err = %v; want found, nil", status, err)
	}
	if tenant.Name != "tenant-a" {
		t.Fatalf("first tenant = %q, want tenant-a", tenant.Name)
	}

	if err := app.wireTenantDiscoveryURL(secondServer.URL); err != nil {
		t.Fatalf("wire second tenant discovery URL: %v", err)
	}
	tenant, status, err = cache.Lookup(context.Background(), "tenant-b")
	if err != nil || status != tenantdiscovery.TenantCacheFound {
		t.Fatalf("second lookup status = %v, err = %v; want found, nil", status, err)
	}
	if tenant.Name != "tenant-b" {
		t.Fatalf("second tenant = %q, want tenant-b", tenant.Name)
	}

	if err := app.Shutdown(); err != nil {
		t.Fatalf("Shutdown: %v", err)
	}
}

func TestWireTenantDiscoveryURLPreservesCacheWhenEndpointIsUnchanged(t *testing.T) {
	serverCalls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		serverCalls++
		_, _ = io.WriteString(w, `{"tenants":[{"name":"tenant-a","gateway":{"name":"gateway","externalUrl":"https://tenant-a.example.test"}}]}`)
	}))
	defer server.Close()

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	app := &App{
		config: config.EnvConfig{
			AuthMethod:      config.AuthMethodUser,
			AuthTokenHeader: config.DefaultAuthTokenHeader,
			AuthTokenPrefix: config.DefaultAuthTokenPrefix,
			MockHTTPClient:  true,
		},
		logger:     logger,
		maasApiURL: helper.NewMaasApiURLHolder("https://default.example.test/maas-api"),
	}

	if err := app.wireTenantDiscoveryURL(server.URL); err != nil {
		t.Fatalf("wire first tenant discovery URL: %v", err)
	}
	cache := app.getTenantCache()
	if cache == nil {
		t.Fatal("expected tenant cache to be created during recovery")
	}
	cache.Stop()

	if err := app.wireTenantDiscoveryURL(server.URL); err != nil {
		t.Fatalf("wire same tenant discovery URL: %v", err)
	}
	if app.getTenantCache() != cache {
		t.Fatal("same-endpoint rewiring replaced the tenant cache")
	}

	tenant, status, err := cache.Lookup(context.Background(), "tenant-a")
	if err != nil || status != tenantdiscovery.TenantCacheFound || tenant.Name != "tenant-a" {
		t.Fatalf("lookup status = %v, tenant = %q, err = %v; want found tenant-a", status, tenant.Name, err)
	}
	if serverCalls != 1 {
		t.Fatalf("server calls = %d, want 1", serverCalls)
	}
}

func TestNewAppInitializesTenantDiscoveryWhenExternalGatewayURLIsMissing(t *testing.T) {
	const upstreamBody = `{"tenants":[{"name":"models-as-a-service","gateway":{"name":"maas-default-gateway","externalUrl":""}}]}`
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, upstreamBody)
	}))
	defer server.Close()

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.EnvConfig{
		AuthMethod:      config.AuthMethodUser,
		AuthTokenHeader: config.DefaultAuthTokenHeader,
		AuthTokenPrefix: config.DefaultAuthTokenPrefix,
	}

	app, err := newApp(
		cfg,
		logger,
		func(_ context.Context, _ config.EnvConfig, _ *slog.Logger, _ *x509.CertPool) (helper.MaasApiDiscoveryResult, error) {
			return helper.MaasApiDiscoveryResult{
				TenantDiscoveryURL: server.URL,
			}, errors.New("maas-api /v1/tenants returned empty gateway.externalUrl")
		},
		func(_ context.Context, receivedConfig config.EnvConfig, _ *slog.Logger, rootCAs *x509.CertPool) (tenantdiscovery.APIClient, error) {
			if receivedConfig.MaasApiInternalUrl != server.URL {
				t.Fatalf("tenant discovery internal URL = %q, want %q", receivedConfig.MaasApiInternalUrl, server.URL)
			}
			return tenantdiscovery.NewMaasTenantDiscoveryAPIClient(receivedConfig.MaasApiInternalUrl, rootCAs, false)
		},
	)
	if err != nil {
		t.Fatalf("newApp: %v", err)
	}
	defer func() { _ = app.Shutdown() }()

	client := app.getTenantDiscoveryClient()
	if client == nil {
		t.Fatal("expected tenant discovery client despite missing external gateway URL")
	}
	response, err := client.GetTenants(context.Background(), "caller-token")
	if err != nil {
		t.Fatalf("GetTenants: %v", err)
	}
	if string(response.Data) != upstreamBody {
		t.Fatalf("data = %s, want upstream body", response.Data)
	}
	if len(response.Tenants) != 1 || response.Tenants[0].Gateway.ExternalURL != "" {
		t.Fatalf("unexpected response: %+v", response)
	}
}
