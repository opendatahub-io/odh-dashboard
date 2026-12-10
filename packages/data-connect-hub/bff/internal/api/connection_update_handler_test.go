package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/constants"
	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/repositories"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/runtime/schema"
)

const testConnectionID = "550e8400-e29b-41d4-a716-446655440001"

func requestWithIdentityAndBody(t *testing.T, method, path, body string) (*httptest.ResponseRecorder, *http.Request) {
	t.Helper()
	identity := &k8s.RequestIdentity{UserID: "test-user", Token: "test-token"}
	ctx := context.WithValue(context.Background(), constants.RequestIdentityKey, identity)
	req := httptest.NewRequest(method, path, strings.NewReader(body)).WithContext(ctx)
	req.Header.Set("Content-Type", "application/json")
	return httptest.NewRecorder(), req
}

func TestUpdateConnectionHandlerUpdatesMockConnection(t *testing.T) {
	app := &App{config: config.EnvConfig{MockHTTPClient: true, MockK8Client: true}, logger: slog.Default(), repositories: repositories.NewRepositories()}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"name":"warehouse-renamed","description":"Updated","properties":{"region":"us-east-2"}}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusOK, response.Code)
	var envelope ConnectionResponse
	require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
	require.Equal(t, "warehouse-renamed", envelope.Data.Resource.Name)
	require.NotNil(t, envelope.Data.Resource.Description)
	require.Equal(t, "Updated", *envelope.Data.Resource.Description)
	require.Equal(t, map[string]string{"region": "us-east-2"}, envelope.Data.Resource.Properties)
}

func TestUpdateConnectionHandlerClearsDescription(t *testing.T) {
	app := &App{config: config.EnvConfig{MockHTTPClient: true, MockK8Client: true}, logger: slog.Default(), repositories: repositories.NewRepositories()}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"description":null}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusOK, response.Code)
	var envelope ConnectionResponse
	require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
	require.Nil(t, envelope.Data.Resource.Description)
}

func TestUpdateConnectionHandlerPreservesDescriptionWhenOmitted(t *testing.T) {
	app := &App{config: config.EnvConfig{MockHTTPClient: true, MockK8Client: true}, logger: slog.Default(), repositories: repositories.NewRepositories()}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"name":"warehouse-renamed"}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusOK, response.Code)
	var envelope ConnectionResponse
	require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
	require.NotNil(t, envelope.Data.Resource.Description)
	require.Equal(t, "Sales data warehouse", *envelope.Data.Resource.Description)
}

func TestUpdateConnectionHandlerRemovesMissingProperties(t *testing.T) {
	var patchedBody map[string]any
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.Method {
		case http.MethodGet:
			_, err := w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{"keep":"1","remove":"2"}},
				"status":{"state":"ready"}
			}`))
			assert.NoError(t, err)
		case http.MethodPatch:
			body, err := io.ReadAll(r.Body)
			assert.NoError(t, err)
			assert.NoError(t, json.Unmarshal(body, &patchedBody))
			_, err = w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{"keep":"1"}},
				"status":{"state":"ready"}
			}`))
			assert.NoError(t, err)
		default:
			t.Errorf("unexpected method %s", r.Method)
			http.Error(w, "unexpected method", http.StatusInternalServerError)
			return
		}
	}))
	defer upstream.Close()

	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: &authorizationTestClient{allowed: true}},
	}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"name":"warehouse","properties":{"keep":"1"}}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusOK, response.Code)
	require.Equal(t, map[string]any{"keep": "1", "remove": nil}, patchedBody["properties"])
}

func TestUpdateConnectionHandlerDoesNotPatchWhenSecretAccessDenied(t *testing.T) {
	patchCalled := false
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.Method {
		case http.MethodGet:
			_, err := w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
				"status":{"state":"ready"}
			}`))
			assert.NoError(t, err)
		case http.MethodPatch:
			patchCalled = true
			_, err := w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
				"status":{"state":"ready"}
			}`))
			assert.NoError(t, err)
		default:
			t.Errorf("unexpected method %s", r.Method)
			http.Error(w, "unexpected method", http.StatusInternalServerError)
			return
		}
	}))
	defer upstream.Close()

	client := &authorizationTestClient{
		allowed:             true,
		disallowedResources: map[string]bool{"secrets": true},
	}
	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"name":"warehouse","credentials":{"URI":"postgres://new"}}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusForbidden, response.Code)
	require.False(t, patchCalled)
}

