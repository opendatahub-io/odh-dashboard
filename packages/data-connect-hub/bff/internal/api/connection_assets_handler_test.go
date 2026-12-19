package api

import (
	"bytes"
	"context"
	"crypto/x509"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/constants"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/bffclient"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/bffclient/bffmocks"
	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const assetsConnectionID = "550e8400-e29b-41d4-a716-446655440001"
const assetSummaryJSON = `{"uuid":"3fa85f64-5717-4562-b3fc-2c963f66afa7","name":"documents","display_name":"Documents","description":null,"owner":"team","asset_type":"volume","format":"documents","collection":"archive"}`

func connectionAssetsApp(t *testing.T, upstream *httptest.Server, logs io.Writer) *App {
	t.Helper()
	cfg := config.EnvConfig{
		DevMode: true, BFFDataRegistryServiceName: "registry", BFFDataRegistryServicePort: 9143,
		BFFDataRegistryDevURL: upstream.URL + ApiPathPrefix, BFFDataRegistryTimeoutSeconds: 5,
		BFFDataRegistryAuthTokenHeader: "x-forwarded-access-token",
	}
	clients := bffclient.NewDefaultBFFClientConfig()
	require.NoError(t, configureDataRegistryBFF(cfg, clients))
	pool := x509.NewCertPool()
	if upstream.Certificate() != nil {
		pool.AddCert(upstream.Certificate())
	}
	logger := slog.New(slog.NewTextHandler(logs, nil))
	return &App{
		config: cfg, logger: logger,
		kubernetesClientFactory: &authorizationTestFactory{client: &authorizationTestClient{allowed: true}},
		bffClientFactory:        bffclient.NewRealClientFactory(clients, pool, false, logger),
	}
}

func requestConnectionAssets(t *testing.T, app *App, path string, id string) *httptest.ResponseRecorder {
	t.Helper()
	response, request := requestWithIdentity(t, http.MethodGet, path)
	app.GetConnectionAssetsHandler(response, request, httprouter.Params{{Key: "id", Value: id}})
	return response
}

func TestConnectionAssetsForwardsCallerOverTLS(t *testing.T) {
	for _, prefix := range []string{"", PathPrefix} {
		t.Run(prefix, func(t *testing.T) {
			var calls atomic.Int32
			upstream := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if strings.HasSuffix(r.URL.Path, "/healthcheck") {
					w.WriteHeader(http.StatusNotFound) // Advisory health check must not prevent the lookup.
					return
				}
				calls.Add(1)
				assert.Equal(t, http.MethodGet, r.Method)
				assert.Equal(t, "/api/v1/test-project/connections/dch/"+assetsConnectionID+"/assets", r.URL.Path)
				assert.Empty(t, r.URL.RawQuery)
				assert.Equal(t, "test-token", r.Header.Get("x-forwarded-access-token"))
				assert.Empty(t, r.Header.Get("Authorization"))
				assert.Empty(t, r.Header.Get("X-Untrusted"))
				_, err := io.WriteString(w, `{"assets":[`+strings.TrimSuffix(assetSummaryJSON, "}")+`,"credentials":"do-not-expose"}]}`)
				assert.NoError(t, err)
			}))
			defer upstream.Close()
			app := connectionAssetsApp(t, upstream, io.Discard)
			app.kubernetesClientFactory = &assetsIdentityFactory{authorizationTestFactory{client: &authorizationTestClient{allowed: true}}}
			response := httptest.NewRecorder()
			request := httptest.NewRequest(http.MethodGet, prefix+"/api/v1/connections/"+strings.ToUpper(assetsConnectionID)+"/assets?namespace=test-project", nil)
			request.Header.Set("x-forwarded-access-token", "test-token")
			request.Header.Set("X-Untrusted", "do-not-forward")
			app.Routes().ServeHTTP(response, request)
			require.Equal(t, http.StatusOK, response.Code, response.Body.String())
			require.Equal(t, int32(1), calls.Load())
			var result ConnectionAssetsEnvelope
			require.NoError(t, json.Unmarshal(response.Body.Bytes(), &result))
			require.Len(t, result.Data.Assets, 1)
			assert.Equal(t, "Documents", result.Data.Assets[0].DisplayName)
			assert.NotContains(t, response.Body.String(), "credentials")
			client := app.kubernetesClientFactory.(*assetsIdentityFactory).client.(*authorizationTestClient)
			assert.Equal(t, "get", client.verb)
			assert.Equal(t, "dataconnecthub.opendatahub.io", client.group)
			assert.Equal(t, "data-connections", client.resource)
		})
	}
}

