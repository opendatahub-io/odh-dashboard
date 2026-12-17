package api

import (
	"bytes"
	"context"
	"crypto/x509"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/opendatahub-io/data-registry/bff/internal/config"
	"github.com/opendatahub-io/data-registry/bff/internal/constants"
	helper "github.com/opendatahub-io/data-registry/bff/internal/helpers"
	"github.com/opendatahub-io/data-registry/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/data-registry/bff/internal/repositories"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// capturedUpstreamRequest records what the BFF actually sent to the stand-in Data Registry API.
type capturedUpstreamRequest struct {
	Method string
	Path   string
	Query  string
	Header http.Header
	Body   []byte
}

// newRegistryProxyTestApp builds an App with a test-only identity factory and points it at
// dataRegistryAPIURL — normally an httptest.NewServer standing in for the real Data Registry API.
func newRegistryProxyTestApp(dataRegistryAPIURL string) *App {
	cfg := config.EnvConfig{
		AllowedOrigins:  []string{"*"},
		AuthMethod:      config.AuthMethodUser,
		AuthTokenHeader: config.DefaultAuthTokenHeader,
		AuthTokenPrefix: config.DefaultAuthTokenPrefix,
	}
	return newRegistryProxyTestAppWithConfig(dataRegistryAPIURL, cfg)
}

func newRegistryProxyTestAppWithConfig(dataRegistryAPIURL string, cfg config.EnvConfig) *App {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	return &App{
		config:                  cfg,
		logger:                  logger,
		kubernetesClientFactory: &proxyTestIdentityFactory{header: cfg.AuthTokenHeader, prefix: cfg.AuthTokenPrefix, userID: "proxy-test-user@example.com"},
		repositories:            repositories.NewRepositories(),
		dataRegistryAPIURL:      helper.NewStringHolder(dataRegistryAPIURL),
	}
}

// proxyTestIdentityFactory verifies the configured token header and supplies a deterministic
// user identity. The proxy tests do not exercise Kubernetes calls, so using a real token client
// would unnecessarily require a live Kubernetes authentication endpoint for SAR.
type proxyTestIdentityFactory struct {
	header string
	prefix string
	userID string
}

func (f *proxyTestIdentityFactory) GetClient(context.Context) (kubernetes.KubernetesClientInterface, error) {
	return nil, fmt.Errorf("Kubernetes client is not used by proxy tests")
}

func (f *proxyTestIdentityFactory) GetServiceAccountClient(context.Context) (kubernetes.KubernetesClientInterface, error) {
	return nil, fmt.Errorf("service-account Kubernetes client is not used by proxy tests")
}

func (f *proxyTestIdentityFactory) ExtractRequestIdentity(headers http.Header) (*kubernetes.RequestIdentity, error) {
	raw := headers.Get(f.header)
	if raw == "" {
		return nil, fmt.Errorf("missing required Header: %s", f.header)
	}
	if f.prefix != "" {
		if !strings.HasPrefix(raw, f.prefix) {
			return nil, fmt.Errorf("expected token Header %s to start with Prefix %q", f.header, f.prefix)
		}
		raw = strings.TrimPrefix(raw, f.prefix)
	}
	token := strings.TrimSpace(raw)
	if token == "" {
		return nil, fmt.Errorf("token is required")
	}
	return &kubernetes.RequestIdentity{Token: token, UserID: f.userID}, nil
}

func (*proxyTestIdentityFactory) ValidateRequestIdentity(identity *kubernetes.RequestIdentity) error {
	if identity == nil || identity.Token == "" {
		return fmt.Errorf("token is required")
	}
	return nil
}

// newStandInDataRegistryServer returns an httptest.Server that records the last request it
// received (via capture) and replies with the given status/body/headers, standing in for the
// real Data Registry API.
func newStandInDataRegistryServer(capture *capturedUpstreamRequest, status int, respBody string, respHeaders map[string]string) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		*capture = capturedUpstreamRequest{
			Method: r.Method,
			Path:   r.URL.Path,
			Query:  r.URL.RawQuery,
			Header: r.Header.Clone(),
			Body:   body,
		}
		for k, v := range respHeaders {
			w.Header().Set(k, v)
		}
		w.WriteHeader(status)
		if respBody != "" {
			_, _ = w.Write([]byte(respBody))
		}
	}))
}

