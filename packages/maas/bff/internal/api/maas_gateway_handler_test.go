package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	helper "github.com/opendatahub-io/maas-library/bff/internal/helpers"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas/tenantdiscovery"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
	"github.com/opendatahub-io/maas-library/bff/internal/repositories"
)

func newGatewayTestTenantCache(tenants []models.TenantInfo, startupErr error) (*tenantdiscovery.TenantCache, *fakeTenantDiscoveryClient) {
	discoveryClient := &fakeTenantDiscoveryClient{
		response: tenantdiscovery.TenantDiscoveryResponse{Tenants: tenants},
		err:      startupErr,
	}
	cache := tenantdiscovery.NewTenantCache(
		discoveryClient,
		func() (string, error) { return "sa-token", nil },
		slog.New(slog.NewTextHandler(io.Discard, nil)),
	)
	cache.Start(context.Background(), tenantdiscovery.StartupTenantFetch{
		Attempted: true,
		Tenants:   tenants,
		Err:       startupErr,
	})
	return cache, discoveryClient
}

func TestGetMaaSGatewayURLHandler(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("returns the discovered external MaaS API URL", func(t *testing.T) {
		cache, discoveryClient := newGatewayTestTenantCache(nil, nil)
		defer cache.Stop()
		app := &App{
			logger:      logger,
			maasApiURL:  helper.NewMaasApiURLHolder("https://maas.apps.example.com/maas-api"),
			tenantCache: cache,
		}
		rr := httptest.NewRecorder()

		GetMaaSGatewayURLHandler(app, rr, httptest.NewRequest(http.MethodGet, "/api/v1/gateway-url", nil), nil)

		if rr.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d", rr.Code, http.StatusOK)
		}
		var response struct {
			Data struct {
				URL string `json:"url"`
			} `json:"data"`
		}
		if err := json.NewDecoder(rr.Body).Decode(&response); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if response.Data.URL != "https://maas.apps.example.com/maas-api" {
			t.Fatalf("url = %q", response.Data.URL)
		}
		if discoveryClient.calls != 0 {
			t.Fatalf("discovery calls = %d, want 0", discoveryClient.calls)
		}
	})

	t.Run("returns a tenant-specific URL from the shared cache", func(t *testing.T) {
		cache, discoveryClient := newGatewayTestTenantCache([]models.TenantInfo{{
			Name: "Models-As-A-Service",
			Gateway: models.GatewayMetadata{
				Name:        "tenant-gateway",
				ExternalURL: "https://tenant-maas.apps.example.com",
			},
		}}, nil)
		defer cache.Stop()
		app := &App{
			logger:      logger,
			maasApiURL:  helper.NewMaasApiURLHolder("https://default.apps.example.com/maas-api"),
			tenantCache: cache,
		}
		request := httptest.NewRequest(http.MethodGet, "/api/v1/gateway-url", nil)
		request.Header.Set("x-maas-tenant", "  models-as-a-service  ")
		rr := httptest.NewRecorder()

		GetMaaSGatewayURLHandler(app, rr, request, nil)

		if rr.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d; body = %s", rr.Code, http.StatusOK, rr.Body.String())
		}
		var response struct {
			Data struct {
				URL string `json:"url"`
			} `json:"data"`
		}
		if err := json.NewDecoder(rr.Body).Decode(&response); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if response.Data.URL != "https://tenant-maas.apps.example.com/maas-api" {
			t.Fatalf("url = %q", response.Data.URL)
		}
		if discoveryClient.calls != 0 {
			t.Fatalf("discovery calls = %d, want 0", discoveryClient.calls)
		}
	})

	t.Run("returns not found for an unknown tenant", func(t *testing.T) {
		cache, discoveryClient := newGatewayTestTenantCache([]models.TenantInfo{{
			Name:    "known-tenant",
			Gateway: models.GatewayMetadata{Name: "gateway", ExternalURL: "https://known.example.com"},
		}}, nil)
		defer cache.Stop()
		app := &App{
			logger:      logger,
			maasApiURL:  helper.NewMaasApiURLHolder("https://default.apps.example.com/maas-api"),
			tenantCache: cache,
		}
		request := httptest.NewRequest(http.MethodGet, "/api/v1/gateway-url", nil)
		request.Header.Set("x-maas-tenant", "unknown-tenant")
		rr := httptest.NewRecorder()

		GetMaaSGatewayURLHandler(app, rr, request, nil)

		if rr.Code != http.StatusNotFound {
			t.Fatalf("status = %d, want %d; body = %s", rr.Code, http.StatusNotFound, rr.Body.String())
		}
		var response HTTPError
		if err := json.NewDecoder(rr.Body).Decode(&response); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if response.Error.Code != "tenant_not_found" {
			t.Fatalf("code = %q, want tenant_not_found", response.Error.Code)
		}
		if discoveryClient.calls != 1 {
			t.Fatalf("discovery calls = %d, want 1", discoveryClient.calls)
		}
	})

	t.Run("rejects duplicate and empty tenant headers", func(t *testing.T) {
		cache, discoveryClient := newGatewayTestTenantCache(nil, nil)
		defer cache.Stop()
		app := &App{
			logger:      logger,
			maasApiURL:  helper.NewMaasApiURLHolder("https://default.apps.example.com/maas-api"),
			tenantCache: cache,
		}

		tests := []struct {
			name   string
			values []string
		}{
			{name: "duplicate", values: []string{"tenant-a", "tenant-b"}},
			{name: "empty", values: []string{"   "}},
			{name: "invalid format", values: []string{"tenant_a"}},
			{name: "too long", values: []string{strings.Repeat("a", 254)}},
		}
		for _, test := range tests {
			t.Run(test.name, func(t *testing.T) {
				request := httptest.NewRequest(http.MethodGet, "/api/v1/gateway-url", nil)
				for _, value := range test.values {
					request.Header.Add("x-maas-tenant", value)
				}
				rr := httptest.NewRecorder()

				GetMaaSGatewayURLHandler(app, rr, request, nil)

				if rr.Code != http.StatusBadRequest {
					t.Fatalf("status = %d, want %d; body = %s", rr.Code, http.StatusBadRequest, rr.Body.String())
				}
				var response HTTPError
				if err := json.NewDecoder(rr.Body).Decode(&response); err != nil {
					t.Fatalf("decode response: %v", err)
				}
				if response.Error.Code != "tenant_header_invalid" {
					t.Fatalf("code = %q, want tenant_header_invalid", response.Error.Code)
				}
			})
		}
		if discoveryClient.calls != 0 {
			t.Fatalf("discovery calls = %d, want 0", discoveryClient.calls)
		}
	})

	t.Run("returns conflict when a cached tenant has no route host", func(t *testing.T) {
		cache, _ := newGatewayTestTenantCache([]models.TenantInfo{{
			Name:    "tenant-without-route",
			Gateway: models.GatewayMetadata{Name: "gateway"},
		}}, nil)
		defer cache.Stop()
		app := &App{
			logger:      logger,
			maasApiURL:  helper.NewMaasApiURLHolder("https://default.apps.example.com/maas-api"),
			tenantCache: cache,
		}
		request := httptest.NewRequest(http.MethodGet, "/api/v1/gateway-url", nil)
		request.Header.Set("x-maas-tenant", "tenant-without-route")
		rr := httptest.NewRecorder()

		GetMaaSGatewayURLHandler(app, rr, request, nil)

		if rr.Code != http.StatusConflict {
			t.Fatalf("status = %d, want %d; body = %s", rr.Code, http.StatusConflict, rr.Body.String())
		}
	})

	t.Run("returns service unavailable when the cache cannot confirm a tenant", func(t *testing.T) {
		cache, _ := newGatewayTestTenantCache(nil, errors.New("discovery unavailable"))
		defer cache.Stop()
		app := &App{
			logger:      logger,
			maasApiURL:  helper.NewMaasApiURLHolder("https://default.apps.example.com/maas-api"),
			tenantCache: cache,
		}
		request := httptest.NewRequest(http.MethodGet, "/api/v1/gateway-url", nil)
		request.Header.Set("x-maas-tenant", "tenant-a")
		rr := httptest.NewRecorder()

		GetMaaSGatewayURLHandler(app, rr, request, nil)

		if rr.Code != http.StatusServiceUnavailable {
			t.Fatalf("status = %d, want %d; body = %s", rr.Code, http.StatusServiceUnavailable, rr.Body.String())
		}
		var response HTTPError
		if err := json.NewDecoder(rr.Body).Decode(&response); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if response.Error.Code != "tenant_lookup_unavailable" {
			t.Fatalf("code = %q, want tenant_lookup_unavailable", response.Error.Code)
		}
	})

	t.Run("returns service unavailable when a tenant cache is not initialized", func(t *testing.T) {
		app := &App{
			logger:     logger,
			maasApiURL: helper.NewMaasApiURLHolder("https://default.apps.example.com/maas-api"),
		}
		request := httptest.NewRequest(http.MethodGet, "/api/v1/gateway-url", nil)
		request.Header.Set("x-maas-tenant", "tenant-a")
		rr := httptest.NewRecorder()

		GetMaaSGatewayURLHandler(app, rr, request, nil)

		if rr.Code != http.StatusServiceUnavailable {
			t.Fatalf("status = %d, want %d; body = %s", rr.Code, http.StatusServiceUnavailable, rr.Body.String())
		}
		var response HTTPError
		if err := json.NewDecoder(rr.Body).Decode(&response); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if response.Error.Code != "tenant_lookup_unavailable" {
			t.Fatalf("code = %q, want tenant_lookup_unavailable", response.Error.Code)
		}
	})

	t.Run("returns service unavailable while discovery is in progress", func(t *testing.T) {
		app := &App{logger: logger, maasApiURL: helper.NewMaasApiURLHolder("")}
		rr := httptest.NewRecorder()

		GetMaaSGatewayURLHandler(app, rr, httptest.NewRequest(http.MethodGet, "/api/v1/gateway-url", nil), nil)

		if rr.Code != http.StatusServiceUnavailable {
			t.Fatalf("status = %d, want %d", rr.Code, http.StatusServiceUnavailable)
		}
	})
}