type assetsIdentityFactory struct{ authorizationTestFactory }

func (f *assetsIdentityFactory) ExtractRequestIdentity(headers http.Header) (*k8s.RequestIdentity, error) {
	return &k8s.RequestIdentity{UserID: "test-user", Token: headers.Get("x-forwarded-access-token")}, nil
}

func TestConnectionAssetsRejectsRequestsBeforeCallingRegistry(t *testing.T) {
	for _, tc := range []struct {
		name, query, id string
		noToken, denied bool
		status          int
	}{
		{name: "missing namespace", id: assetsConnectionID, status: 400},
		{name: "invalid namespace", query: "?namespace=../other", id: assetsConnectionID, status: 400},
		{name: "invalid UUID", query: "?namespace=test-project", id: "not-a-uuid", status: 400},
		{name: "missing token", query: "?namespace=test-project", id: assetsConnectionID, noToken: true, status: 401},
		{name: "denied connection read", query: "?namespace=test-project", id: assetsConnectionID, denied: true, status: 403},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := &App{logger: slog.Default(), kubernetesClientFactory: &authorizationTestFactory{client: &authorizationTestClient{allowed: !tc.denied}}}
			response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/"+tc.id+"/assets"+tc.query)
			if tc.noToken {
				request = request.WithContext(context.WithValue(request.Context(), constants.RequestIdentityKey, &k8s.RequestIdentity{}))
			}
			// A nil BFF factory would return 503 if validation or authorization did not stop the request.
			app.GetConnectionAssetsHandler(response, request, httprouter.Params{{Key: "id", Value: tc.id}})
			require.Equal(t, tc.status, response.Code, response.Body.String())
		})
	}
}

func TestConnectionAssetsUpstreamResponses(t *testing.T) {
	for _, tc := range []struct {
		name, body             string
		upstreamStatus, status int
	}{
		{"empty", `{"assets":[]}`, 200, 200},
		{"missing array", `{}`, 200, 502},
		{"null array", `{"assets":null}`, 200, 502},
		{"wrong array type", `{"assets":{}}`, 200, 502},
		{"invalid JSON", `{"assets":[`, 200, 502},
		{"empty body", ``, 200, 502},
		{"null asset", `{"assets":[null]}`, 200, 502},
		{"missing summary fields", `{"assets":[{"uuid":"` + assetsConnectionID + `"}]}`, 200, 502},
		{"null field", `{"assets":[` + strings.Replace(assetSummaryJSON, `"owner":"team"`, `"owner":null`, 1) + `]}`, 200, 502},
		{"wrong field type", `{"assets":[` + strings.Replace(assetSummaryJSON, `"owner":"team"`, `"owner":7`, 1) + `]}`, 200, 502},
		{"invalid asset type", `{"assets":[` + strings.Replace(assetSummaryJSON, `"volume"`, `"other"`, 1) + `]}`, 200, 502},
		{"invalid asset UUID", `{"assets":[` + strings.Replace(assetSummaryJSON, `3fa85f64-5717-4562-b3fc-2c963f66afa7`, `bad-id`, 1) + `]}`, 200, 502},
		{"unexpected success status", `{"assets":[]}`, 201, 502},
		{"no content", ``, 204, 502},
		{"bad request", `sensitive upstream diagnostic`, 400, 400},
		{"unauthorized", `sensitive upstream diagnostic`, 401, 401},
		{"forbidden", `sensitive upstream diagnostic`, 403, 403},
		{"unsupported endpoint", `sensitive upstream diagnostic`, 404, 404},
		{"unavailable", `sensitive upstream diagnostic`, 503, 503},
		{"server error", `sensitive upstream diagnostic`, 500, 503},
		{"other error", `sensitive upstream diagnostic`, 429, 502},
	} {
		t.Run(tc.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tc.upstreamStatus)
				_, err := io.WriteString(w, tc.body)
				assert.NoError(t, err)
			}))
			defer upstream.Close()
			var logs bytes.Buffer
			app := connectionAssetsApp(t, upstream, &logs)
			response := requestConnectionAssets(t, app, "/api/v1/connections/"+assetsConnectionID+"/assets?namespace=test-project", assetsConnectionID)
			require.Equal(t, tc.status, response.Code, response.Body.String())
			assert.NotContains(t, response.Body.String()+logs.String(), "sensitive upstream diagnostic")
			if tc.status == 200 {
				assert.JSONEq(t, `{"data":{"assets":[]}}`, response.Body.String())
			} else {
				assert.NotContains(t, response.Body.String(), `"data"`)
			}
		})
	}
}

