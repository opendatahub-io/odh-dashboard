package tenantdiscovery

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

func TestMaasTenantDiscoveryAPIClientGetTenants(t *testing.T) {
	const bearerToken = "test-bearer-token"

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		if request.URL.Path != "/v1/tenants" {
			t.Errorf("path = %q, want /v1/tenants", request.URL.Path)
		}
		if got := request.Header.Get("Authorization"); got != "Bearer "+bearerToken {
			t.Errorf("Authorization = %q", got)
		}
		if got := request.Header.Get("Accept"); got != "application/json" {
			t.Errorf("Accept = %q", got)
		}
		_ = json.NewEncoder(w).Encode(models.TenantsResponse{
			Tenants: []models.TenantInfo{{
				Name: "models-as-a-service",
				Gateway: models.GatewayMetadata{
					Name:        "maas-default-gateway",
					ExternalURL: "https://maas.example.test",
				},
			}},
		})
	}))
	defer server.Close()

	client, err := NewMaasTenantDiscoveryAPIClient(server.URL, nil, false)
	if err != nil {
		t.Fatalf("NewMaasTenantDiscoveryAPIClient: %v", err)
	}

	response, err := client.GetTenants(context.Background(), bearerToken)
	if err != nil {
		t.Fatalf("GetTenants: %v", err)
	}
	if len(response.Tenants) != 1 || response.Tenants[0].Name != "models-as-a-service" {
		t.Fatalf("unexpected response: %+v", response)
	}
}

func TestMaasTenantDiscoveryAPIClientGetTenantsErrors(t *testing.T) {
	tests := []struct {
		name      string
		baseURL   string
		token     string
		handler   http.HandlerFunc
		wantError string
	}{
		{
			name:      "missing base URL scheme",
			baseURL:   "maas-api.redhat-ai-gateway-infra.svc.cluster.local:8443",
			wantError: "missing scheme or host",
		},
		{
			name:      "empty bearer token",
			baseURL:   "https://maas-api.example.test",
			wantError: "bearer token is empty",
		},
		{
			name:    "upstream error status",
			baseURL: "placeholder",
			token:   "token",
			handler: func(w http.ResponseWriter, _ *http.Request) {
				http.Error(w, "unavailable", http.StatusServiceUnavailable)
			},
			wantError: "returned 503",
		},
		{
			name:      "malformed response",
			baseURL:   "placeholder",
			token:     "token",
			handler:   func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("not-json")) },
			wantError: "invalid maas-api",
		},
		{
			name:    "invalid route host",
			baseURL: "placeholder",
			token:   "token",
			handler: func(w http.ResponseWriter, _ *http.Request) {
				_ = json.NewEncoder(w).Encode(models.TenantsResponse{
					Tenants: []models.TenantInfo{{
						Name:    "models-as-a-service",
						Gateway: models.GatewayMetadata{Name: "maas-default-gateway", ExternalURL: "not-a-url"},
					}},
				})
			},
			wantError: "invalid gateway externalUrl",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			baseURL := test.baseURL
			if test.handler != nil {
				server := httptest.NewServer(test.handler)
				defer server.Close()
				baseURL = server.URL
			}

			client, err := NewMaasTenantDiscoveryAPIClient(baseURL, nil, false)
			if err != nil {
				if !strings.Contains(err.Error(), test.wantError) {
					t.Fatalf("constructor error = %q, want %q", err, test.wantError)
				}
				return
			}

			_, err = client.GetTenants(context.Background(), test.token)
			if err == nil {
				t.Fatal("expected error")
			}
			if !strings.Contains(err.Error(), test.wantError) {
				t.Fatalf("error = %q, want %q", err, test.wantError)
			}
		})
	}
}
