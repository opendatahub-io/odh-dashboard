package api

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/repositories"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/runtime/schema"
)

func TestGetConnectionCredentialsHandlerReturnsMockCredentials(t *testing.T) {
	app := &App{config: config.EnvConfig{MockHTTPClient: true, MockK8Client: true}, logger: slog.Default(), repositories: repositories.NewRepositories()}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001/credentials?namespace=test-project")

	app.GetConnectionCredentialsHandler(response, request, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}})

	require.Equal(t, http.StatusOK, response.Code)
	require.Equal(t, "no-store", response.Header().Get("Cache-Control"))
	var envelope ConnectionCredentialsResponse
	require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
	require.Equal(t, "postgresql://localhost:5432/database", envelope.Data.Credentials["url"])
}

func TestGetConnectionCredentialsHandlerReadsSecret(t *testing.T) {
	client := &authorizationTestClient{
		allowed:    true,
		secretData: map[string]string{"URI": "postgres://db", "username": "admin"},
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			t.Errorf("unexpected method %s", r.Method)
			http.Error(w, "unexpected method", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, err := w.Write([]byte(`{
			"metadata":{"id":"550e8400-e29b-41d4-a716-446655440001"},
			"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
			"status":{"state":"ready"}
		}`))
		assert.NoError(t, err)
	}))
	defer upstream.Close()

	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001/credentials?namespace=test-project")

	app.GetConnectionCredentialsHandler(response, request, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}})

	require.Equal(t, http.StatusOK, response.Code)
	require.Equal(t, "no-store", response.Header().Get("Cache-Control"))
	var envelope ConnectionCredentialsResponse
	require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
	require.Equal(t, map[string]string{"URI": "postgres://db", "username": "admin"}, envelope.Data.Credentials)
	require.Equal(t, "get", client.verb)
	require.Equal(t, "", client.group)
	require.Equal(t, "secrets", client.resource)
	require.Equal(t, "test-project", client.secretNamespace)
	require.Equal(t, "warehouse", client.secretName)
}

func TestGetConnectionCredentialsHandlerReturnsNotFoundWhenSecretMissing(t *testing.T) {
	client := &authorizationTestClient{allowed: true, secretDataErr: k8s.ErrSecretNotFound}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, err := w.Write([]byte(`{
			"metadata":{"id":"550e8400-e29b-41d4-a716-446655440001"},
			"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
			"status":{"state":"ready"}
		}`))
		assert.NoError(t, err)
	}))
	defer upstream.Close()

	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001/credentials?namespace=test-project")

	app.GetConnectionCredentialsHandler(response, request, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}})

	require.Equal(t, http.StatusNotFound, response.Code)
}

func TestGetConnectionCredentialsHandlerForbiddenWithoutSecretAccess(t *testing.T) {
	client := &authorizationTestClient{
		allowed:             true,
		disallowedResources: map[string]bool{"secrets": true},
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, err := w.Write([]byte(`{
			"metadata":{"id":"550e8400-e29b-41d4-a716-446655440001"},
			"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
			"status":{"state":"ready"}
		}`))
		assert.NoError(t, err)
	}))
	defer upstream.Close()

	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001/credentials?namespace=test-project")

	app.GetConnectionCredentialsHandler(response, request, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}})

	require.Equal(t, http.StatusForbidden, response.Code)
}

func TestGetConnectionCredentialsHandlerForbiddenWhenSecretReadDenied(t *testing.T) {
	// SSAR pre-check passes, but the actual Secret read is rejected by the API
	// server (e.g. an admission policy or an RBAC change after the review).
	client := &authorizationTestClient{
		allowed:       true,
		secretDataErr: k8serrors.NewForbidden(schema.GroupResource{Resource: "secrets"}, "warehouse", errors.New("denied")),
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, err := w.Write([]byte(`{
			"metadata":{"id":"550e8400-e29b-41d4-a716-446655440001"},
			"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
			"status":{"state":"ready"}
		}`))
		assert.NoError(t, err)
	}))
	defer upstream.Close()

	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001/credentials?namespace=test-project")

	app.GetConnectionCredentialsHandler(response, request, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}})

	require.Equal(t, http.StatusForbidden, response.Code)
}

func TestGetConnectionCredentialsHandlerRejectsBinarySecretData(t *testing.T) {
	client := &authorizationTestClient{allowed: true, secretDataErr: k8s.ErrSecretBinaryData}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, err := w.Write([]byte(`{
			"metadata":{"id":"550e8400-e29b-41d4-a716-446655440001"},
			"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
			"status":{"state":"ready"}
		}`))
		assert.NoError(t, err)
	}))
	defer upstream.Close()

	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001/credentials?namespace=test-project")

	app.GetConnectionCredentialsHandler(response, request, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}})

	require.Equal(t, http.StatusUnprocessableEntity, response.Code)
}

func TestGetConnectionCredentialsHandlerReturnsNotFoundForUnknownConnection(t *testing.T) {
	app := &App{config: config.EnvConfig{MockHTTPClient: true, MockK8Client: true}, logger: slog.Default(), repositories: repositories.NewRepositories()}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/550e8400-e29b-41d4-a716-446655440099/credentials?namespace=test-project")

	app.GetConnectionCredentialsHandler(response, request, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440099"}})

	require.Equal(t, http.StatusNotFound, response.Code)
}

func TestGetConnectionCredentialsHandlerForbidden(t *testing.T) {
	client := &authorizationTestClient{allowed: false}
	app := &App{
		repositories:            repositories.NewRepositories(),
		config:                  config.EnvConfig{DataConnectHubAPIURL: "https://example.com"},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: client},
	}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001/credentials?namespace=test-project")

	app.GetConnectionCredentialsHandler(response, request, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}})

	require.Equal(t, http.StatusForbidden, response.Code)
}
