package helper

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	dynamicfake "k8s.io/client-go/dynamic/fake"
)

func TestInfraNamespaceFromReleaseName(t *testing.T) {
	tests := []struct {
		name        string
		releaseName string
		wantNS      string
		wantOK      bool
	}{
		{name: "Open Data Hub", releaseName: releaseOpenDataHub, wantNS: infraNamespaceODH, wantOK: true},
		{name: "Self-Managed RHOAI", releaseName: releaseSelfManagedRHOAI, wantNS: infraNamespaceRHOAI, wantOK: true},
		{name: "Managed RHOAI", releaseName: releaseManagedRHOAI, wantNS: infraNamespaceRHOAI, wantOK: true},
		{name: "trims whitespace", releaseName: "  " + releaseOpenDataHub + "  ", wantNS: infraNamespaceODH, wantOK: true},
		{name: "unknown", releaseName: "Something Else", wantNS: "", wantOK: false},
		{name: "empty", releaseName: "", wantNS: "", wantOK: false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gotNS, gotOK := InfraNamespaceFromReleaseName(tt.releaseName)
			if gotNS != tt.wantNS || gotOK != tt.wantOK {
				t.Fatalf("InfraNamespaceFromReleaseName(%q) = (%q, %v), want (%q, %v)",
					tt.releaseName, gotNS, gotOK, tt.wantNS, tt.wantOK)
			}
		})
	}
}

func newFakeDSCDynamicClient(t *testing.T, objs ...*unstructured.Unstructured) *dynamicfake.FakeDynamicClient {
	t.Helper()
	scheme := runtime.NewScheme()
	client := dynamicfake.NewSimpleDynamicClientWithCustomListKinds(scheme, map[schema.GroupVersionResource]string{
		constants.DataScienceClusterGvr: "DataScienceClusterList",
	})
	ctx := context.Background()
	for _, obj := range objs {
		_, err := client.Resource(constants.DataScienceClusterGvr).Create(ctx, obj, metav1.CreateOptions{})
		if err != nil {
			t.Fatalf("test setup: failed to seed DSC %q: %v", obj.GetName(), err)
		}
	}
	return client
}

func newDSCObj(name, releaseName string) *unstructured.Unstructured {
	obj := &unstructured.Unstructured{}
	obj.SetGroupVersionKind(schema.GroupVersionKind{
		Group:   constants.DataScienceClusterGvr.Group,
		Version: constants.DataScienceClusterGvr.Version,
		Kind:    "DataScienceCluster",
	})
	obj.SetName(name)
	if releaseName != "" {
		_ = unstructured.SetNestedField(obj.Object, map[string]any{
			"name": releaseName,
		}, "status", "release")
	}
	return obj
}

func TestFetchDSCReleaseName(t *testing.T) {
	t.Run("returns first DSC release name", func(t *testing.T) {
		client := newFakeDSCDynamicClient(t, newDSCObj("default-dsc", releaseSelfManagedRHOAI))
		got, err := FetchDSCReleaseName(context.Background(), client)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got != releaseSelfManagedRHOAI {
			t.Fatalf("got %q, want %q", got, releaseSelfManagedRHOAI)
		}
	})

	t.Run("error when no DSC", func(t *testing.T) {
		client := newFakeDSCDynamicClient(t)
		_, err := FetchDSCReleaseName(context.Background(), client)
		if err == nil {
			t.Fatal("expected error when no DataScienceCluster exists")
		}
	})

	t.Run("error when release name empty", func(t *testing.T) {
		client := newFakeDSCDynamicClient(t, newDSCObj("default-dsc", ""))
		_, err := FetchDSCReleaseName(context.Background(), client)
		if err == nil {
			t.Fatal("expected error for empty status.release.name")
		}
	})
}