func TestUpdateConnectionHandlerRejectsBinarySecretData(t *testing.T) {
	patchCalled := false
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.Method {
		case http.MethodGet:
			_, err := w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
				"status":{"state":"ready"}
			}`))
			assert.NoError(t, err)
		case http.MethodPatch:
			patchCalled = true
			_, err := w.Write([]byte(`{}`))
			assert.NoError(t, err)
		default:
			t.Errorf("unexpected method %s", r.Method)
			http.Error(w, "unexpected method", http.StatusInternalServerError)
			return
		}
	}))
	defer upstream.Close()

	client := &authorizationTestClient{allowed: true, updateErr: k8s.ErrSecretBinaryData}
	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"name":"warehouse-renamed","credentials":{"URI":"postgres://new"}}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusUnprocessableEntity, response.Code)
	require.False(t, patchCalled)
	require.Empty(t, client.updatedSecrets)
}

func TestUpdateConnectionHandlerCredentialsOnlyRefreshesMetadata(t *testing.T) {
	var patchedBody map[string]any
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.Method {
		case http.MethodGet:
			_, err := w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `","updated_at":"2026-09-08T16:00:00Z"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
				"status":{"state":"ready","updated_at":"2026-09-08T16:00:00Z"}
			}`))
			assert.NoError(t, err)
		case http.MethodPatch:
			body, err := io.ReadAll(r.Body)
			assert.NoError(t, err)
			assert.NoError(t, json.Unmarshal(body, &patchedBody))
			_, err = w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `","updated_at":"2026-09-08T16:05:00Z"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
				"status":{"state":"ready","updated_at":"2026-09-08T16:00:00Z"}
			}`))
			assert.NoError(t, err)
		default:
			t.Errorf("unexpected method %s", r.Method)
			http.Error(w, "unexpected method", http.StatusInternalServerError)
			return
		}
	}))
	defer upstream.Close()

	client := &authorizationTestClient{
		allowed:    true,
		secretData: map[string]string{"URI": "postgres://old"},
	}
	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"credentials":{"URI":"postgres://new"}}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusOK, response.Code)
	require.Equal(t, map[string]any{"properties": map[string]any{}}, patchedBody)
	require.Equal(t, map[string]string{"URI": "postgres://new"}, client.updatedSecret)
	var envelope ConnectionResponse
	require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
	require.Equal(t, "2026-09-08T16:05:00Z", envelope.Data.Metadata.UpdatedAt)
	require.Equal(t, "ready", envelope.Data.Status.State)
	require.Equal(t, "2026-09-08T16:00:00Z", envelope.Data.Status.UpdatedAt)
}

func TestUpdateConnectionHandlerDoesNotPatchWhenSecretUpdateFails(t *testing.T) {
	patchCalled := false
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.Method {
		case http.MethodGet:
			_, err := w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
				"status":{"state":"ready"}
			}`))
			assert.NoError(t, err)
		case http.MethodPatch:
			patchCalled = true
			_, err := w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `"},
				"resource":{"name":"warehouse-renamed","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
				"status":{"state":"ready"}
			}`))
			assert.NoError(t, err)
		default:
			t.Errorf("unexpected method %s", r.Method)
			http.Error(w, "unexpected method", http.StatusInternalServerError)
			return
		}
	}))
	defer upstream.Close()

	client := &authorizationTestClient{
		allowed:    true,
		secretData: map[string]string{"URI": "postgres://old"},
		updateErr:  errors.New("secret is immutable"),
	}
	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"name":"warehouse-renamed","credentials":{"URI":"postgres://new"}}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusInternalServerError, response.Code)
	require.False(t, patchCalled)
	require.Empty(t, client.updatedSecrets)
	require.Equal(t, map[string]string{"URI": "postgres://new"}, client.updatedSecret)
}

