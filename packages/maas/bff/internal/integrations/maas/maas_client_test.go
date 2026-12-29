package maas

import (
	"context"
	"crypto/x509"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"testing"

	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

// newTestClient spins up an httptest.Server with the given handler and wires it to a MaasClient.
func newTestClient(t *testing.T, handler http.Handler) *MaasClient {
	t.Helper()
	ts := httptest.NewServer(handler)
	t.Cleanup(ts.Close)
	logger := slog.New(slog.NewTextHandler(os.Stdout, nil))
	client, err := NewMaasClient(logger, ts.URL)
	if err != nil {
		t.Fatalf("NewMaasClient: %v", err)
	}
	return client
}

// jsonHandler returns an HTTP handler that responds with the JSON encoding of v.
func jsonHandler(t *testing.T, v any) http.Handler {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("failed to marshal test response: %v", err)
	}
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(b)
	})
}

func TestGetWhoAmIUpstreamErrorPreservesStatus(t *testing.T) {
	tests := []struct {
		name       string
		statusCode int
		body       string
		message    string
	}{
		{name: "string error", statusCode: http.StatusUnauthorized, body: `{"error":"invalid token"}`, message: "invalid token"},
		{name: "object error", statusCode: http.StatusUnauthorized, body: `{"error":{"message":"Authentication required","type":"authentication_error","code":401}}`, message: "Authentication required"},
		{name: "object error without message", statusCode: http.StatusUnauthorized, body: `{"error":{"code":401}}`, message: http.StatusText(http.StatusUnauthorized)},
		{name: "malformed error", statusCode: http.StatusForbidden, body: `not-json`, message: http.StatusText(http.StatusForbidden)},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			client := newTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tt.statusCode)
				_, _ = w.Write([]byte(tt.body))
			}))
			_, err := client.GetWhoAmI(context.Background())
			var upstreamErr *MaasUpstreamError
			if !errors.As(err, &upstreamErr) {
				t.Fatalf("error = %v, want MaasUpstreamError", err)
			}
			if upstreamErr.StatusCode != tt.statusCode || upstreamErr.Message != tt.message {
				t.Fatalf("upstream error = %#v, want status %d and message %q", upstreamErr, tt.statusCode, tt.message)
			}
		})
	}
}

func TestNewMaasClient_ProxyFromEnvironmentOnlyInE2E(t *testing.T) {
	// Go caches proxy environment settings on first use, so test their values
	// in a fresh process rather than relying on the order of other tests.
	if os.Getenv("MAAS_PROXY_TEST_CHILD") != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestNewMaasClient_ProxyFromEnvironmentOnlyInE2E$")
		cmd.Env = append(os.Environ(),
			"MAAS_PROXY_TEST_CHILD=1",
			"E2E_USE_PROXY_FROM_ENV=",
			"HTTPS_PROXY=http://squid.example.test:3128",
			"https_proxy=",
			"NO_PROXY=.cluster.local",
			"no_proxy=",
		)
		output, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("MaaS proxy environment subprocess failed: %v\n%s", err, output)
		}
		return
	}

	t.Setenv("E2E_USE_PROXY_FROM_ENV", "")

	logger := slog.New(slog.NewTextHandler(os.Stdout, nil))
	client, err := NewMaasClient(logger, "https://maas.example.test/maas-api")
	if err != nil {
		t.Fatalf("NewMaasClient without E2E proxy: %v", err)
	}
	transport := client.httpClient.Transport.(*http.Transport)
	if transport.Proxy != nil {
		t.Fatal("MaaS client must not use the runner proxy by default")
	}

	t.Setenv("E2E_USE_PROXY_FROM_ENV", "true")
	client, err = NewMaasClient(logger, "https://maas.example.test/maas-api")
	if err != nil {
		t.Fatalf("NewMaasClient with E2E proxy: %v", err)
	}
	transport = client.httpClient.Transport.(*http.Transport)
	if transport.Proxy == nil {
		t.Fatal("MaaS client must honor proxy environment in E2E mode")
	}

	request := httptest.NewRequest(http.MethodGet, "https://maas.example.test/maas-api/v1/models", nil)
	proxyURL, err := transport.Proxy(request)
	if err != nil || proxyURL == nil || proxyURL.String() != "http://squid.example.test:3128" {
		t.Fatalf("unexpected proxy for MaaS API: %v, %v", proxyURL, err)
	}

	request = httptest.NewRequest(http.MethodGet, "https://maas.svc.cluster.local/maas-api/v1/models", nil)
	proxyURL, err = transport.Proxy(request)
	if err != nil || proxyURL != nil {
		t.Fatalf("NO_PROXY target should bypass Squid: %v, %v", proxyURL, err)
	}
}