func TestResolveMaasApiNamespace(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("override wins over DSC", func(t *testing.T) {
		client := newFakeDSCDynamicClient(t, newDSCObj("default-dsc", releaseOpenDataHub))
		got := ResolveMaasApiNamespace(context.Background(), config.EnvConfig{
			MaasApiNamespace: "custom-infra",
		}, logger, client)
		if got != "custom-infra" {
			t.Fatalf("got %q, want custom-infra", got)
		}
	})

	t.Run("uses DSC ODH release", func(t *testing.T) {
		client := newFakeDSCDynamicClient(t, newDSCObj("default-dsc", releaseOpenDataHub))
		got := ResolveMaasApiNamespace(context.Background(), config.EnvConfig{}, logger, client)
		if got != infraNamespaceODH {
			t.Fatalf("got %q, want %q", got, infraNamespaceODH)
		}
	})

	t.Run("uses DSC RHOAI release", func(t *testing.T) {
		client := newFakeDSCDynamicClient(t, newDSCObj("default-dsc", releaseManagedRHOAI))
		got := ResolveMaasApiNamespace(context.Background(), config.EnvConfig{}, logger, client)
		if got != infraNamespaceRHOAI {
			t.Fatalf("got %q, want %q", got, infraNamespaceRHOAI)
		}
	})

	t.Run("falls back to RHOAI when DSC missing", func(t *testing.T) {
		client := newFakeDSCDynamicClient(t)
		got := ResolveMaasApiNamespace(context.Background(), config.EnvConfig{}, logger, client)
		if got != infraNamespaceRHOAI {
			t.Fatalf("got %q, want %q", got, infraNamespaceRHOAI)
		}
	})

	t.Run("falls back to RHOAI when release unrecognized", func(t *testing.T) {
		client := newFakeDSCDynamicClient(t, newDSCObj("default-dsc", "Unknown Product"))
		got := ResolveMaasApiNamespace(context.Background(), config.EnvConfig{}, logger, client)
		if got != infraNamespaceRHOAI {
			t.Fatalf("got %q, want %q", got, infraNamespaceRHOAI)
		}
	})

	t.Run("falls back to RHOAI when dynClient nil", func(t *testing.T) {
		got := ResolveMaasApiNamespace(context.Background(), config.EnvConfig{}, logger, nil)
		if got != infraNamespaceRHOAI {
			t.Fatalf("got %q, want %q", got, infraNamespaceRHOAI)
		}
	})
}