func TestUpdateConnectionHandlerForbiddenWhenSecretUpdateDenied(t *testing.T) {
	patchCalled := false
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.Method {
		case http.MethodGet:
			_, err := w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
				"status":{"state":"ready"}
			}`))
			assert.NoError(t, err)
		case http.MethodPatch:
			patchCalled = true
			w.WriteHeader(http.StatusInternalServerError)
		default:
			t.Errorf("unexpected method %s", r.Method)
			http.Error(w, "unexpected method", http.StatusInternalServerError)
			return
		}
	}))
	defer upstream.Close()

	// SSAR pre-check passes, but the actual Secret write is rejected by the API
	// server (e.g. an admission policy or an RBAC change after the review).
	client := &authorizationTestClient{
		allowed:   true,
		updateErr: k8serrors.NewForbidden(schema.GroupResource{Resource: "secrets"}, "warehouse", errors.New("denied")),
	}
	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"name":"warehouse-renamed","credentials":{"URI":"postgres://new"}}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusForbidden, response.Code)
	require.False(t, patchCalled)
	require.Empty(t, client.updatedSecrets)
}

func TestUpdateConnectionHandlerRestoresCredentialsOnPreSendTransportFailure(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			t.Errorf("unexpected method %s", r.Method)
			http.Error(w, "unexpected method", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, err := w.Write([]byte(`{
			"metadata":{"id":"` + testConnectionID + `"},
			"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
			"status":{"state":"ready"}
		}`))
		assert.NoError(t, err)
	}))
	defer upstream.Close()

	var dialCount atomic.Int32
	transport := &http.Transport{
		DisableKeepAlives: true,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			if dialCount.Add(1) == 1 {
				var dialer net.Dialer
				return dialer.DialContext(ctx, network, addr)
			}
			return nil, errors.New("dial refused")
		},
	}
	client := &authorizationTestClient{
		allowed:    true,
		secretData: map[string]string{"URI": "postgres://old"},
	}
	app := &App{
		repositories:                repositories.NewRepositories(),
		config:                      config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                      slog.Default(),
		kubernetesClientFactory:     &authorizationTestFactory{client: client},
		dataConnectHubHTTPTransport: transport,
	}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"name":"warehouse-renamed","credentials":{"URI":"postgres://new"}}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusInternalServerError, response.Code)
	require.Len(t, client.updatedSecrets, 1)
	require.Len(t, client.restoredSecrets, 1)
	require.Equal(t, map[string]string{"URI": "postgres://old"}, client.restoredSecrets[0])
}

func TestUpdateConnectionHandlerDoesNotRestoreSecretOnAmbiguousFailure(t *testing.T) {
	for _, tc := range []struct {
		name        string
		patchStatus int
		patchBody   string
	}{
		{name: "upstream server error", patchStatus: http.StatusInternalServerError, patchBody: `{"error":{"code":"500","message":"update failed"}}`},
		{name: "malformed success response", patchStatus: http.StatusOK, patchBody: `not-json`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				switch r.Method {
				case http.MethodGet:
					_, err := w.Write([]byte(`{
						"metadata":{"id":"` + testConnectionID + `"},
						"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
						"status":{"state":"ready"}
					}`))
					assert.NoError(t, err)
				case http.MethodPatch:
					w.WriteHeader(tc.patchStatus)
					_, err := w.Write([]byte(tc.patchBody))
					assert.NoError(t, err)
				default:
					t.Errorf("unexpected method %s", r.Method)
					http.Error(w, "unexpected method", http.StatusInternalServerError)
					return
				}
			}))
			defer upstream.Close()

			client := &authorizationTestClient{
				allowed:    true,
				secretData: map[string]string{"URI": "postgres://old"},
			}
			app := &App{
				repositories:            repositories.NewRepositories(),
				config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
				logger:                  slog.Default(),
				kubernetesClientFactory: &authorizationTestFactory{client: client},
			}
			response, request := requestWithIdentityAndBody(
				t,
				http.MethodPatch,
				"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
				`{"name":"warehouse-renamed","description":"Updated","properties":{"region":"us-east-2"},"credentials":{"URI":"postgres://new"}}`,
			)

			app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

			require.Equal(t, http.StatusInternalServerError, response.Code)
			require.Len(t, client.updatedSecrets, 1)
			require.Equal(t, map[string]string{"URI": "postgres://new"}, client.updatedSecrets[0])
			require.Empty(t, client.restoreVersions)
			require.Empty(t, client.restoredSecrets)
		})
	}
}

func TestUpdateConnectionHandlerRestoresSecretWhenPatchFails(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.Method {
		case http.MethodGet:
			_, err := w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
				"status":{"state":"ready"}
			}`))
			assert.NoError(t, err)
		case http.MethodPatch:
			w.WriteHeader(http.StatusBadRequest)
			_, err := w.Write([]byte(`{"error":{"code":"500","message":"update failed"}}`))
			assert.NoError(t, err)
		default:
			t.Errorf("unexpected method %s", r.Method)
			http.Error(w, "unexpected method", http.StatusInternalServerError)
			return
		}
	}))
	defer upstream.Close()

	interveningCredentials := map[string]string{"URI": "postgres://intervening"}
	client := &authorizationTestClient{allowed: true, secretData: interveningCredentials}
	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"name":"warehouse-renamed","credentials":{"URI":"postgres://new"}}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	// The rollback must restore the data replaced by the successful secret write,
	// not an older snapshot captured before an intervening update.

	require.Equal(t, http.StatusBadRequest, response.Code)
	require.Len(t, client.updatedSecrets, 1)
	require.Equal(t, map[string]string{"URI": "postgres://new"}, client.updatedSecrets[0])
	require.Len(t, client.restoredSecrets, 1)
	require.Equal(t, interveningCredentials, client.restoredSecrets[0])
	require.Equal(t, []string{"version-1"}, client.restoreVersions)
}