func doRegistryProxyRequest(t *testing.T, app *App, method, url string, body []byte, bearerToken string) *http.Response {
	t.Helper()
	var reqBody io.Reader
	if body != nil {
		reqBody = bytes.NewReader(body)
	}
	req, err := http.NewRequest(method, url, reqBody)
	require.NoError(t, err)
	if bearerToken != "" {
		req.Header.Set("Authorization", "Bearer "+bearerToken)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	rr := httptest.NewRecorder()
	app.Routes().ServeHTTP(rr, req)
	return rr.Result()
}

func TestDataRegistryProxy_ListNamespaces_ForwardsPathAndAuth(t *testing.T) {
	var captured capturedUpstreamRequest
	upstream := newStandInDataRegistryServer(&captured, http.StatusOK, `{"namespaces":[["default"]]}`, map[string]string{"Content-Type": "application/json"})
	defer upstream.Close()

	app := newRegistryProxyTestApp(upstream.URL)

	res := doRegistryProxyRequest(t, app, http.MethodGet, "http://bff.example/api/v1/my-project/namespaces", nil, "user-token-123")
	defer res.Body.Close()

	respBody, err := io.ReadAll(res.Body)
	require.NoError(t, err)

	assert.Equal(t, http.StatusOK, res.StatusCode)
	assert.JSONEq(t, `{"namespaces":[["default"]]}`, string(respBody))
	assert.Equal(t, "application/json", res.Header.Get("Content-Type"))

	assert.Equal(t, http.MethodGet, captured.Method)
	assert.Equal(t, "/v1/my-project/namespaces", captured.Path)
	assert.Equal(t, "Bearer user-token-123", captured.Header.Get("Authorization"))
}

func TestDataRegistryProxy_VerifiesUpstreamTLS(t *testing.T) {
	upstream := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/v1/my-project/namespaces", r.URL.Path)
		assert.Equal(t, "Bearer user-token-123", r.Header.Get("Authorization"))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"namespaces":[["default"]]}`))
	}))
	defer upstream.Close()

	rootCAs := x509.NewCertPool()
	rootCAs.AddCert(upstream.Certificate())

	for _, tc := range []struct {
		name       string
		rootCAs    *x509.CertPool
		targetURL  string
		wantStatus int
	}{
		{
			name:       "trusts configured CA",
			rootCAs:    rootCAs,
			targetURL:  upstream.URL,
			wantStatus: http.StatusOK,
		},
		{
			name:       "rejects untrusted certificate with system roots",
			targetURL:  upstream.URL,
			wantStatus: http.StatusServiceUnavailable,
		},
		{
			name:       "rejects untrusted certificate with configured roots",
			rootCAs:    x509.NewCertPool(),
			targetURL:  upstream.URL,
			wantStatus: http.StatusServiceUnavailable,
		},
		{
			name:       "rejects hostname mismatch even with trusted CA",
			rootCAs:    rootCAs,
			targetURL:  strings.Replace(upstream.URL, "127.0.0.1", "localhost", 1),
			wantStatus: http.StatusServiceUnavailable,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := newRegistryProxyTestApp(tc.targetURL)
			app.rootCAs = tc.rootCAs

			res := doRegistryProxyRequest(t, app, http.MethodGet, "http://bff.example/api/v1/my-project/namespaces", nil, "user-token-123")
			defer res.Body.Close()

			assert.Equal(t, tc.wantStatus, res.StatusCode)
			body, err := io.ReadAll(res.Body)
			require.NoError(t, err)
			if tc.wantStatus == http.StatusOK {
				assert.JSONEq(t, `{"namespaces":[["default"]]}`, string(body))
			} else {
				assert.JSONEq(t, `{"error":{"code":"503","message":"the upstream service is unavailable"}}`, string(body))
			}
		})
	}
}

// TestDataRegistryProxy_StripsCallerAssertedIdentityHeaders guards against attribution
// spoofing: the upstream Data Registry API trusts X-User/kubeflow-userid for fields like
// server-managed attribution fields, so a caller-supplied value must never reach the upstream
// verbatim — only the BFF's own verified identity (via Authorization) may assert who the caller
// is. The BFF must set X-User from the verified RequestIdentity.UserID when present.
func TestDataRegistryProxy_StripsCallerAssertedIdentityHeaders(t *testing.T) {
	var captured capturedUpstreamRequest
	upstream := newStandInDataRegistryServer(&captured, http.StatusOK, `{"namespaces":[["default"]]}`, nil)
	defer upstream.Close()

	cfg := config.EnvConfig{
		AllowedOrigins:  []string{"*"},
		AuthMethod:      config.AuthMethodUser,
		AuthTokenHeader: config.DefaultAuthTokenHeader,
		AuthTokenPrefix: config.DefaultAuthTokenPrefix,
	}
	app := newRegistryProxyTestAppWithConfig(upstream.URL, cfg)
	app.kubernetesClientFactory = &proxyTestIdentityFactory{header: cfg.AuthTokenHeader, prefix: cfg.AuthTokenPrefix, userID: "verified-user@example.com"}

	req, err := http.NewRequest(http.MethodGet, "http://bff.example/api/v1/my-project/namespaces", nil)
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer user-token-123")
	req.Header.Set("X-User", "spoofed@example.com")
	req.Header.Set("kubeflow-userid", "spoofed@example.com")
	req.Header.Set("kubeflow-groups", "spoofed-group")

	// Inject a verified identity with UserID already populated (simulating the token-derived user lookup).
	ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{
		Token:  "user-token-123",
		UserID: "verified-user@example.com",
	})
	req = req.WithContext(ctx)

	rr := httptest.NewRecorder()
	app.Routes().ServeHTTP(rr, req)
	res := rr.Result()
	defer res.Body.Close()

	assert.Equal(t, http.StatusOK, res.StatusCode)
	assert.Equal(t, "verified-user@example.com", captured.Header.Get("X-User"), "X-User must be set from verified RequestIdentity.UserID, not caller-supplied value")
	assert.Empty(t, captured.Header.Get("kubeflow-userid"), "kubeflow-userid must never be forwarded to the upstream")
	assert.Empty(t, captured.Header.Get("kubeflow-groups"), "kubeflow-groups must never be forwarded to the upstream")
	assert.Equal(t, "Bearer user-token-123", captured.Header.Get("Authorization"))
}

// TestDataRegistryProxy_StripsConfiguredIncomingAuthTokenHeader guards the ODH/RHOAI default
// configuration, where the BFF itself reads the caller's bearer token from
// "x-forwarded-access-token" rather than "Authorization" (see config.AuthTokenHeader). That
// inbound header must never reach the upstream verbatim — only the rebuilt "Authorization:
// Bearer <token>" may assert the caller's identity, the same guarantee already covered for
// X-User and legacy Kubeflow identity headers above.
func TestDataRegistryProxy_StripsConfiguredIncomingAuthTokenHeader(t *testing.T) {
	var captured capturedUpstreamRequest
	upstream := newStandInDataRegistryServer(&captured, http.StatusOK, `{"namespaces":[["default"]]}`, nil)
	defer upstream.Close()

	cfg := config.EnvConfig{
		AllowedOrigins:  []string{"*"},
		AuthMethod:      config.AuthMethodUser,
		AuthTokenHeader: "x-forwarded-access-token",
		AuthTokenPrefix: "",
	}
	app := newRegistryProxyTestAppWithConfig(upstream.URL, cfg)

	req, err := http.NewRequest(http.MethodGet, "http://bff.example/api/v1/my-project/namespaces", nil)
	require.NoError(t, err)
	req.Header.Set("x-forwarded-access-token", "user-token-123")

	rr := httptest.NewRecorder()
	app.Routes().ServeHTTP(rr, req)
	res := rr.Result()
	defer res.Body.Close()

	assert.Equal(t, http.StatusOK, res.StatusCode)
	assert.Empty(t, captured.Header.Get("x-forwarded-access-token"), "the configured incoming auth token header must never be forwarded to the upstream")
	assert.Equal(t, "Bearer user-token-123", captured.Header.Get("Authorization"))
}

// TestDataRegistryProxy_PreservesTargetBasePath guards against silently dropping a base path
// present on the configured upstream URL (e.g. "https://host/data-registry-api"): the path must
// be prepended to the stripped inbound path, not discarded.
func TestDataRegistryProxy_PreservesTargetBasePath(t *testing.T) {
	var captured capturedUpstreamRequest
	mux := http.NewServeMux()
	mux.HandleFunc("/data-registry-api/", func(w http.ResponseWriter, r *http.Request) {
		captured = capturedUpstreamRequest{Method: r.Method, Path: r.URL.Path}
		w.WriteHeader(http.StatusOK)
	})
	upstream := httptest.NewServer(mux)
	defer upstream.Close()

	app := newRegistryProxyTestApp(upstream.URL + "/data-registry-api")

	res := doRegistryProxyRequest(t, app, http.MethodGet, "http://bff.example/api/v1/my-project/namespaces", nil, "tok")
	defer res.Body.Close()

	assert.Equal(t, http.StatusOK, res.StatusCode)
	assert.Equal(t, "/data-registry-api/v1/my-project/namespaces", captured.Path)
}

// TestDataRegistryProxy_DiscoveredURLTakesEffectWithoutRestart simulates the background
// discovery retry loop (data_registry_discovery.go) finding the Data Registry API URL after
// DataRegistryReverseProxy has already been built: the very next request must route correctly,
// with no need to rebuild the handler or restart the process.
func TestDataRegistryProxy_DiscoveredURLTakesEffectWithoutRestart(t *testing.T) {
	var captured capturedUpstreamRequest
	upstream := newStandInDataRegistryServer(&captured, http.StatusOK, `{}`, nil)
	defer upstream.Close()

	app := newRegistryProxyTestApp("")
	handler := app.DataRegistryReverseProxy()

	withIdentity := func(path string) *http.Request {
		req := httptest.NewRequest(http.MethodGet, "http://bff.example"+path, nil)
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "tok", UserID: "proxy-test-user@example.com"})
		return req.WithContext(ctx)
	}

	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, withIdentity("/api/v1/my-project/namespaces"))
	assert.Equal(t, http.StatusServiceUnavailable, rr.Code, "must be 503 before the URL is discovered")

	app.dataRegistryAPIURL.Set(upstream.URL)

	rr2 := httptest.NewRecorder()
	handler.ServeHTTP(rr2, withIdentity("/api/v1/my-project/namespaces"))
	assert.Equal(t, http.StatusOK, rr2.Code, "must succeed immediately once the holder is updated, without rebuilding the handler")
	assert.Equal(t, "/v1/my-project/namespaces", captured.Path)
}

func TestDataRegistryProxy_CreateNamespace_ForwardsBodyAndMethod(t *testing.T) {
	var captured capturedUpstreamRequest
	upstream := newStandInDataRegistryServer(&captured, http.StatusOK, `{"namespace":["analytics"],"properties":{}}`, nil)
	defer upstream.Close()

	app := newRegistryProxyTestApp(upstream.URL)

	reqBody := []byte(`{"namespace":["analytics"]}`)
	res := doRegistryProxyRequest(t, app, http.MethodPost, "http://bff.example/api/v1/my-project/namespaces", reqBody, "user-token-123")
	defer res.Body.Close()

	assert.Equal(t, http.StatusOK, res.StatusCode)
	assert.Equal(t, http.MethodPost, captured.Method)
	assert.Equal(t, "/v1/my-project/namespaces", captured.Path)
	assert.JSONEq(t, string(reqBody), string(captured.Body))
	assert.Equal(t, "application/json", captured.Header.Get("Content-Type"))
}

func TestDataRegistryProxy_NestedPath_TableRoute(t *testing.T) {
	var captured capturedUpstreamRequest
	upstream := newStandInDataRegistryServer(&captured, http.StatusOK, `{}`, nil)
	defer upstream.Close()

	app := newRegistryProxyTestApp(upstream.URL)

	res := doRegistryProxyRequest(t, app, http.MethodGet, "http://bff.example/api/v1/my-project/namespaces/analytics/tables/orders", nil, "tok")
	defer res.Body.Close()

	assert.Equal(t, http.StatusOK, res.StatusCode)
	assert.Equal(t, "/v1/my-project/namespaces/analytics/tables/orders", captured.Path)
}

// TestDataRegistryProxy_ArbitraryUpstreamPath confirms the "dumb catchall" behavior: any path
// under DataRegistryPathPrefix is forwarded, even one the BFF has no explicit knowledge of, so
// new upstream endpoints are reachable without a BFF change.
func TestDataRegistryProxy_ArbitraryUpstreamPath(t *testing.T) {
	var captured capturedUpstreamRequest
	upstream := newStandInDataRegistryServer(&captured, http.StatusOK, `{}`, nil)
	defer upstream.Close()

	app := newRegistryProxyTestApp(upstream.URL)

	res := doRegistryProxyRequest(t, app, http.MethodGet, "http://bff.example/api/v1/some/brand-new/upstream/route", nil, "tok")
	defer res.Body.Close()

	assert.Equal(t, http.StatusOK, res.StatusCode)
	assert.Equal(t, "/v1/some/brand-new/upstream/route", captured.Path)
}

func TestDataRegistryProxy_SearchQueryStringPassthrough(t *testing.T) {
	var captured capturedUpstreamRequest
	upstream := newStandInDataRegistryServer(&captured, http.StatusOK, `{"query":"orders","results":[]}`, nil)
	defer upstream.Close()

	app := newRegistryProxyTestApp(upstream.URL)

	res := doRegistryProxyRequest(t, app, http.MethodGet, "http://bff.example/api/v1/my-project/search?query=orders&limit=10&type=table", nil, "tok")
	defer res.Body.Close()

	assert.Equal(t, http.StatusOK, res.StatusCode)
	assert.Equal(t, "/v1/my-project/search", captured.Path)
	assert.Equal(t, "query=orders&limit=10&type=table", captured.Query)
}

func TestDataRegistryProxy_HeadRequest_NoBodyWritten(t *testing.T) {
	var captured capturedUpstreamRequest
	upstream := newStandInDataRegistryServer(&captured, http.StatusNoContent, "", nil)
	defer upstream.Close()

	app := newRegistryProxyTestApp(upstream.URL)

	res := doRegistryProxyRequest(t, app, http.MethodHead, "http://bff.example/api/v1/my-project/namespaces/analytics", nil, "tok")
	defer res.Body.Close()

	body, err := io.ReadAll(res.Body)
	require.NoError(t, err)

	assert.Equal(t, http.StatusNoContent, res.StatusCode)
	assert.Empty(t, body)
	assert.Equal(t, http.MethodHead, captured.Method)
}

func TestDataRegistryProxy_DeleteRequest(t *testing.T) {
	var captured capturedUpstreamRequest
	upstream := newStandInDataRegistryServer(&captured, http.StatusNoContent, "", nil)
	defer upstream.Close()

	app := newRegistryProxyTestApp(upstream.URL)

	res := doRegistryProxyRequest(t, app, http.MethodDelete, "http://bff.example/api/v1/my-project/namespaces/analytics", nil, "tok")
	defer res.Body.Close()

	assert.Equal(t, http.StatusNoContent, res.StatusCode)
	assert.Equal(t, http.MethodDelete, captured.Method)
	assert.Equal(t, "/v1/my-project/namespaces/analytics", captured.Path)
}

// errorPassthroughCases confirm upstream error responses (in Iceberg REST's ErrorResponse
// shape) are relayed with the original status/body untransformed, per the epic's acceptance
// criteria that the BFF performs no business logic on responses.
func TestDataRegistryProxy_ErrorResponsesRelayedUnmodified(t *testing.T) {
	cases := []struct {
		name   string
		status int
		body   string
	}{
		{"not_found", http.StatusNotFound, `{"error":{"message":"Namespace does not exist: missing","type":"NoSuchNamespaceException","code":404}}`},
		{"conflict", http.StatusConflict, `{"error":{"message":"Namespace already exists: analytics","type":"AlreadyExistsException","code":409}}`},
		{"forbidden", http.StatusForbidden, `{"error":{"message":"Access denied","type":"ForbiddenException","code":403}}`},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var captured capturedUpstreamRequest
			upstream := newStandInDataRegistryServer(&captured, tc.status, tc.body, map[string]string{"Content-Type": "application/json"})
			defer upstream.Close()

			app := newRegistryProxyTestApp(upstream.URL)

			res := doRegistryProxyRequest(t, app, http.MethodGet, "http://bff.example/api/v1/my-project/namespaces/missing", nil, "tok")
			defer res.Body.Close()

			respBody, err := io.ReadAll(res.Body)
			require.NoError(t, err)

			assert.Equal(t, tc.status, res.StatusCode)
			assert.JSONEq(t, tc.body, string(respBody))
		})
	}
}

func TestDataRegistryProxy_MissingBearerToken_RejectedWithoutCallingUpstream(t *testing.T) {
	var upstreamCalled bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamCalled = true
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	app := newRegistryProxyTestApp(upstream.URL)

	// With no Authorization header at all, InjectRequestIdentity's ExtractRequestIdentity
	// fails before the proxy handler ever runs (same behavior as every other authenticated
	// route in this BFF), yielding a 400 rather than the handler's own 401 guard. That guard
	// exists as defense-in-depth for a RequestIdentity present in context with an empty token.
	res := doRegistryProxyRequest(t, app, http.MethodGet, "http://bff.example/api/v1/my-project/namespaces", nil, "")
	defer res.Body.Close()

	assert.Equal(t, http.StatusBadRequest, res.StatusCode)
	assert.False(t, upstreamCalled, "upstream Data Registry API must not be called without a bearer token")
}

func TestDataRegistryProxy_EmptyTokenInIdentity_ReturnsUnauthorized(t *testing.T) {
	// Exercises the handler's own defense-in-depth guard directly, bypassing
	// InjectRequestIdentity, for a RequestIdentity present in context with an empty token.
	var upstreamCalled bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamCalled = true
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	app := newRegistryProxyTestApp(upstream.URL)

	req := httptest.NewRequest(http.MethodGet, "http://bff.example/api/v1/my-project/namespaces", nil)
	ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: ""})
	req = req.WithContext(ctx)

	rr := httptest.NewRecorder()
	app.DataRegistryReverseProxy().ServeHTTP(rr, req)

	assert.Equal(t, http.StatusUnauthorized, rr.Code)
	assert.False(t, upstreamCalled, "upstream Data Registry API must not be called without a bearer token")
}

func TestDataRegistryProxy_UnconfiguredAPIURL_ReturnsServiceUnavailable(t *testing.T) {
	app := newRegistryProxyTestApp("")

	res := doRegistryProxyRequest(t, app, http.MethodGet, "http://bff.example/api/v1/my-project/namespaces", nil, "tok")
	defer res.Body.Close()

	assert.Equal(t, http.StatusServiceUnavailable, res.StatusCode)
}

// TestDataRegistryProxy_MalformedAPIURL_ReturnsServiceUnavailable covers a non-empty but
// structurally invalid configured URL (e.g. a corrupted ConfigMap value or flag), which must be
// rejected the same way as "unconfigured" rather than reaching url.Parse's zero-value behavior.
func TestDataRegistryProxy_MalformedAPIURL_ReturnsServiceUnavailable(t *testing.T) {
	app := newRegistryProxyTestApp("not-a-valid-url")

	res := doRegistryProxyRequest(t, app, http.MethodGet, "http://bff.example/api/v1/my-project/namespaces", nil, "tok")
	defer res.Body.Close()

	assert.Equal(t, http.StatusServiceUnavailable, res.StatusCode)
}

// TestDataRegistryProxy_DiscoveryRoutes covers the non-project-scoped upstream route
// (/v1/config) — with the catchall design it needs no special-casing at all,
// unlike the old per-operation httprouter setup.
func TestDataRegistryProxy_DiscoveryRoutes(t *testing.T) {
	cases := []struct {
		name         string
		bffPath      string
		upstreamPath string
	}{
		{"config", "/api/v1/config", "/v1/config"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var captured capturedUpstreamRequest
			upstream := newStandInDataRegistryServer(&captured, http.StatusOK, `{}`, nil)
			defer upstream.Close()

			app := newRegistryProxyTestApp(upstream.URL)

			res := doRegistryProxyRequest(t, app, http.MethodGet, "http://bff.example"+tc.bffPath, nil, "tok")
			defer res.Body.Close()

			assert.Equal(t, http.StatusOK, res.StatusCode)
			assert.Equal(t, tc.upstreamPath, captured.Path)
		})
	}
}

// TestDataRegistryProxy_OwnHandlersTakePrecedence confirms the BFF's own /api/v1/user and
// /api/v1/namespaces endpoints are NOT swallowed by the Data Registry catchall proxy, even
// though both share the same DataRegistryPathPrefix ("/api/v1").
func TestDataRegistryProxy_OwnHandlersTakePrecedence(t *testing.T) {
	var upstreamCalled bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstreamCalled = true
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	app := newRegistryProxyTestApp(upstream.URL)

	res := doRegistryProxyRequest(t, app, http.MethodGet, "http://bff.example"+UserPath, nil, "tok")
	defer res.Body.Close()

	assert.False(t, upstreamCalled, "the BFF's own /api/v1/user handler must not be shadowed by the Data Registry catchall proxy")
}

func TestDataRegistryProxy_UnreachableUpstream_ReturnsServiceUnavailable(t *testing.T) {
	upstream := newStandInDataRegistryServer(&capturedUpstreamRequest{}, http.StatusOK, "{}", nil)
	upstreamURL := upstream.URL
	upstream.Close() // closed immediately: connections to it will now fail

	app := newRegistryProxyTestApp(upstreamURL)

	res := doRegistryProxyRequest(t, app, http.MethodGet, "http://bff.example/api/v1/my-project/namespaces", nil, "tok")
	defer res.Body.Close()

	assert.Equal(t, http.StatusServiceUnavailable, res.StatusCode)
}
