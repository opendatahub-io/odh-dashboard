package tenantdiscovery

import (
	"context"
	"crypto/x509"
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

	client, err := NewMaasTenantDiscoveryAPIClient(server.URL, nil, false)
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

func TestMaasTenantDiscoveryAPIClientAcceptsOptionalExternalURL(t *testing.T) {
	tests := []struct {
		name string
		body string
	}{
		{
			name: "empty external URL",
			body: `{"tenants":[{"name":"tenant-a","gateway":{"name":"gateway-a","externalUrl":""}}]}`,
		},
		{
			name: "omitted external URL",
			body: `{"tenants":[{"name":"tenant-a","gateway":{"name":"gateway-a"}}]}`,
		},
		{
			name: "URI external URL",
			body: `{"tenants":[{"name":"tenant-a","gateway":{"name":"gateway-a","externalUrl":"https://tenant-a.example.test"}}]}`,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, test.body)
			}))
			defer server.Close()

			client, err := NewMaasTenantDiscoveryAPIClient(server.URL, nil, false)
			if err != nil {
				t.Fatalf("NewMaasTenantDiscoveryAPIClient: %v", err)
			}
			response, err := client.GetTenants(context.Background(), "token")
			if err != nil {
				t.Fatalf("GetTenants: %v", err)
			}
			if len(response.Tenants) != 1 || response.Tenants[0].Name != "tenant-a" {
				t.Fatalf("unexpected response: %+v", response)
			}
			if string(response.Data) != test.body {
				t.Fatalf("data = %s, want upstream body", response.Data)
			}
		})
	}
}