func TestResolveMaasApiInternalURL(t *testing.T) {
	t.Run("full override", func(t *testing.T) {
		got, err := ResolveMaasApiInternalURL(config.EnvConfig{
			MaasApiInternalUrl: "https://maas-api.custom.svc.cluster.local:8443/",
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		want := "https://maas-api.custom.svc.cluster.local:8443"
		if got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
	})

	t.Run("namespace override", func(t *testing.T) {
		got, err := ResolveMaasApiInternalURL(config.EnvConfig{
			MaasApiNamespace: "redhat-ai-gateway-infra",
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		want := "https://maas-api.redhat-ai-gateway-infra.svc.cluster.local:8443"
		if got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
	})

	t.Run("requires namespace when no override", func(t *testing.T) {
		_, err := ResolveMaasApiInternalURL(config.EnvConfig{})
		if err == nil {
			t.Fatal("expected error when MAAS_API_NAMESPACE and MAAS_API_INTERNAL_URL are unset")
		}
	})
}

func TestMaasApiURLFromTenantsResponse(t *testing.T) {
	gotTenant, gotURL, err := MaasApiURLFromTenantsResponse(models.TenantsResponse{
		Tenants: []models.TenantInfo{
			{
				Name: "other-tenant",
				Gateway: models.GatewayMetadata{
					Name:        "other-gateway",
					ExternalURL: "https://other.example.com",
				},
			},
			{
				Name: "models-as-a-service",
				Gateway: models.GatewayMetadata{
					Name:        maasDefaultGatewayName,
					ExternalURL: "https://maas.custom.example.com",
				},
			},
		},
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if gotTenant.Name != "models-as-a-service" {
		t.Fatalf("tenant = %q, want models-as-a-service", gotTenant.Name)
	}
	want := "https://maas.custom.example.com/maas-api"
	if gotURL != want {
		t.Fatalf("got %q, want %q", gotURL, want)
	}
}

func TestMaasApiURLFromTenantsResponse_EmptyTenants(t *testing.T) {
	_, _, err := MaasApiURLFromTenantsResponse(models.TenantsResponse{Tenants: []models.TenantInfo{}})
	if err == nil {
		t.Fatal("expected error for empty tenants")
	}
}

func TestMaasApiURLFromTenantsResponse_MissingDefaultGateway(t *testing.T) {
	_, _, err := MaasApiURLFromTenantsResponse(models.TenantsResponse{
		Tenants: []models.TenantInfo{{
			Name: "t",
			Gateway: models.GatewayMetadata{
				Name:        "not-the-default",
				ExternalURL: "https://maas.example.com",
			},
		}},
	})
	if err == nil {
		t.Fatal("expected error when maas-default-gateway is missing")
	}
}

func TestMaasApiURLFromTenantsResponse_MissingExternalURL(t *testing.T) {
	_, _, err := MaasApiURLFromTenantsResponse(models.TenantsResponse{
		Tenants: []models.TenantInfo{{
			Name:    "t",
			Gateway: models.GatewayMetadata{Name: maasDefaultGatewayName},
		}},
	})
	if err == nil {
		t.Fatal("expected error for missing externalUrl")
	}
}

func TestDiscoverMaasApiURLWithToken_HTTP(t *testing.T) {
	const token = "test-sa-token"
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("success", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/v1/tenants" {
				t.Errorf("path = %q, want /v1/tenants", r.URL.Path)
			}
			if got := r.Header.Get("Authorization"); got != "Bearer "+token {
				t.Errorf("Authorization = %q", got)
			}
			_ = json.NewEncoder(w).Encode(models.TenantsResponse{
				Tenants: []models.TenantInfo{{
					Name: "models-as-a-service",
					Gateway: models.GatewayMetadata{
						Name:        maasDefaultGatewayName,
						ExternalURL: "https://maas.apps.example.com",
					},
				}},
			})
		}))
		defer server.Close()

		got, err := discoverMaasApiURLWithToken(context.Background(), config.EnvConfig{
			MaasApiInternalUrl: server.URL,
		}, logger, nil, token, nil)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		want := "https://maas.apps.example.com/maas-api"
		if got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
	})

	t.Run("non-200 status", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Error(w, "unavailable", http.StatusServiceUnavailable)
		}))
		defer server.Close()

		_, err := discoverMaasApiURLWithToken(context.Background(), config.EnvConfig{
			MaasApiInternalUrl: server.URL,
		}, logger, nil, token, nil)
		if err == nil {
			t.Fatal("expected error for non-200 response")
		}
		if !strings.Contains(err.Error(), "503") {
			t.Fatalf("error %q should mention status 503", err)
		}
	})

	t.Run("401 unauthorized", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
		}))
		defer server.Close()

		_, err := discoverMaasApiURLWithToken(context.Background(), config.EnvConfig{
			MaasApiInternalUrl: server.URL,
		}, logger, nil, token, nil)
		if err == nil {
			t.Fatal("expected error for 401 response")
		}
		if !strings.Contains(err.Error(), "401") {
			t.Fatalf("error %q should mention status 401", err)
		}
	})

	t.Run("403 forbidden", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Error(w, "forbidden", http.StatusForbidden)
		}))
		defer server.Close()

		_, err := discoverMaasApiURLWithToken(context.Background(), config.EnvConfig{
			MaasApiInternalUrl: server.URL,
		}, logger, nil, token, nil)
		if err == nil {
			t.Fatal("expected error for 403 response")
		}
		if !strings.Contains(err.Error(), "403") {
			t.Fatalf("error %q should mention status 403", err)
		}
	})

	t.Run("slow maas-api hits context deadline", func(t *testing.T) {
		released := make(chan struct{})
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			<-r.Context().Done()
			close(released)
		}))
		defer server.Close()

		ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
		defer cancel()

		_, err := discoverMaasApiURLWithToken(ctx, config.EnvConfig{
			MaasApiInternalUrl: server.URL,
		}, logger, nil, token, nil)
		if err == nil {
			t.Fatal("expected error when maas-api is slow")
		}
		select {
		case <-released:
		case <-time.After(5 * time.Second):
			t.Error("handler goroutine was not released after context cancellation")
		}
	})

	t.Run("unreachable maas-api", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
		server.Close() // shut down immediately so the address is unreachable

		_, err := discoverMaasApiURLWithToken(context.Background(), config.EnvConfig{
			MaasApiInternalUrl: server.URL,
		}, logger, nil, token, nil)
		if err == nil {
			t.Fatal("expected error when maas-api is unreachable")
		}
	})

	t.Run("several tenants picks maas-default-gateway", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_ = json.NewEncoder(w).Encode(models.TenantsResponse{
				Tenants: []models.TenantInfo{
					{
						Name:    "tenant-a",
						Gateway: models.GatewayMetadata{Name: "gateway-a", ExternalURL: "https://a.example.com"},
					},
					{
						Name:    "tenant-b",
						Gateway: models.GatewayMetadata{Name: "gateway-b"}, // empty externalUrl, must be skipped
					},
					{
						Name:    "models-as-a-service",
						Gateway: models.GatewayMetadata{Name: maasDefaultGatewayName, ExternalURL: "https://maas.several.example.com"},
					},
					{
						Name:    "tenant-c",
						Gateway: models.GatewayMetadata{Name: "gateway-c", ExternalURL: "https://c.example.com"},
					},
				},
			})
		}))
		defer server.Close()

		got, err := discoverMaasApiURLWithToken(context.Background(), config.EnvConfig{
			MaasApiInternalUrl: server.URL,
		}, logger, nil, token, nil)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		want := "https://maas.several.example.com/maas-api"
		if got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
	})

	t.Run("no maas-default-gateway tenant over HTTP", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_ = json.NewEncoder(w).Encode(models.TenantsResponse{
				Tenants: []models.TenantInfo{
					{
						Name:    "tenant-a",
						Gateway: models.GatewayMetadata{Name: "gateway-a", ExternalURL: "https://a.example.com"},
					},
					{
						Name:    "tenant-b",
						Gateway: models.GatewayMetadata{Name: "gateway-b", ExternalURL: "https://b.example.com"},
					},
				},
			})
		}))
		defer server.Close()

		_, err := discoverMaasApiURLWithToken(context.Background(), config.EnvConfig{
			MaasApiInternalUrl: server.URL,
		}, logger, nil, token, nil)
		if err == nil {
			t.Fatal("expected error when no tenant uses maas-default-gateway")
		}
		if !strings.Contains(err.Error(), maasDefaultGatewayName) {
			t.Fatalf("error %q should mention %q", err, maasDefaultGatewayName)
		}
	})

	t.Run("malformed JSON response", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_, _ = w.Write([]byte("not-json{"))
		}))
		defer server.Close()

		_, err := discoverMaasApiURLWithToken(context.Background(), config.EnvConfig{
			MaasApiInternalUrl: server.URL,
		}, logger, nil, token, nil)
		if err == nil {
			t.Fatal("expected error for malformed JSON response")
		}
	})
}