func TestUpdateConnectionHandlerRestoresSecretWhenRejectionBodyUnreadable(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet:
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
				"status":{"state":"ready"}
			}`))
		case http.MethodPatch:
			// A definitive rejection whose body cannot be fully read (truncated).
			hijacker, ok := w.(http.Hijacker)
			if !ok {
				return
			}
			conn, buf, err := hijacker.Hijack()
			if err != nil {
				return
			}
			_, _ = buf.WriteString("HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: 1024\r\n\r\n{\"error\":")
			_ = buf.Flush()
			_ = conn.Close()
		default:
			http.Error(w, "unexpected method", http.StatusInternalServerError)
		}
	}))
	defer upstream.Close()

	client := &authorizationTestClient{
		allowed:    true,
		secretData: map[string]string{"URI": "postgres://old"},
	}
	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"name":"warehouse-renamed","credentials":{"URI":"postgres://new"}}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusBadRequest, response.Code)
	require.Len(t, client.restoredSecrets, 1)
	require.Equal(t, map[string]string{"URI": "postgres://old"}, client.restoredSecrets[0])
}

func TestUpdateConnectionHandlerSkipsRollbackWithoutSnapshot(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.Method {
		case http.MethodGet:
			_, err := w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
				"status":{"state":"ready"}
			}`))
			assert.NoError(t, err)
		case http.MethodPatch:
			w.WriteHeader(http.StatusBadRequest)
			_, err := w.Write([]byte(`{"error":{"code":"500","message":"update failed"}}`))
			assert.NoError(t, err)
		default:
			t.Errorf("unexpected method %s", r.Method)
			http.Error(w, "unexpected method", http.StatusInternalServerError)
			return
		}
	}))
	defer upstream.Close()

	// A successful secret write that captured no previous-data snapshot (nil)
	// must not be rolled back; restoring a nil snapshot would erase the secret.
	client := &authorizationTestClient{allowed: true, secretData: nil}
	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"name":"warehouse-renamed","credentials":{"URI":"postgres://new"}}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusBadRequest, response.Code)
	require.Len(t, client.updatedSecrets, 1)
	require.Empty(t, client.restoreVersions)
	require.Empty(t, client.restoredSecrets)
}

func TestUpdateConnectionHandlerSkipsRollbackWhenSecretVersionChanged(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.Method {
		case http.MethodGet:
			_, err := w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
				"status":{"state":"ready"}
			}`))
			assert.NoError(t, err)
		case http.MethodPatch:
			w.WriteHeader(http.StatusBadRequest)
			_, err := w.Write([]byte(`{"error":{"code":"500","message":"update failed"}}`))
			assert.NoError(t, err)
		default:
			t.Errorf("unexpected method %s", r.Method)
			http.Error(w, "unexpected method", http.StatusInternalServerError)
			return
		}
	}))
	defer upstream.Close()

	client := &authorizationTestClient{
		allowed:       true,
		secretData:    map[string]string{"URI": "postgres://old"},
		secretVersion: "version-a",
		restoreErr:    k8s.ErrSecretVersionConflict,
	}
	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"name":"warehouse-renamed","credentials":{"URI":"postgres://new"}}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusBadRequest, response.Code)
	require.Len(t, client.updatedSecrets, 1)
	require.Equal(t, []string{"version-a"}, client.restoreVersions)
	require.Empty(t, client.restoredSecrets)
}

func TestUpdateConnectionHandlerDoesNotRestoreSecretOnAmbiguousPatchFailure(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.Method {
		case http.MethodGet:
			_, err := w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
				"status":{"state":"ready"}
			}`))
			assert.NoError(t, err)
		case http.MethodPatch:
			w.WriteHeader(http.StatusInternalServerError)
			_, err := w.Write([]byte(`{"error":{"code":"500","message":"update failed"}}`))
			assert.NoError(t, err)
		default:
			t.Errorf("unexpected method %s", r.Method)
			http.Error(w, "unexpected method", http.StatusInternalServerError)
			return
		}
	}))
	defer upstream.Close()

	client := &authorizationTestClient{
		allowed:    true,
		secretData: map[string]string{"URI": "postgres://old"},
	}
	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"name":"warehouse-renamed","credentials":{"URI":"postgres://new"}}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusInternalServerError, response.Code)
	require.Len(t, client.updatedSecrets, 1)
	require.Empty(t, client.restoredSecrets)
}