func TestConnectionAssetsMissingTargetAndConnectionFailure(t *testing.T) {
	upstream := httptest.NewServer(http.NotFoundHandler())
	app := connectionAssetsApp(t, upstream, io.Discard)
	upstream.Close()
	for _, factory := range []bffclient.BFFClientFactory{app.bffClientFactory, bffclient.NewRealClientFactory(bffclient.NewDefaultBFFClientConfig(), nil, false, slog.Default()), nil} {
		app.bffClientFactory = factory
		response := requestConnectionAssets(t, app, "/api/v1/connections/"+assetsConnectionID+"/assets?namespace=test-project", assetsConnectionID)
		require.Equal(t, http.StatusServiceUnavailable, response.Code, response.Body.String())
		assert.Contains(t, response.Body.String(), "REGISTRY_UNAVAILABLE")
	}
}

func TestConnectionAssetsRejectsRedirects(t *testing.T) {
	redirectTarget := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, _ *http.Request) {
		t.Error("redirect target must not receive the user token")
	}))
	defer redirectTarget.Close()
	upstream := httptest.NewServer(http.RedirectHandler(redirectTarget.URL, http.StatusTemporaryRedirect))
	defer upstream.Close()
	app := connectionAssetsApp(t, upstream, io.Discard)
	response := requestConnectionAssets(t, app, "/api/v1/connections/"+assetsConnectionID+"/assets?namespace=test-project", assetsConnectionID)
	require.Equal(t, http.StatusBadGateway, response.Code, response.Body.String())
}

func TestConnectionAssetsRejectsUntrustedTLS(t *testing.T) {
	upstream := httptest.NewTLSServer(http.HandlerFunc(func(_ http.ResponseWriter, _ *http.Request) {
		t.Error("request must not reach an untrusted TLS server")
	}))
	defer upstream.Close()
	app := connectionAssetsApp(t, upstream, io.Discard)
	clients := bffclient.NewDefaultBFFClientConfig()
	require.NoError(t, configureDataRegistryBFF(app.config, clients))
	app.bffClientFactory = bffclient.NewRealClientFactory(clients, x509.NewCertPool(), false, slog.Default())
	response := requestConnectionAssets(t, app, "/api/v1/connections/"+assetsConnectionID+"/assets?namespace=test-project", assetsConnectionID)
	require.Equal(t, http.StatusServiceUnavailable, response.Code, response.Body.String())
}

