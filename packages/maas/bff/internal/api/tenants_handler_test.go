package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas/tenantdiscovery"
)

type fakeTenantDiscoveryClient struct {
	response    tenantdiscovery.TenantDiscoveryResponse
	err         error
	bearerToken string
	calls       int
}

func (client *fakeTenantDiscoveryClient) GetTenants(_ context.Context, bearerToken string) (tenantdiscovery.TenantDiscoveryResponse, error) {
	client.calls++
	client.bearerToken = bearerToken
	return client.response, client.err
}

func TestGetTenantsHandlerForwardsCallerTokenWithoutCaching(t *testing.T) {
	const callerToken = "caller-token"
	const upstreamBody = `{"metadata":"preserve-me","tenants":[{"id":"tenant-id","name":"models-as-a-service","namespace":"tenant-namespace","default":true,"gateway":{"name":"maas-default-gateway","externalUrl":"https://maas.example.test"}},{"id":"tenant-id-2","name":"non-default-tenant","gateway":{"name":"gateway-b"}}]}`
	requests := 0

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		requests++
		if request.URL.Path != "/v1/tenants" {
			t.Errorf("upstream path = %q, want /v1/tenants", request.URL.Path)
		}
		if got := request.Header.Get("Authorization"); got != "Bearer "+callerToken {
			t.Errorf("upstream Authorization = %q, want caller token", got)
		}
		_, _ = io.WriteString(w, upstreamBody)
	}))
	defer upstream.Close()

	discoveryClient, err := tenantdiscovery.NewMaasTenantDiscoveryAPIClient(upstream.URL, nil, false)
	if err != nil {
		t.Fatalf("NewMaasTenantDiscoveryAPIClient: %v", err)
	}
	app := &App{
		logger:                slog.New(slog.NewTextHandler(io.Discard, nil)),
		tenantDiscoveryClient: discoveryClient,
	}

	for range 2 {
		request := httptest.NewRequest(http.MethodGet, "/api/v1/tenants", nil)
		request = request.WithContext(context.WithValue(request.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: callerToken}))
		recorder := httptest.NewRecorder()

		GetTenantsHandler(app, recorder, request, nil)

		if recorder.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200; body = %s", recorder.Code, recorder.Body.String())
		}
		if got := recorder.Header().Get("Cache-Control"); got != "no-store" {
			t.Fatalf("Cache-Control = %q, want no-store", got)
		}
		var response struct {
			Data json.RawMessage `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		var got any
		if err := json.Unmarshal(response.Data, &got); err != nil {
			t.Fatalf("decode data: %v", err)
		}
		var want any
		if err := json.Unmarshal([]byte(upstreamBody), &want); err != nil {
			t.Fatalf("decode upstream body: %v", err)
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("data = %s, want upstream fields", response.Data)
		}
	}

	if requests != 2 {
		t.Fatalf("upstream requests = %d, want 2", requests)
	}
}

func TestGetTenantsHandlerDoesNotLogUpstreamResponseBody(t *testing.T) {
	const sensitiveMarker = "upstream-secret-marker"
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, sensitiveMarker, http.StatusServiceUnavailable)
	}))
	defer upstream.Close()

	discoveryClient, err := tenantdiscovery.NewMaasTenantDiscoveryAPIClient(upstream.URL, nil, false)
	if err != nil {
		t.Fatalf("NewMaasTenantDiscoveryAPIClient: %v", err)
	}
	var logs bytes.Buffer
	app := &App{
		logger:                slog.New(slog.NewTextHandler(&logs, nil)),
		tenantDiscoveryClient: discoveryClient,
	}
	request := httptest.NewRequest(http.MethodGet, "/api/v1/tenants", nil)
	request = request.WithContext(context.WithValue(request.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "caller-token"}))
	recorder := httptest.NewRecorder()

	GetTenantsHandler(app, recorder, request, nil)

	if recorder.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want %d; body = %s", recorder.Code, http.StatusServiceUnavailable, recorder.Body.String())
	}
	if strings.Contains(logs.String(), sensitiveMarker) {
		t.Fatalf("logs exposed upstream response body: %s", logs.String())
	}
}

func TestGetTenantsHandlerResponseContract(t *testing.T) {
	tests := []struct {
		name       string
		body       string
		wantStatus int
		wantBody   string
	}{
		{
			name:       "valid empty tenant list",
			body:       `{"tenants":[]}`,
			wantStatus: http.StatusOK,
			wantBody:   `{"data":{"tenants":[]}}`,
		},
		{
			name:       "missing tenant list",
			body:       `{}`,
			wantStatus: http.StatusBadGateway,
			wantBody:   `{"error":{"code":"tenant_discovery_malformed","message":"Tenant discovery returned an invalid tenant response"}}`,
		},
		{
			name:       "null tenant list",
			body:       `{"tenants":null}`,
			wantStatus: http.StatusBadGateway,
			wantBody:   `{"error":{"code":"tenant_discovery_malformed","message":"Tenant discovery returned an invalid tenant response"}}`,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, test.body)
			}))
			defer upstream.Close()

			discoveryClient, err := tenantdiscovery.NewMaasTenantDiscoveryAPIClient(upstream.URL, nil, false)
			if err != nil {
				t.Fatalf("NewMaasTenantDiscoveryAPIClient: %v", err)
			}
			app := &App{
				logger:                slog.New(slog.NewTextHandler(io.Discard, nil)),
				tenantDiscoveryClient: discoveryClient,
			}
			request := httptest.NewRequest(http.MethodGet, "/api/v1/tenants", nil)
			request = request.WithContext(context.WithValue(request.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "caller-token"}))
			recorder := httptest.NewRecorder()

			GetTenantsHandler(app, recorder, request, nil)

			if recorder.Code != test.wantStatus {
				t.Fatalf("status = %d, want %d; body = %s", recorder.Code, test.wantStatus, recorder.Body.String())
			}
			var got any
			if err := json.Unmarshal(recorder.Body.Bytes(), &got); err != nil {
				t.Fatalf("decode response: %v", err)
			}
			var want any
			if err := json.Unmarshal([]byte(test.wantBody), &want); err != nil {
				t.Fatalf("decode expected response: %v", err)
			}
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("response = %s, want %s", recorder.Body.String(), test.wantBody)
			}
		})
	}
}

func TestGetTenantsHandlerErrorContract(t *testing.T) {
	tests := []struct {
		name       string
		client     tenantdiscovery.APIClient
		identity   *kubernetes.RequestIdentity
		wantStatus int
		wantCode   string
	}{
		{
			name:       "missing caller token",
			client:     &fakeTenantDiscoveryClient{},
			wantStatus: http.StatusUnauthorized,
			wantCode:   "tenant_unauthorized",
		},
		{
			name:       "discovery client unavailable",
			client:     nil,
			identity:   &kubernetes.RequestIdentity{Token: "caller-token"},
			wantStatus: http.StatusServiceUnavailable,
			wantCode:   "tenant_discovery_unavailable",
		},
		{
			name: "upstream unauthorized",
			client: &fakeTenantDiscoveryClient{
				err: &tenantdiscovery.UpstreamError{StatusCode: http.StatusUnauthorized},
			},
			identity:   &kubernetes.RequestIdentity{Token: "caller-token"},
			wantStatus: http.StatusUnauthorized,
			wantCode:   "tenant_unauthorized",
		},
		{
			name: "upstream forbidden",
			client: &fakeTenantDiscoveryClient{
				err: &tenantdiscovery.UpstreamError{StatusCode: http.StatusForbidden},
			},
			identity:   &kubernetes.RequestIdentity{Token: "caller-token"},
			wantStatus: http.StatusForbidden,
			wantCode:   "tenant_discovery_forbidden",
		},
		{
			name: "upstream unavailable",
			client: &fakeTenantDiscoveryClient{
				err: &tenantdiscovery.UpstreamError{StatusCode: http.StatusServiceUnavailable},
			},
			identity:   &kubernetes.RequestIdentity{Token: "caller-token"},
			wantStatus: http.StatusServiceUnavailable,
			wantCode:   "tenant_discovery_unavailable",
		},
		{
			name: "malformed response",
			client: &fakeTenantDiscoveryClient{
				err: &tenantdiscovery.MalformedResponseError{Err: errors.New("invalid route host")},
			},
			identity:   &kubernetes.RequestIdentity{Token: "caller-token"},
			wantStatus: http.StatusBadGateway,
			wantCode:   "tenant_discovery_malformed",
		},
		{
			name: "network failure",
			client: &fakeTenantDiscoveryClient{
				err: errors.New("connection timed out"),
			},
			identity:   &kubernetes.RequestIdentity{Token: "caller-token"},
			wantStatus: http.StatusServiceUnavailable,
			wantCode:   "tenant_discovery_unavailable",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			app := &App{
				logger:                slog.New(slog.NewTextHandler(io.Discard, nil)),
				tenantDiscoveryClient: test.client,
			}
			request := httptest.NewRequest(http.MethodGet, "/api/v1/tenants", nil)
			if test.identity != nil {
				request = request.WithContext(context.WithValue(request.Context(), constants.RequestIdentityKey, test.identity))
			}
			recorder := httptest.NewRecorder()

			GetTenantsHandler(app, recorder, request, nil)

			if recorder.Code != test.wantStatus {
				t.Fatalf("status = %d, want %d; body = %s", recorder.Code, test.wantStatus, recorder.Body.String())
			}
			var response HTTPError
			if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
				t.Fatalf("decode error response: %v", err)
			}
			if response.Error.Code != test.wantCode {
				t.Fatalf("error code = %q, want %q", response.Error.Code, test.wantCode)
			}
			if got := recorder.Header().Get("Cache-Control"); got != "no-store" {
				t.Fatalf("Cache-Control = %q, want no-store", got)
			}
		})
	}
}