// stubForwarder is a ServiceURLForwarder test double that rewrites mapped URLs
// and records every call.
type stubForwarder struct {
	rewrite map[string]string
	calls   []string
	err     error
}

func (f *stubForwarder) ForwardURL(ctx context.Context, rawURL string) (string, error) {
	f.calls = append(f.calls, rawURL)
	if f.err != nil {
		return "", f.err
	}
	if to, ok := f.rewrite[rawURL]; ok {
		return to, nil
	}
	return rawURL, nil
}

func newTenantsJSONServer(t *testing.T) (*httptest.Server, *[]string) {
	t.Helper()
	var auths []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/tenants" {
			t.Errorf("path = %q, want /v1/tenants", r.URL.Path)
		}
		auths = append(auths, r.Header.Get("Authorization"))
		_ = json.NewEncoder(w).Encode(models.TenantsResponse{
			Tenants: []models.TenantInfo{{
				Name:    "models-as-a-service",
				Gateway: models.GatewayMetadata{Name: maasDefaultGatewayName, ExternalURL: "https://maas.apps.example.com"},
			}},
		})
	}))
	t.Cleanup(server.Close)
	return server, &auths
}

// selfSignedServiceCert returns a TLS certificate valid for dnsName plus a pool
// trusting it, so tests can prove the discovery client validates the original
// Service hostname instead of the forwarded localhost address.
func selfSignedServiceCert(t *testing.T, dnsName string) (tls.Certificate, *x509.CertPool) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate key: %v", err)
	}
	template := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: dnsName},
		DNSNames:     []string{dnsName},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature | x509.KeyUsageCertSign,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		IsCA:         true,
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		t.Fatalf("create certificate: %v", err)
	}
	parsed, err := x509.ParseCertificate(der)
	if err != nil {
		t.Fatalf("parse certificate: %v", err)
	}
	pool := x509.NewCertPool()
	pool.AddCert(parsed)
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}, pool
}