func TestUpdateConnectionHandlerValidatesRequest(t *testing.T) {
	tests := []struct {
		name string
		body string
	}{
		{name: "empty name", body: `{"name":""}`},
		{name: "invalid name", body: `{"name":"Not_Valid"}`},
		{name: "invalid description type", body: `{"description":42}`},
		{name: "no changes", body: `{}`},
		{name: "empty credentials", body: `{"credentials":{}}`},
		{name: "invalid credential key", body: `{"credentials":{"bad/key":"value"}}`},
		{name: "null credential member", body: `{"credentials":{"URI":null}}`},
		{name: "null property member", body: `{"properties":{"region":null}}`},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			app := &App{config: config.EnvConfig{MockHTTPClient: true, MockK8Client: true}, logger: slog.Default(), repositories: repositories.NewRepositories()}
			response, request := requestWithIdentityAndBody(
				t,
				http.MethodPatch,
				"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
				tt.body,
			)

			app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

			assert.Equal(t, http.StatusBadRequest, response.Code)
		})
	}
}

func TestUpdateConnectionHandlerForwardsPatchAndUpdatesSecret(t *testing.T) {
	var patchedBody map[string]any
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.Method {
		case http.MethodGet:
			_, err := w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
				"status":{"state":"ready"}
			}`))
			assert.NoError(t, err)
		case http.MethodPatch:
			assert.Equal(t, "/api/v1alpha1/data/connections/"+testConnectionID, r.URL.Path)
			body, err := io.ReadAll(r.Body)
			assert.NoError(t, err)
			assert.NoError(t, json.Unmarshal(body, &patchedBody))
			_, err = w.Write([]byte(`{
				"metadata":{"id":"` + testConnectionID + `"},
				"resource":{"name":"warehouse-renamed","description":"Updated","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{"region":"us-east-2"}},
				"status":{"state":"ready"}
			}`))
			assert.NoError(t, err)
		default:
			t.Errorf("unexpected method %s", r.Method)
			http.Error(w, "unexpected method", http.StatusInternalServerError)
			return
		}
	}))
	defer upstream.Close()

	client := &authorizationTestClient{allowed: true}
	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"name":"warehouse-renamed","description":"Updated","properties":{"region":"us-east-2"},"credentials":{"URI":"postgres://new"}}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusOK, response.Code)
	require.Equal(t, map[string]any{
		"name":        "warehouse-renamed",
		"description": "Updated",
		"properties":  map[string]any{"region": "us-east-2"},
	}, patchedBody)
	require.Equal(t, "update", client.verb)
	require.Equal(t, "secrets", client.resource)
	require.Equal(t, map[string]string{"URI": "postgres://new"}, client.updatedSecret)
}

func TestUpdateConnectionHandlerRequiresUpdatePermission(t *testing.T) {
	client := &authorizationTestClient{allowed: false}
	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: "https://example.com"},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/"+testConnectionID+"?namespace=test-project",
		`{"name":"warehouse-renamed"}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: testConnectionID}})

	require.Equal(t, http.StatusForbidden, response.Code)
	require.Equal(t, "update", client.verb)
	require.Equal(t, "data-connections", client.resource)
}

func TestUpdateConnectionHandlerRejectsInvalidPathID(t *testing.T) {
	app := &App{config: config.EnvConfig{MockHTTPClient: true, MockK8Client: true}, logger: slog.Default(), repositories: repositories.NewRepositories()}
	response, request := requestWithIdentityAndBody(
		t,
		http.MethodPatch,
		"/api/v1/connections/invalid-id?namespace=test-project",
		`{"name":"warehouse-renamed"}`,
	)

	app.UpdateConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: "invalid-id"}})

	require.Equal(t, http.StatusBadRequest, response.Code)
}