func TestConnectionAssetsDeadlineAndCancellation(t *testing.T) {
	for _, scenario := range []string{"lookup deadline", "already cancelled", "cancelled during lookup", "parent deadline"} {
		t.Run(scenario, func(t *testing.T) {
			started := make(chan struct{})
			cancelled := make(chan struct{}, 1)
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if strings.HasSuffix(r.URL.Path, "/healthcheck") {
					w.WriteHeader(404)
					return
				}
				close(started)
				<-r.Context().Done()
				cancelled <- struct{}{}
			}))
			defer upstream.Close()
			app := connectionAssetsApp(t, upstream, io.Discard)
			app.config.BFFDataRegistryTimeoutSeconds = 1
			response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/"+assetsConnectionID+"/assets?namespace=test-project")
			ctx, cancel := context.WithCancel(request.Context())
			if scenario == "parent deadline" {
				cancel()
				ctx, cancel = context.WithTimeout(request.Context(), 100*time.Millisecond)
			}
			defer cancel()
			if scenario == "already cancelled" {
				cancel()
			}
			if scenario == "cancelled during lookup" {
				go func() {
					select {
					case <-started:
						cancel()
					case <-ctx.Done():
					}
				}()
			}
			app.GetConnectionAssetsHandler(response, request.WithContext(ctx), httprouter.Params{{Key: "id", Value: assetsConnectionID}})
			if scenario == "lookup deadline" {
				require.Equal(t, http.StatusGatewayTimeout, response.Code, response.Body.String())
				assert.Contains(t, response.Body.String(), "REGISTRY_TIMEOUT")
			} else {
				assert.Empty(t, response.Body.String(), "cancelled callers must not receive a response payload")
				assert.Empty(t, response.Header())
			}
			if scenario != "already cancelled" {
				select {
				case <-cancelled:
				case <-time.After(5 * time.Second):
					t.Fatal("upstream request was not cancelled")
				}
			}
		})
	}
}

func TestConnectionAssetsMocks(t *testing.T) {
	clients := bffclient.NewDefaultBFFClientConfig()
	clients.ServiceConfigs[bffclient.BFFTargetDataRegistry] = &bffclient.BFFServiceConfig{Target: bffclient.BFFTargetDataRegistry}
	app := &App{
		config: config.EnvConfig{MockK8Client: true, MockBFFClients: true, BFFDataRegistryTimeoutSeconds: 5}, logger: slog.Default(),
		bffClientFactory: bffmocks.NewMockClientFactory(clients, slog.Default()),
	}
	// Endpoint mock mode must not dispatch through the generic client.
	client := app.bffClientFactory.CreateClient(bffclient.BFFTargetDataRegistry, "test-token").(*bffmocks.MockBFFClient)
	client.CallHandler = func(context.Context, string, string, interface{}, interface{}) error {
		t.Fatal("endpoint mock must not call the generic inter-BFF client")
		return nil
	}
	for _, id := range []string{assetsConnectionID, strings.ToUpper(assetsConnectionID), "550e8400-e29b-41d4-a716-446655440099"} {
		t.Run(id, func(t *testing.T) {
			response := requestConnectionAssets(t, app, "/api/v1/connections/"+id+"/assets?namespace=test-project", id)
			require.Equal(t, 200, response.Code, response.Body.String())
			var result ConnectionAssetsEnvelope
			require.NoError(t, json.Unmarshal(response.Body.Bytes(), &result))
			if strings.ToLower(id) == assetsConnectionID {
				require.Len(t, result.Data.Assets, 2)
				assert.Equal(t, "volume", result.Data.Assets[0].AssetType)
				assert.Equal(t, "table", result.Data.Assets[1].AssetType)
			} else {
				assert.JSONEq(t, `{"data":{"assets":[]}}`, response.Body.String())
			}
		})
	}

	app.config.MockK8Client = false
	app.kubernetesClientFactory = &authorizationTestFactory{client: &authorizationTestClient{allowed: false}}
	response := requestConnectionAssets(t, app, "/api/v1/connections/"+assetsConnectionID+"/assets?namespace=test-project", assetsConnectionID)
	require.Equal(t, http.StatusForbidden, response.Code, response.Body.String())
}