// The tenants discovery URL built from the namespace-based Service form.
const testTenantsURL = "https://maas-api.test-ns.svc.cluster.local:8443/v1/tenants"

func TestDiscoverMaasApiURLWithToken_PortForward(t *testing.T) {
	const token = "test-sa-token"
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("forwards the maas-api Service URL to a local port-forward", func(t *testing.T) {
		server, auths := newTenantsJSONServer(t)
		forwarder := &stubForwarder{rewrite: map[string]string{testTenantsURL: server.URL + "/v1/tenants"}}

		got, err := discoverMaasApiURLWithToken(context.Background(), config.EnvConfig{
			MaasApiNamespace: "test-ns",
		}, logger, nil, token, forwarder)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if want := "https://maas.apps.example.com/maas-api"; got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
		if len(forwarder.calls) != 1 || forwarder.calls[0] != testTenantsURL {
			t.Fatalf("forwarder calls = %v, want exactly [%s]", forwarder.calls, testTenantsURL)
		}
		if len(*auths) != 1 || (*auths)[0] != "Bearer "+token {
			t.Fatalf("Authorization forwarded = %v", *auths)
		}
	})

	t.Run("forwarder error fails discovery", func(t *testing.T) {
		forwarder := &stubForwarder{err: fmt.Errorf("no ready pods")}
		_, err := discoverMaasApiURLWithToken(context.Background(), config.EnvConfig{
			MaasApiNamespace: "test-ns",
		}, logger, nil, token, forwarder)
		if err == nil {
			t.Fatal("expected error when the port-forward cannot be established")
		}
		if !strings.Contains(err.Error(), "no ready pods") {
			t.Fatalf("error %q should mention the forwarder failure", err)
		}
	})

	t.Run("MAAS_API_INTERNAL_URL override is not forwarded", func(t *testing.T) {
		// The route-based override (e.g. https://maas.<domain>/maas-api) must keep
		// working without a port-forward: ForwardURL leaves non-Service URLs alone.
		server, _ := newTenantsJSONServer(t)
		forwarder := &stubForwarder{}

		got, err := discoverMaasApiURLWithToken(context.Background(), config.EnvConfig{
			MaasApiInternalUrl: server.URL,
		}, logger, nil, token, forwarder)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if want := "https://maas.apps.example.com/maas-api"; got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
		if len(forwarder.calls) != 1 {
			t.Fatalf("forwarder calls = %d, want 1", len(forwarder.calls))
		}
		if forwarder.calls[0] != server.URL+"/v1/tenants" {
			t.Fatalf("forwarder called with %q, want the tenants URL unchanged", forwarder.calls[0])
		}
	})

	t.Run("forwarded request bypasses the environment proxy", func(t *testing.T) {
		// An environment proxy cannot resolve *.svc.cluster.local. With the
		// port-forward active the discovery request targets localhost directly
		// and must succeed even with a broken proxy.
		server, _ := newTenantsJSONServer(t)
		forwarder := &stubForwarder{rewrite: map[string]string{testTenantsURL: server.URL + "/v1/tenants"}}

		t.Setenv("E2E_USE_PROXY_FROM_ENV", "true")
		t.Setenv("HTTPS_PROXY", "http://127.0.0.1:1") // nothing listens here
		t.Setenv("HTTP_PROXY", "http://127.0.0.1:1")

		if _, err := discoverMaasApiURLWithToken(context.Background(), config.EnvConfig{
			MaasApiNamespace: "test-ns",
		}, logger, nil, token, forwarder); err != nil {
			t.Fatalf("forwarded discovery must not go through the environment proxy: %v", err)
		}
	})

	t.Run("forwarded request validates the Service certificate", func(t *testing.T) {
		// The port-forward points at localhost, but maas-api serves a certificate
		// for its Service name: TLS must be validated against the original
		// hostname (ServerName), not the local address.
		cert, pool := selfSignedServiceCert(t, "maas-api.test-ns.svc.cluster.local")
		server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_ = json.NewEncoder(w).Encode(models.TenantsResponse{
				Tenants: []models.TenantInfo{{
					Name:    "models-as-a-service",
					Gateway: models.GatewayMetadata{Name: maasDefaultGatewayName, ExternalURL: "https://maas.apps.example.com"},
				}},
			})
		}))
		server.TLS = &tls.Config{Certificates: []tls.Certificate{cert}}
		server.StartTLS()
		defer server.Close()

		forwarder := &stubForwarder{rewrite: map[string]string{testTenantsURL: server.URL + "/v1/tenants"}}
		got, err := discoverMaasApiURLWithToken(context.Background(), config.EnvConfig{
			MaasApiNamespace: "test-ns",
		}, logger, pool, token, forwarder)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if want := "https://maas.apps.example.com/maas-api"; got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
	})
}