func TestMaasClientTLSVerification(t *testing.T) {
	server := httptest.NewTLSServer(jsonHandler(t, models.APIKeyConfig{
		MaxExpirationDays:      90,
		EphemeralMaxExpiration: "1h",
	}))
	defer server.Close()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	client, err := NewMaasClient(logger, server.URL)
	if err != nil {
		t.Fatalf("NewMaasClient: %v", err)
	}
	if _, err := client.GetAPIKeyConfig(context.Background()); err == nil {
		t.Fatal("expected untrusted TLS certificate to fail verification")
	}

	rootCAs := x509.NewCertPool()
	rootCAs.AddCert(server.Certificate())
	client, err = NewMaasClient(logger, server.URL, WithTLS(rootCAs, false))
	if err != nil {
		t.Fatalf("NewMaasClient with CA pool: %v", err)
	}
	if _, err := client.GetAPIKeyConfig(context.Background()); err != nil {
		t.Fatalf("GetAPIKeyConfig with CA pool: %v", err)
	}

	tenantClient, err := client.CloneWithBaseURL(server.URL)
	if err != nil {
		t.Fatalf("CloneWithBaseURL: %v", err)
	}
	if tenantClient.httpClient != client.httpClient {
		t.Fatal("tenant client must share the parent's configured transport")
	}
	if _, err := tenantClient.GetAPIKeyConfig(context.Background()); err != nil {
		t.Fatalf("tenant GetAPIKeyConfig with CA pool: %v", err)
	}

	client, err = NewMaasClient(logger, server.URL, WithTLS(nil, true))
	if err != nil {
		t.Fatalf("NewMaasClient with development TLS bypass: %v", err)
	}
	if _, err := client.GetAPIKeyConfig(context.Background()); err != nil {
		t.Fatalf("GetAPIKeyConfig with development TLS bypass: %v", err)
	}
}

func TestSearchAPIKeys_NilDataNormalized(t *testing.T) {
	// Simulate the upstream MaaS API returning null for data (e.g. no keys exist)
	body := map[string]any{
		"object":   "list",
		"data":     nil,
		"has_more": false,
	}
	client := newTestClient(t, jsonHandler(t, body))

	result, err := client.SearchAPIKeys(context.Background(), models.APIKeySearchRequest{})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.Data == nil {
		t.Error("Data must not be nil after normalization")
	}
	if len(result.Data) != 0 {
		t.Errorf("expected empty Data slice, got %v", result.Data)
	}
}

func TestListSubscriptionsForApiKeys_NilModelRefsNormalized(t *testing.T) {
	// Simulate the upstream MaaS API returning null for model_refs
	body := []map[string]any{
		{
			"subscription_id_header":   "test-sub",
			"subscription_description": "Test",
			"inference_priority":       1,
			"model_refs":               nil,
		},
	}
	client := newTestClient(t, jsonHandler(t, body))

	result, err := client.ListSubscriptionsForApiKeys(context.Background())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(result) != 1 {
		t.Fatalf("expected 1 item, got %d", len(result))
	}
	if result[0].ModelRefs == nil {
		t.Error("ModelRefs must not be nil after normalization")
	}
	if len(result[0].ModelRefs) != 0 {
		t.Errorf("expected empty ModelRefs slice, got %v", result[0].ModelRefs)
	}
}

func TestListSubscriptionsForApiKeys_NilTokenRateLimitsNormalized(t *testing.T) {
	// Simulate the upstream MaaS API returning null for token_rate_limits inside a model ref
	body := []map[string]any{
		{
			"subscription_id_header":   "test-sub",
			"subscription_description": "Test",
			"inference_priority":       1,
			"model_refs": []map[string]any{
				{
					"name":              "my-model",
					"namespace":         "llm",
					"token_rate_limits": nil,
				},
			},
		},
	}
	client := newTestClient(t, jsonHandler(t, body))

	result, err := client.ListSubscriptionsForApiKeys(context.Background())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(result) != 1 || len(result[0].ModelRefs) != 1 {
		t.Fatalf("expected 1 sub with 1 model ref, got %+v", result)
	}
	if result[0].ModelRefs[0].TokenRateLimits == nil {
		t.Error("TokenRateLimits must not be nil after normalization")
	}
	if len(result[0].ModelRefs[0].TokenRateLimits) != 0 {
		t.Errorf("expected empty TokenRateLimits slice, got %v", result[0].ModelRefs[0].TokenRateLimits)
	}
}