func TestSelectedTenantUsesFakeMaaSAPIInMockMode(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	fakeServer := maas.CreateMaasFakeServer()
	defer fakeServer.Close()
	cfg := config.EnvConfig{MockHTTPClient: true, MaasApiUrl: fakeServer.URL}
	repos, err := repositories.NewRepositories(logger, nil, cfg, nil, nil, nil, nil, nil, nil, nil)
	if err != nil {
		t.Fatalf("NewRepositories: %v", err)
	}
	discoveryClient, err := tenantdiscovery.NewMaasTenantDiscoveryAPIClient(fakeServer.URL, nil, false)
	if err != nil {
		t.Fatalf("NewMaasTenantDiscoveryAPIClient: %v", err)
	}
	cache := tenantdiscovery.NewTenantCache(discoveryClient, tenantBearerTokenProvider(cfg), logger)
	cache.Start(context.Background(), tenantdiscovery.StartupTenantFetch{})
	defer cache.Stop()
	app := &App{config: cfg, logger: logger, repositories: repos, tenantCache: cache}

	for path, handler := range map[string]AppHandler{
		constants.WhoAmIPath: GetWhoAmIHandler,
		"/api/v1/models":     ListModelsHandler,
	} {
		for tenant, wantStatus := range map[string]int{
			"models-as-a-service": http.StatusOK,
			"research-tenant":     http.StatusOK,
			"unknown-tenant":      http.StatusNotFound,
		} {
			t.Run(path+" "+tenant, func(t *testing.T) {
				request := httptest.NewRequest(http.MethodGet, path, nil)
				request.Header.Set(constants.MaaSTenantHeader, tenant)
				rr := httptest.NewRecorder()
				handlerWithMaasApi(app, handler)(rr, request, nil)
				if rr.Code != wantStatus {
					t.Fatalf("status = %d, want %d; body = %s", rr.Code, wantStatus, rr.Body.String())
				}
				if wantStatus == http.StatusNotFound && !strings.Contains(rr.Body.String(), `"tenant_not_found"`) {
					t.Fatalf("body = %s, want code tenant_not_found", rr.Body.String())
				}
			})
		}
	}
}