func TestRestConfigForDiscovery_KubeconfigFallback(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	writeKubeconfig := func(t *testing.T, token string) string {
		t.Helper()
		dir := t.TempDir()
		path := filepath.Join(dir, "config")
		kubeconfig := fmt.Sprintf(`apiVersion: v1
kind: Config
clusters:
- name: test
  cluster:
    server: https://127.0.0.1:6443
    insecure-skip-tls-verify: true
contexts:
- name: test
  context:
    cluster: test
    user: test
current-context: test
users:
- name: test
  user:
    token: %s
`, token)
		if err := os.WriteFile(path, []byte(kubeconfig), 0o600); err != nil {
			t.Fatalf("write kubeconfig: %v", err)
		}
		return path
	}

	t.Run("falls back to kubeconfig bearer token", func(t *testing.T) {
		t.Setenv("KUBECONFIG", writeKubeconfig(t, "runner-oc-session-token"))
		// In-cluster config is unavailable in tests, so the fallback path runs.
		cfg, err := restConfigForDiscovery(logger)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if cfg.BearerToken != "runner-oc-session-token" {
			t.Fatalf("bearer token = %q, want runner-oc-session-token", cfg.BearerToken)
		}
	})

	t.Run("errors when kubeconfig has no token", func(t *testing.T) {
		t.Setenv("KUBECONFIG", writeKubeconfig(t, ""))
		_, err := restConfigForDiscovery(logger)
		if err == nil {
			t.Fatal("expected error when kubeconfig has no bearer token")
		}
	})

	t.Run("errors when kubeconfig is missing", func(t *testing.T) {
		t.Setenv("KUBECONFIG", filepath.Join(t.TempDir(), "does-not-exist"))
		_, err := restConfigForDiscovery(logger)
		if err == nil {
			t.Fatal("expected error when no kubeconfig is available")
		}
	})
}

// The discovery retry loop calls restConfigForDiscovery on every attempt (every few seconds
// while degraded, e.g. running locally), so the fallback must be logged once and not on each
// attempt. Uses a debug-level logger because local runs commonly set LOG_LEVEL=DEBUG.
func TestRestConfigForDiscovery_LogsFallbackOnce(t *testing.T) {
	var buf strings.Builder
	logger := slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug}))

	dir := t.TempDir()
	path := filepath.Join(dir, "config")
	kubeconfig := `apiVersion: v1
kind: Config
clusters:
- name: test
  cluster:
    server: https://127.0.0.1:6443
    insecure-skip-tls-verify: true
contexts:
- name: test
  context:
    cluster: test
    user: test
current-context: test
users:
- name: test
  user:
    token: repeated-attempt-token
`
	if err := os.WriteFile(path, []byte(kubeconfig), 0o600); err != nil {
		t.Fatalf("write kubeconfig: %v", err)
	}
	t.Setenv("KUBECONFIG", path)

	// Other tests in this package may have already logged the fallback.
	logKubeconfigFallbackOnce = sync.Once{}

	for i := 0; i < 3; i++ {
		if _, err := restConfigForDiscovery(logger); err != nil {
			t.Fatalf("attempt %d: unexpected error: %v", i, err)
		}
	}

	if got := strings.Count(buf.String(), "falling back to kubeconfig"); got != 1 {
		t.Fatalf("fallback logged %d times across 3 attempts, want 1; output: %q", got, buf.String())
	}
}