func TestMaasTenantDiscoveryAPIClientGetTenantsEmptyArray(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"tenants":[]}`)
	}))
	defer server.Close()

	client, err := NewMaasTenantDiscoveryAPIClient(server.URL, nil, false)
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
	client, err := NewMaasTenantDiscoveryAPIClient("https://maas-api.example.test", nil, false)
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

func TestMaasTenantDiscoveryAPIClientAllowsDevelopmentTLSBypass(t *testing.T) {
	client, err := NewMaasTenantDiscoveryAPIClient("https://maas-api.example.test", nil, true)
	if err != nil {
		t.Fatalf("NewMaasTenantDiscoveryAPIClient: %v", err)
	}

	transport, ok := client.httpClient.Transport.(*http.Transport)
	if !ok {
		t.Fatalf("transport type = %T, want *http.Transport", client.httpClient.Transport)
	}
	if !transport.TLSClientConfig.InsecureSkipVerify {
		t.Fatal("InsecureSkipVerify = false, want true for development mode")
	}
}

func TestMaasTenantDiscoveryAPIClientErrorDoesNotExposeUpstreamBody(t *testing.T) {
	const sensitiveMarker = "upstream-secret-marker"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, sensitiveMarker, http.StatusServiceUnavailable)
	}))
	defer server.Close()

	client, err := NewMaasTenantDiscoveryAPIClient(server.URL, nil, false)
	if err != nil {
		t.Fatalf("NewMaasTenantDiscoveryAPIClient: %v", err)
	}

	_, err = client.GetTenants(context.Background(), "token")
	if err == nil {
		t.Fatal("expected upstream error")
	}
	if strings.Contains(err.Error(), sensitiveMarker) {
		t.Fatalf("error %q exposed upstream response body", err)
	}
	if !strings.Contains(err.Error(), "503") {
		t.Fatalf("error %q should include upstream status", err)
	}
}

func TestMaasTenantDiscoveryAPIClientProxyFromEnvironmentOnlyInE2E(t *testing.T) {
	t.Setenv("E2E_USE_PROXY_FROM_ENV", "")
	client, err := NewMaasTenantDiscoveryAPIClient("https://maas-api.example.test", nil, false)
	if err != nil {
		t.Fatalf("NewMaasTenantDiscoveryAPIClient: %v", err)
	}
	transport, ok := client.httpClient.Transport.(*http.Transport)
	if !ok {
		t.Fatalf("transport type = %T, want *http.Transport", client.httpClient.Transport)
	}
	if transport.Proxy != nil {
		t.Fatal("Proxy is configured outside the E2E opt-in")
	}

	t.Setenv("E2E_USE_PROXY_FROM_ENV", "true")
	client, err = NewMaasTenantDiscoveryAPIClient("https://maas-api.example.test", nil, false)
	if err != nil {
		t.Fatalf("NewMaasTenantDiscoveryAPIClient: %v", err)
	}
	transport, ok = client.httpClient.Transport.(*http.Transport)
	if !ok {
		t.Fatalf("transport type = %T, want *http.Transport", client.httpClient.Transport)
	}
	if transport.Proxy == nil {
		t.Fatal("Proxy is nil after the E2E opt-in")
	}
}

func TestMaasTenantDiscoveryAPIClientRejectsRedirects(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Redirect(w, httptest.NewRequest(http.MethodGet, "/", nil), "https://maas-api.example.test:9443/v1/tenants", http.StatusFound)
	}))
	defer server.Close()

	rootCAs := x509.NewCertPool()
	rootCAs.AddCert(server.Certificate())
	client, err := NewMaasTenantDiscoveryAPIClient(server.URL, rootCAs, false)
	if err != nil {
		t.Fatalf("NewMaasTenantDiscoveryAPIClient: %v", err)
	}

	_, err = client.GetTenants(context.Background(), "token")
	if err == nil || !strings.Contains(err.Error(), "redirects are not allowed") {
		t.Fatalf("error = %v, want redirect rejection", err)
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
			name:      "non-loopback HTTP base URL",
			baseURL:   "http://maas-api.example.test:8443",
			wantError: "HTTP tenant discovery is only allowed on loopback hosts",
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
			name:      "null tenant",
			baseURL:   "placeholder",
			token:     "token",
			handler:   func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, `{"tenants":[null]}`) },
			wantError: "tenant must be a JSON object",
		},
		{
			name:    "missing tenant name",
			baseURL: "placeholder",
			token:   "token",
			handler: func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, `{"tenants":[{"gateway":{"name":"gateway-a"}}]}`)
			},
			wantError: "tenant name is empty",
		},
		{
			name:    "missing gateway",
			baseURL: "placeholder",
			token:   "token",
			handler: func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, `{"tenants":[{"name":"tenant-a"}]}`)
			},
			wantError: "tenant \"tenant-a\" is missing gateway",
		},
		{
			name:    "null gateway",
			baseURL: "placeholder",
			token:   "token",
			handler: func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, `{"tenants":[{"name":"tenant-a","gateway":null}]}`)
			},
			wantError: "tenant \"tenant-a\" is missing gateway",
		},
		{
			name:    "missing gateway name",
			baseURL: "placeholder",
			token:   "token",
			handler: func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, `{"tenants":[{"name":"tenant-a","gateway":{}}]}`)
			},
			wantError: "tenant \"tenant-a\" gateway name is empty",
		},
		{
			name:    "null gateway external URL",
			baseURL: "placeholder",
			token:   "token",
			handler: func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, `{"tenants":[{"name":"tenant-a","gateway":{"name":"gateway-a","externalUrl":null}}]}`)
			},
			wantError: "gateway externalUrl must be a string",
		},
		{
			name:    "null gateway namespace",
			baseURL: "placeholder",
			token:   "token",
			handler: func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, `{"tenants":[{"name":"tenant-a","gateway":{"name":"gateway-a","namespace":null}}]}`)
			},
			wantError: "gateway namespace must be a string",
		},
		{
			name:    "null gateway protocol",
			baseURL: "placeholder",
			token:   "token",
			handler: func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, `{"tenants":[{"name":"tenant-a","gateway":{"name":"gateway-a","protocol":null}}]}`)
			},
			wantError: "gateway protocol must be a string",
		},
		{
			name:    "null gateway port",
			baseURL: "placeholder",
			token:   "token",
			handler: func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, `{"tenants":[{"name":"tenant-a","gateway":{"name":"gateway-a","port":null}}]}`)
			},
			wantError: "gateway port must be an integer",
		},
		{
			name:    "numeric gateway external URL",
			baseURL: "placeholder",
			token:   "token",
			handler: func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, `{"tenants":[{"name":"tenant-a","gateway":{"name":"gateway-a","externalUrl":443}}]}`)
			},
			wantError: "cannot unmarshal number",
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
		{
			name:    "gateway external URL without hostname",
			baseURL: "placeholder",
			token:   "token",
			handler: func(w http.ResponseWriter, _ *http.Request) {
				_, _ = io.WriteString(w, `{"tenants":[{"name":"tenant-a","gateway":{"name":"gateway-a","externalUrl":"https://:443"}}]}`)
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