func TestListSubscriptionsForApiKeys_PreservesTokenLimitModes(t *testing.T) {
	body := json.RawMessage(`[{"subscription_id_header":"premium-sub","inference_priority":10,
		"model_refs":[
			{"name":"granite-3-8b","token_rate_limits":[{"limit":1000,"window":"1h"}]},
			{"name":"flan-t5-small","unlimited":true,"token_rate_limits":[]}
		]
	}]`)
	client := newTestClient(t, jsonHandler(t, body))

	result, err := client.ListSubscriptionsForApiKeys(context.Background())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(result) != 1 || len(result[0].ModelRefs) != 2 {
		t.Fatalf("expected one subscription with two model refs, got %+v", result)
	}

	limited := result[0].ModelRefs[0]
	if limited.Unlimited || len(limited.TokenRateLimits) != 1 ||
		limited.TokenRateLimits[0] != (models.TokenRateLimitInfo{Limit: 1000, Window: "1h"}) {
		t.Errorf("numeric limits were altered: %+v", limited)
	}
	unlimited := result[0].ModelRefs[1]
	if !unlimited.Unlimited || unlimited.TokenRateLimits != nil {
		t.Errorf("unlimited mode was altered: %+v", unlimited)
	}
}

func TestListSubscriptionsForApiKeys_ModelNamePassedThrough(t *testing.T) {
	// Upstream JSON includes model_name; BFF must keep it for catalog id resolution in the UI.
	const catalogID = "publishers/llm/models/Qwen/Qwen2.5-0.5B-Instruct"
	raw := `[{
		"subscription_id_header": "qwen25-free-subscription",
		"subscription_description": "Qwen free",
		"model_refs": [{
			"name": "qwen2-5-0-5b-instruct",
			"model_name": "` + catalogID + `",
			"namespace": "llm",
			"token_rate_limits": []
		}]
	}]`
	client := newTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(raw))
	}))

	result, err := client.ListSubscriptionsForApiKeys(context.Background())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(result) != 1 || len(result[0].ModelRefs) != 1 {
		t.Fatalf("expected 1 subscription with 1 model_ref, got %+v", result)
	}
	if got := result[0].ModelRefs[0].ModelName; got != catalogID {
		t.Errorf("model_name = %q, want %q", got, catalogID)
	}
}

func TestListModels_ForwardsRequestHeaders(t *testing.T) {
	body := models.MaaSModelsResponse{
		Object: "list",
		Data: []models.MaaSModel{{
			ID: "m1", Object: "model", Created: 1, OwnedBy: "ns", Ready: true, URL: "http://x",
		}},
	}
	var sawReturnAll string
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/v1/models" {
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		sawReturnAll = r.Header.Get("X-MaaS-Return-All-Models")
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(b)
	})
	client := newTestClient(t, h)

	incoming := make(http.Header)
	incoming.Set("X-MaaS-Return-All-Models", "true")

	got, err := client.ListModels(context.Background(), incoming)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if sawReturnAll != "true" {
		t.Errorf("expected X-MaaS-Return-All-Models forwarded upstream, got %q", sawReturnAll)
	}
	if len(got) != 1 || got[0].ID != "m1" {
		t.Errorf("unexpected models list: %+v", got)
	}
}

func TestNewMaasClient_EmptyURLNotReady(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(os.Stdout, nil))
	client, err := NewMaasClient(logger, "")
	if err != nil {
		t.Fatalf("NewMaasClient: %v", err)
	}
	if client.Ready() {
		t.Fatal("expected client not ready with empty URL")
	}

	_, err = client.ListModels(context.Background(), nil)
	if !errors.Is(err, ErrMaasApiNotConfigured) {
		t.Fatalf("expected ErrMaasApiNotConfigured, got %v", err)
	}
}

func TestMaasClient_SetBaseURLEnablesRequests(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(os.Stdout, nil))
	client, err := NewMaasClient(logger, "")
	if err != nil {
		t.Fatalf("NewMaasClient: %v", err)
	}

	body := models.MaaSModelsResponse{Object: "list", Data: []models.MaaSModel{}}
	ts := httptest.NewServer(jsonHandler(t, body))
	t.Cleanup(ts.Close)

	if err := client.SetBaseURL(ts.URL); err != nil {
		t.Fatalf("SetBaseURL: %v", err)
	}
	if !client.Ready() {
		t.Fatal("expected client ready after SetBaseURL")
	}

	got, err := client.ListModels(context.Background(), nil)
	if err != nil {
		t.Fatalf("ListModels: %v", err)
	}
	if got == nil {
		t.Fatal("expected non-nil models slice")
	}
}
