package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas/tenantdiscovery"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

type fakeTenantDiscoveryClient struct {
	response    models.TenantsResponse
	err         error
	bearerToken string
	calls       int
}

func (client *fakeTenantDiscoveryClient) GetTenants(_ context.Context, bearerToken string) (models.TenantsResponse, error) {
	client.calls++
	client.bearerToken = bearerToken
	return client.response, client.err
}

func TestGetTenantsHandlerForwardsCallerTokenWithoutCaching(t *testing.T) {
	const callerToken = "caller-token"
	requests := 0

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		requests++
		if request.URL.Path != "/v1/tenants" {
			t.Errorf("upstream path = %q, want /v1/tenants", request.URL.Path)
		}
		if got := request.Header.Get("Authorization"); got != "Bearer "+callerToken {
			t.Errorf("upstream Authorization = %q, want caller token", got)
		}
		_, _ = io.WriteString(w, `{"tenants":[{"name":"models-as-a-service","gateway":{"name":"maas-default-gateway","namespace":"openshift-ingress","protocol":"https","externalUrl":"https://maas.example.test","port":443}}]}`)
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
		var response Envelope[models.TenantsResponse, None]
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if len(response.Data.Tenants) != 1 || response.Data.Tenants[0].Name != "models-as-a-service" {
			t.Fatalf("unexpected tenant list: %+v", response.Data)
		}
	}

	if requests != 2 {
		t.Fatalf("upstream requests = %d, want 2", requests)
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
		})
	}
}
