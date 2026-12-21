package tenantdiscovery

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

func TestMaasTenantDiscoveryAPIClientGetTenants(t *testing.T) {
	const bearerToken = "test-bearer-token"
	const upstreamBody = `{"metadata":"preserve-me","tenants":[{"id":"tenant-id","name":"tenant-a","namespace":"tenant-a-ns","default":true,"gateway":{"name":"gateway-a","externalUrl":"https://tenant-a.example.test"}},{"id":"tenant-id-2","name":"tenant-b","gateway":{"name":"gateway-b"}}]}`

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
		_, _ = io.WriteString(w, upstreamBody)
	}))
	defer server.Close()

	client, err := NewMaasTenantDiscoveryAPIClient(server.URL, nil)
	if err != nil {
		t.Fatalf("NewMaasTenantDiscoveryAPIClient: %v", err)
	}

	response, err := client.GetTenants(context.Background(), bearerToken)
	if err != nil {
		t.Fatalf("GetTenants: %v", err)
	}
	if string(response.Data) != upstreamBody {
		t.Fatalf("data = %s, want upstream body", response.Data)
	}
	if len(response.Tenants) != 2 || response.Tenants[0].Name != "tenant-a" || response.Tenants[1].Name != "tenant-b" {
		t.Fatalf("unexpected response: %+v", response)
	}
}

func TestMaasTenantDiscoveryAPIClientGetTenantsEmptyArray(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"tenants":[]}`)
	}))
	defer server.Close()

	client, err := NewMaasTenantDiscoveryAPIClient(server.URL, nil)
	if err != nil {
		t.Fatalf("NewMaasTenantDiscoveryAPIClient: %v", err)
	}

	response, err := client.GetTenants(context.Background(), "token")
	if err != nil {
		t.Fatalf("GetTenants: %v", err)
	}
	if response.Tenants == nil || len(response.Tenants) != 0 {
		t.Fatalf("tenants = %#v, want non-nil empty slice", response.Tenants)
	}
}

func TestMaasTenantDiscoveryAPIClientDisablesTLSBypass(t *testing.T) {
	client, err := NewMaasTenantDiscoveryAPIClient("https://maas-api.example.test", nil)
	if err != nil {
		t.Fatalf("NewMaasTenantDiscoveryAPIClient: %v", err)
	}

	transport, ok := client.httpClient.Transport.(*http.Transport)
	if !ok {
		t.Fatalf("transport type = %T, want *http.Transport", client.httpClient.Transport)
	}
	if transport.TLSClientConfig.InsecureSkipVerify {
		t.Fatal("InsecureSkipVerify = true, want false")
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
			name:      "null response",
			baseURL:   "placeholder",
			token:     "token",
			handler:   func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "null") },
			wantError: "tenant response must be a JSON object",
		},
		{
			name:      "missing tenants",
			baseURL:   "placeholder",
			token:     "token",
			handler:   func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, `{}`) },
			wantError: "tenant response is missing the tenants field",
		},
		{
			name:      "null tenants",
			baseURL:   "placeholder",
			token:     "token",
			handler:   func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, `{"tenants":null}`) },
			wantError: "tenants must be a JSON array",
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

			client, err := NewMaasTenantDiscoveryAPIClient(baseURL, nil)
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
