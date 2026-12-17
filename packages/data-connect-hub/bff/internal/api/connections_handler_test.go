package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/constants"
	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/repositories"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
)

type authorizationTestClient struct {
	allowed             bool
	err                 error
	token               string
	secretExists        bool
	secretErr           error
	secretData          map[string]string
	secretDataErr       error
	secretNamespace     string
	secretName          string
	updatedSecret       map[string]string
	updatedSecrets      []map[string]string
	secretVersion       string
	updateErr           error
	restoredSecrets     []map[string]string
	restoreVersions     []string
	restoreErr          error
	disallowedResources map[string]bool
	verb                string
	group               string
	resource            string
}

func (c *authorizationTestClient) GetNamespaces(context.Context, *k8s.RequestIdentity) ([]corev1.Namespace, error) {
	return nil, nil
}

func (c *authorizationTestClient) CanAccessResource(_ context.Context, _ *k8s.RequestIdentity, _ string, verb, group, resource string) (bool, error) {
	c.verb = verb
	c.group = group
	c.resource = resource
	if c.disallowedResources[resource] {
		return false, c.err
	}
	return c.allowed, c.err
}

func (c *authorizationTestClient) IsClusterAdmin(context.Context, *k8s.RequestIdentity) (bool, error) {
	return false, nil
}
func (c *authorizationTestClient) GetUser(*k8s.RequestIdentity) (string, error) {
	return "test-user", nil
}
func (c *authorizationTestClient) BearerToken() (string, error) { return c.token, nil }

func (c *authorizationTestClient) SecretExists(_ context.Context, _ string, _ string) (bool, error) {
	return c.secretExists, c.secretErr
}

func (c *authorizationTestClient) GetSecretData(_ context.Context, namespace, name string) (map[string]string, error) {
	c.secretNamespace = namespace
	c.secretName = name
	return c.secretData, c.secretDataErr
}

func (c *authorizationTestClient) UpdateSecretData(_ context.Context, _ string, _ string, data map[string]string) (string, map[string]string, error) {
	c.updatedSecret = data
	if c.updateErr != nil {
		return "", nil, c.updateErr
	}
	c.updatedSecrets = append(c.updatedSecrets, data)
	version := c.secretVersion
	if version == "" {
		version = "version-1"
	}
	return version, c.secretData, nil
}

func (c *authorizationTestClient) RestoreSecretData(_ context.Context, _ string, _ string, expectedVersion string, data map[string]string) error {
	c.restoreVersions = append(c.restoreVersions, expectedVersion)
	if c.restoreErr != nil {
		return c.restoreErr
	}
	c.restoredSecrets = append(c.restoredSecrets, data)
	return nil
}

type authorizationTestFactory struct{ client k8s.KubernetesClientInterface }

func (f *authorizationTestFactory) GetClient(context.Context) (k8s.KubernetesClientInterface, error) {
	return f.client, nil
}

func (f *authorizationTestFactory) ExtractRequestIdentity(http.Header) (*k8s.RequestIdentity, error) {
	return &k8s.RequestIdentity{UserID: "test-user"}, nil
}

func (f *authorizationTestFactory) ValidateRequestIdentity(*k8s.RequestIdentity) error { return nil }

func requestWithIdentity(t *testing.T, method, path string) (*httptest.ResponseRecorder, *http.Request) {
	t.Helper()
	identity := &k8s.RequestIdentity{UserID: "test-user", Token: "test-token"}
	ctx := context.WithValue(context.Background(), constants.RequestIdentityKey, identity)
	req := httptest.NewRequest(method, path, nil).WithContext(ctx)
	return httptest.NewRecorder(), req
}

func TestGetConnectionsHandlerReturnsMockConnections(t *testing.T) {
	app := &App{config: config.EnvConfig{MockHTTPClient: true, MockK8Client: true}, logger: slog.Default()}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections?namespace=test-project")

	app.GetConnectionsHandler(response, request, httprouter.Params{})

	require.Equal(t, http.StatusOK, response.Code)
	body, err := io.ReadAll(response.Body)
	require.NoError(t, err)
	var envelope ConnectionsEnvelope
	require.NoError(t, json.Unmarshal(body, &envelope))
	require.Len(t, envelope.Data, 2)
	require.Equal(t, "warehouse", envelope.Data[0].Resource.Name)
	require.NotNil(t, envelope.Data[0].Resource.Description)
	require.Equal(t, "Sales data warehouse", *envelope.Data[0].Resource.Description)
	require.Nil(t, envelope.Data[1].Resource.Description)
}

func TestGetConnectionsHandlerNormalizesMissingProperties(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, err := w.Write([]byte(`{"items":[{
			"metadata":{"id":"550e8400-e29b-41d4-a716-446655440001"},
			"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"}},
			"status":{"state":"ready"}
		}]}`))
		require.NoError(t, err)
	}))
	defer upstream.Close()

	app := &App{
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: &authorizationTestClient{allowed: true}},
		repositories:            repositories.NewRepositories(),
	}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections?namespace=test-project")

	app.GetConnectionsHandler(response, request, httprouter.Params{})

	require.Equal(t, http.StatusOK, response.Code)
	body, err := io.ReadAll(response.Body)
	require.NoError(t, err)
	var envelope ConnectionsEnvelope
	require.NoError(t, json.Unmarshal(body, &envelope))
	require.Len(t, envelope.Data, 1)
	require.Equal(t, "warehouse", envelope.Data[0].Resource.CredentialsRef.Secret)
	require.Equal(t, map[string]string{}, envelope.Data[0].Resource.Properties)
}

func TestGetConnectionHandlerReturnsMockConnection(t *testing.T) {
	app := &App{config: config.EnvConfig{MockHTTPClient: true, MockK8Client: true}, logger: slog.Default()}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001?namespace=test-project")

	app.GetConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}})

	require.Equal(t, http.StatusOK, response.Code)
	var envelope ConnectionResponse
	require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
	require.Equal(t, "550e8400-e29b-41d4-a716-446655440001", envelope.Data.Metadata.ID)
	require.Equal(t, "warehouse", envelope.Data.Resource.Name)
	require.Equal(t, "2026-09-07T16:00:00Z", envelope.Data.Metadata.CreatedAt)
	require.Equal(t, "2026-09-08T16:00:00Z", envelope.Data.Metadata.UpdatedAt)
}

func TestGetConnectionHandlerNormalizesUUIDCasingInMockMode(t *testing.T) {
	app := &App{config: config.EnvConfig{MockHTTPClient: true, MockK8Client: true}, logger: slog.Default()}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/550E8400-E29B-41D4-A716-446655440001?namespace=test-project")

	app.GetConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: "550E8400-E29B-41D4-A716-446655440001"}})

	require.Equal(t, http.StatusOK, response.Code)
	var envelope ConnectionResponse
	require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
	require.Equal(t, "550e8400-e29b-41d4-a716-446655440001", envelope.Data.Metadata.ID)
}

func TestGetConnectionHandlerReturnsNotFoundInMockMode(t *testing.T) {
	app := &App{config: config.EnvConfig{MockHTTPClient: true, MockK8Client: true}, logger: slog.Default()}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/550e8400-e29b-41d4-a716-446655440009?namespace=test-project")

	app.GetConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440009"}})

	require.Equal(t, http.StatusNotFound, response.Code)
}

func TestGetConnectionHandlerValidatesRequest(t *testing.T) {
	tests := []struct {
		name   string
		path   string
		params httprouter.Params
	}{
		{name: "missing namespace", path: "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001", params: httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}}},
		{name: "invalid namespace", path: "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001?namespace=Not_Valid", params: httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}}},
		{name: "missing connection id", path: "/api/v1/connections/?namespace=test-project"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			app := &App{config: config.EnvConfig{MockHTTPClient: true, MockK8Client: true}, logger: slog.Default()}
			response, request := requestWithIdentity(t, http.MethodGet, tt.path)

			app.GetConnectionHandler(response, request, tt.params)

			require.Equal(t, http.StatusBadRequest, response.Code)
		})
	}
}

func TestConnectionMutationHandlersRejectInvalidPathIDs(t *testing.T) {
	app := &App{config: config.EnvConfig{MockHTTPClient: true, MockK8Client: true}, logger: slog.Default()}
	tests := []struct {
		name   string
		method string
		path   string
		invoke func(*App, *httptest.ResponseRecorder, *http.Request, httprouter.Params)
	}{
		{
			name:   "get connection",
			method: http.MethodGet,
			path:   "/api/v1/connections/invalid-id?namespace=test-project",
			invoke: func(app *App, w *httptest.ResponseRecorder, r *http.Request, p httprouter.Params) {
				app.GetConnectionHandler(w, r, p)
			},
		},
		{
			name:   "delete connection",
			method: http.MethodDelete,
			path:   "/api/v1/connections/invalid-id?namespace=test-project",
			invoke: func(app *App, w *httptest.ResponseRecorder, r *http.Request, p httprouter.Params) {
				app.DeleteConnectionHandler(w, r, p)
			},
		},
		{
			name:   "verify connection readiness",
			method: http.MethodPost,
			path:   "/api/v1/connections/invalid-id/readiness?namespace=test-project",
			invoke: func(app *App, w *httptest.ResponseRecorder, r *http.Request, p httprouter.Params) {
				app.CheckConnectionReadinessHandler(w, r, p)
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			response, request := requestWithIdentity(t, tt.method, tt.path)

			tt.invoke(app, response, request, httprouter.Params{{Key: "id", Value: "invalid-id"}})

			require.Equal(t, http.StatusBadRequest, response.Code)
		})
	}
}

func TestGetConnectionHandlerForwardsUpstreamRequest(t *testing.T) {
	var requestedPath string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestedPath = r.URL.EscapedPath()
		require.Equal(t, "Bearer test-token", r.Header.Get("Authorization"))
		require.Equal(t, "test-project", r.Header.Get("X-Tenant-ID"))
		require.Equal(t, "test-user", r.Header.Get("X-Remote-User"))
		w.Header().Set("Content-Type", "application/json")
		_, err := w.Write([]byte(`{
			"metadata":{"id":"550e8400-e29b-41d4-a716-446655440001","tenant_id":"test-project","created_at":"2026-09-07T16:00:00Z","updated_at":"2026-09-08T16:00:00Z"},
			"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{}},
			"status":{"state":"ready"}
		}`))
		require.NoError(t, err)
	}))
	defer upstream.Close()

	app := &App{
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: &authorizationTestClient{allowed: true}},
		repositories:            repositories.NewRepositories(),
	}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001?namespace=test-project")

	app.GetConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}})

	require.Equal(t, http.StatusOK, response.Code)
	require.Equal(t, "/api/v1alpha1/data/connections/550e8400-e29b-41d4-a716-446655440001", requestedPath)
	responseBody, err := io.ReadAll(response.Body)
	require.NoError(t, err)
	var envelope ConnectionResponse
	require.NoError(t, json.Unmarshal(responseBody, &envelope))
	require.Equal(t, "warehouse", envelope.Data.Resource.CredentialsRef.Secret)
	require.Equal(t, "550e8400-e29b-41d4-a716-446655440001", envelope.Data.Metadata.ID)
	require.Equal(t, "2026-09-07T16:00:00Z", envelope.Data.Metadata.CreatedAt)
	require.Equal(t, "2026-09-08T16:00:00Z", envelope.Data.Metadata.UpdatedAt)
}

func TestGetConnectionHandlerNormalizesMissingProperties(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, err := w.Write([]byte(`{
			"metadata":{"id":"550e8400-e29b-41d4-a716-446655440001"},
			"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"}},
			"status":{"state":"ready"}
		}`))
		require.NoError(t, err)
	}))
	defer upstream.Close()

	app := &App{
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: &authorizationTestClient{allowed: true}},
		repositories:            repositories.NewRepositories(),
	}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001?namespace=test-project")

	app.GetConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}})

	require.Equal(t, http.StatusOK, response.Code)
	var envelope ConnectionResponse
	require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
	require.Equal(t, map[string]string{}, envelope.Data.Resource.Properties)
}

func TestGetConnectionHandlerAcceptsEquivalentUUIDCasing(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, err := w.Write([]byte(`{
			"metadata":{"id":"550e8400-e29b-41d4-a716-446655440001"},
			"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"}},
			"status":{"state":"ready"}
		}`))
		require.NoError(t, err)
	}))
	defer upstream.Close()

	app := &App{
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: &authorizationTestClient{allowed: true}},
		repositories:            repositories.NewRepositories(),
	}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/550E8400-E29B-41D4-A716-446655440001?namespace=test-project")

	app.GetConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: "550E8400-E29B-41D4-A716-446655440001"}})

	require.Equal(t, http.StatusOK, response.Code)
	var envelope ConnectionResponse
	require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
	require.Equal(t, "550e8400-e29b-41d4-a716-446655440001", envelope.Data.Metadata.ID)
}

func TestGetConnectionHandlerHandlesUpstreamFailures(t *testing.T) {
	tests := []struct {
		name           string
		upstreamStatus int
		upstreamBody   string
		expectedStatus int
	}{
		{
			name:           "malformed response",
			upstreamStatus: http.StatusOK,
			upstreamBody:   `{"metadata":`,
			expectedStatus: http.StatusInternalServerError,
		},
		{
			name:           "invalid response",
			upstreamStatus: http.StatusOK,
			upstreamBody:   `{}`,
			expectedStatus: http.StatusInternalServerError,
		},
		{
			name:           "mismatched response ID",
			upstreamStatus: http.StatusOK,
			upstreamBody: `{
				"metadata":{"id":"550e8400-e29b-41d4-a716-446655440002"},
				"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular"},
				"status":{"state":"ready"}
			}`,
			expectedStatus: http.StatusInternalServerError,
		},
		{
			name:           "not found",
			upstreamStatus: http.StatusNotFound,
			upstreamBody:   `{"code":"connection_not_found","message":"connection does not exist"}`,
			expectedStatus: http.StatusNotFound,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tt.upstreamStatus)
				_, err := w.Write([]byte(tt.upstreamBody))
				require.NoError(t, err)
			}))
			defer upstream.Close()

			app := &App{
				config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
				logger:                  slog.Default(),
				kubernetesClientFactory: &authorizationTestFactory{client: &authorizationTestClient{allowed: true}},
				repositories:            repositories.NewRepositories(),
			}
			response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001?namespace=test-project&resolve_connection_types=true")

			app.GetConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}})

			require.Equal(t, tt.expectedStatus, response.Code)
		})
	}
}

func TestMutationHandlersReturnNoContentInMockMode(t *testing.T) {
	app := &App{config: config.EnvConfig{MockHTTPClient: true, MockK8Client: true}, logger: slog.Default()}

	readinessResponse, readinessRequest := requestWithIdentity(t, http.MethodPost, "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001/readiness?namespace=test-project")
	app.CheckConnectionReadinessHandler(readinessResponse, readinessRequest, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}})
	require.Equal(t, http.StatusNoContent, readinessResponse.Code)

	deleteResponse, deleteRequest := requestWithIdentity(t, http.MethodDelete, "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001?namespace=test-project")
	app.DeleteConnectionHandler(deleteResponse, deleteRequest, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}})
	require.Equal(t, http.StatusNoContent, deleteResponse.Code)

	testResponse, testRequest := requestWithIdentity(t, http.MethodPost, "/api/v1/test/credentials?namespace=test-project")
	testRequest.Body = io.NopCloser(bytes.NewBufferString(`{"data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","credentials":{"URI":"postgres://example"}}`))
	app.TestCredentialsHandler(testResponse, testRequest, httprouter.Params{})
	require.Equal(t, http.StatusNoContent, testResponse.Code)

	createResponse, createRequest := requestWithIdentity(t, http.MethodPost, "/api/v1/connections?namespace=test-project")
	createRequest.Body = io.NopCloser(bytes.NewBufferString(`{"name":"new-connection","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials":{"secret":"new-connection","properties":{"URI":"postgres://example"}},"properties":{}}`))
	app.CreateConnectionHandler(createResponse, createRequest, httprouter.Params{})
	require.Equal(t, http.StatusCreated, createResponse.Code)
}

func TestTestCredentialsHandlerDeniesReadOnlyAccessBeforeUpstreamCall(t *testing.T) {
	upstreamCalls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		upstreamCalls++
		w.WriteHeader(http.StatusNoContent)
	}))
	defer upstream.Close()

	app := &App{
		config: config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger: slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{
			client: &authorizationTestClient{allowed: false},
		},
	}
	response, request := requestWithIdentity(
		t,
		http.MethodPost,
		"/api/v1/test/credentials?namespace=test-project",
	)
	request.Body = io.NopCloser(bytes.NewBufferString(
		`{"data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","credentials":{"URI":"postgres://example"}}`,
	))

	app.TestCredentialsHandler(response, request, httprouter.Params{})

	require.Equal(t, http.StatusForbidden, response.Code)
	require.Zero(t, upstreamCalls)
}

func TestTestCredentialsHandlerRejectsInvalidConnectionTypeID(t *testing.T) {
	upstreamCalls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		upstreamCalls++
		w.WriteHeader(http.StatusNoContent)
	}))
	defer upstream.Close()

	app := &App{
		config: config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger: slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{
			client: &authorizationTestClient{allowed: true},
		},
	}
	response, request := requestWithIdentity(
		t,
		http.MethodPost,
		"/api/v1/test/credentials?namespace=test-project",
	)
	request.Body = io.NopCloser(bytes.NewBufferString(
		`{"data_connection_type_id":"postgresql","credentials":{"URI":"postgres://example"}}`,
	))

	app.TestCredentialsHandler(response, request, httprouter.Params{})

	require.Equal(t, http.StatusBadRequest, response.Code)
	require.Zero(t, upstreamCalls)
}

func TestCreateConnectionRequestValidation(t *testing.T) {
	valid := CreateConnectionRequest{
		Name:                 "connection",
		DataConnectionTypeID: "550e8400-e29b-41d4-a716-446655440003",
		Format:               "tabular",
		Properties:           map[string]string{},
	}
	valid.Credentials.Secret = "connection"
	valid.Credentials.Properties = map[string]string{"URI": "postgres://example"}

	tests := []struct {
		name   string
		mutate func(*CreateConnectionRequest)
	}{
		{name: "empty name", mutate: func(request *CreateConnectionRequest) { request.Name = "" }},
		{name: "empty secret", mutate: func(request *CreateConnectionRequest) { request.Credentials.Secret = "" }},
		{name: "unsupported format", mutate: func(request *CreateConnectionRequest) { request.Format = "json" }},
		{name: "missing properties", mutate: func(request *CreateConnectionRequest) { request.Properties = nil }},
		{name: "missing credentials properties", mutate: func(request *CreateConnectionRequest) { request.Credentials.Properties = nil }},
		{name: "invalid secret name", mutate: func(request *CreateConnectionRequest) { request.Credentials.Secret = "Invalid Secret" }},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			request := valid
			tt.mutate(&request)
			require.Error(t, validateCreateConnectionRequest(request))
		})
	}

	require.NoError(t, validateCreateConnectionRequest(valid))
	require.Error(t, validateConnection(Connection{}))
	require.NoError(t, validateConnection(mockConnections("test-project")[0]))
}

func TestCreateConnectionHandlerNegativePaths(t *testing.T) {
	validBody := `{"name":"new-connection","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials":{"secret":"new-connection","properties":{"URI":"postgres://example"}},"properties":{}}`

	tests := []struct {
		name           string
		body           string
		allowed        bool
		upstreamStatus int
		upstreamBody   string
		expectedStatus int
		expectedCode   string
	}{
		{
			name:           "authorization denied",
			body:           validBody,
			expectedStatus: http.StatusForbidden,
		},
		{
			name:           "malformed body",
			body:           "{invalid",
			allowed:        true,
			expectedStatus: http.StatusBadRequest,
		},
		{
			name:           "oversized body",
			body:           strings.Repeat("x", 1_048_577),
			allowed:        true,
			expectedStatus: http.StatusBadRequest,
		},
		{
			name:           "unsupported format",
			body:           strings.Replace(validBody, `"tabular"`, `"json"`, 1),
			allowed:        true,
			expectedStatus: http.StatusBadRequest,
		},
		{
			name:           "invalid connection type ID",
			body:           strings.Replace(validBody, `550e8400-e29b-41d4-a716-446655440003`, `postgresql`, 1),
			allowed:        true,
			expectedStatus: http.StatusBadRequest,
		},
		{
			name:           "invalid secret name",
			body:           strings.Replace(validBody, `"secret":"new-connection"`, `"secret":"Invalid Secret"`, 1),
			allowed:        true,
			expectedStatus: http.StatusBadRequest,
		},
		{
			name:           "missing properties",
			body:           strings.Replace(validBody, `,"properties":{}`, "", 1),
			allowed:        true,
			expectedStatus: http.StatusBadRequest,
		},
		{
			name:           "upstream error",
			body:           validBody,
			allowed:        true,
			upstreamStatus: http.StatusBadGateway,
			upstreamBody:   `{"code":"upstream_error","message":"upstream failed"}`,
			expectedStatus: http.StatusBadGateway,
			expectedCode:   "upstream_error",
		},
		{
			name:           "invalid upstream JSON",
			body:           validBody,
			allowed:        true,
			upstreamStatus: http.StatusCreated,
			upstreamBody:   `{invalid`,
			expectedStatus: http.StatusInternalServerError,
			expectedCode:   "UPSTREAM_INVALID_RESPONSE",
		},
		{
			name:           "invalid upstream field type",
			body:           validBody,
			allowed:        true,
			upstreamStatus: http.StatusCreated,
			upstreamBody:   `{"resource":{"name":false}}`,
			expectedStatus: http.StatusInternalServerError,
			expectedCode:   "UPSTREAM_INVALID_RESPONSE",
		},
		{
			name:           "missing upstream required fields",
			body:           validBody,
			allowed:        true,
			upstreamStatus: http.StatusCreated,
			upstreamBody:   `{}`,
			expectedStatus: http.StatusInternalServerError,
			expectedCode:   "UPSTREAM_INVALID_RESPONSE",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var upstream *httptest.Server
			if tt.upstreamStatus != 0 {
				upstream = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
					w.Header().Set("Content-Type", "application/json")
					w.WriteHeader(tt.upstreamStatus)
					_, _ = w.Write([]byte(tt.upstreamBody))
				}))
				defer upstream.Close()
			}

			app := &App{
				config: config.EnvConfig{
					MockHTTPClient: tt.upstreamStatus == 0,
					DataConnectHubAPIURL: func() string {
						if upstream != nil {
							return upstream.URL
						}
						return ""
					}(),
				},
				logger:                  slog.Default(),
				kubernetesClientFactory: &authorizationTestFactory{client: &authorizationTestClient{allowed: tt.allowed}},
			}
			response, request := requestWithIdentity(t, http.MethodPost, "/api/v1/connections?namespace=test-project")
			request.Body = io.NopCloser(bytes.NewBufferString(tt.body))

			app.CreateConnectionHandler(response, request, httprouter.Params{})

			require.Equal(t, tt.expectedStatus, response.Code)
			if tt.expectedCode != "" {
				var envelope HTTPError
				require.NoError(t, json.Unmarshal(response.Body.Bytes(), &envelope))
				require.Equal(t, tt.expectedCode, envelope.Error.Code)
				if tt.expectedCode == "UPSTREAM_INVALID_RESPONSE" {
					require.JSONEq(t, `{"error":{"code":"UPSTREAM_INVALID_RESPONSE","message":"Data Connect Hub returned an invalid response"}}`, response.Body.String())
				}
			}
		})
	}
}

func TestGetConnectionsHandlerAuthorization(t *testing.T) {
	tests := []struct {
		name           string
		allowed        bool
		clientErr      error
		expectedStatus int
	}{
		{name: "allowed", allowed: true, expectedStatus: http.StatusOK},
		{name: "denied", allowed: false, expectedStatus: http.StatusForbidden},
		{name: "SSAR error", clientErr: fmt.Errorf("SSAR unavailable"), expectedStatus: http.StatusInternalServerError},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			app := &App{
				config:                  config.EnvConfig{MockHTTPClient: true},
				logger:                  slog.Default(),
				kubernetesClientFactory: &authorizationTestFactory{client: &authorizationTestClient{allowed: tt.allowed, err: tt.clientErr}},
				repositories:            repositories.NewRepositories(),
			}
			response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections?namespace=test-project")

			app.GetConnectionsHandler(response, request, httprouter.Params{})

			assert.Equal(t, tt.expectedStatus, response.Code)
		})
	}
}

func TestConnectionEndpointAuthorization(t *testing.T) {
	tests := []struct {
		name             string
		method           string
		path             string
		params           httprouter.Params
		expectedVerb     string
		expectedResource string
		expectedStatus   int
		invoke           func(*App, *httptest.ResponseRecorder, *http.Request, httprouter.Params)
	}{
		{
			name:             "connection types",
			method:           http.MethodGet,
			path:             "/api/v1/connection-types?namespace=test-project",
			expectedVerb:     "get",
			expectedResource: "data-connection-types",
			expectedStatus:   http.StatusOK,
			invoke: func(app *App, w *httptest.ResponseRecorder, r *http.Request, p httprouter.Params) {
				app.GetConnectionTypesHandler(w, r, p)
			},
		},
		{
			name:             "connection type",
			method:           http.MethodGet,
			path:             "/api/v1/connection-types/550e8400-e29b-41d4-a716-446655440003?namespace=test-project",
			params:           httprouter.Params{{Key: "connection_type_id", Value: "550e8400-e29b-41d4-a716-446655440003"}},
			expectedVerb:     "get",
			expectedResource: "data-connection-types",
			expectedStatus:   http.StatusOK,
			invoke: func(app *App, w *httptest.ResponseRecorder, r *http.Request, p httprouter.Params) {
				app.GetConnectionTypeHandler(w, r, p)
			},
		},
		{
			name:             "connection",
			method:           http.MethodGet,
			path:             "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001?namespace=test-project",
			params:           httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}},
			expectedVerb:     "get",
			expectedResource: "data-connections",
			expectedStatus:   http.StatusOK,
			invoke: func(app *App, w *httptest.ResponseRecorder, r *http.Request, p httprouter.Params) {
				app.GetConnectionHandler(w, r, p)
			},
		},
		{
			name:             "readiness",
			method:           http.MethodPost,
			path:             "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001/readiness?namespace=test-project",
			params:           httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}},
			expectedVerb:     "create",
			expectedResource: "data-connections",
			expectedStatus:   http.StatusNoContent,
			invoke: func(app *App, w *httptest.ResponseRecorder, r *http.Request, p httprouter.Params) {
				app.CheckConnectionReadinessHandler(w, r, p)
			},
		},
		{
			name:             "test credentials",
			method:           http.MethodPost,
			path:             "/api/v1/test/credentials?namespace=test-project",
			expectedVerb:     "create",
			expectedResource: "data-connections",
			expectedStatus:   http.StatusNoContent,
			invoke: func(app *App, w *httptest.ResponseRecorder, r *http.Request, p httprouter.Params) {
				r.Body = io.NopCloser(bytes.NewBufferString(`{"data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","credentials":{"URI":"postgres://example"}}`))
				app.TestCredentialsHandler(w, r, p)
			},
		},
		{
			name:             "delete",
			method:           http.MethodDelete,
			path:             "/api/v1/connections/550e8400-e29b-41d4-a716-446655440001?namespace=test-project",
			params:           httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}},
			expectedVerb:     "delete",
			expectedResource: "data-connections",
			expectedStatus:   http.StatusNoContent,
			invoke: func(app *App, w *httptest.ResponseRecorder, r *http.Request, p httprouter.Params) {
				app.DeleteConnectionHandler(w, r, p)
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			outcomes := []struct {
				name           string
				allowed        bool
				clientErr      error
				expectedStatus int
			}{
				{name: "allowed", allowed: true, expectedStatus: tt.expectedStatus},
				{name: "denied", expectedStatus: http.StatusForbidden},
				{name: "SSAR error", clientErr: fmt.Errorf("SSAR unavailable"), expectedStatus: http.StatusInternalServerError},
			}
			for _, outcome := range outcomes {
				t.Run(outcome.name, func(t *testing.T) {
					client := &authorizationTestClient{allowed: outcome.allowed, err: outcome.clientErr}
					app := &App{
						config:                  config.EnvConfig{MockHTTPClient: true},
						logger:                  slog.Default(),
						kubernetesClientFactory: &authorizationTestFactory{client: client},
						repositories:            repositories.NewRepositories(),
					}
					response, request := requestWithIdentity(t, tt.method, tt.path)

					tt.invoke(app, response, request, tt.params)

					assert.Equal(t, outcome.expectedStatus, response.Code)
					require.Equal(t, tt.expectedVerb, client.verb)
					require.Equal(t, "dataconnecthub.opendatahub.io", client.group)
					require.Equal(t, tt.expectedResource, client.resource)
				})
			}
		})
	}
}

func TestGetConnectionHandlerAuthorizationDoesNotReachUpstream(t *testing.T) {
	var upstreamCalls int
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		upstreamCalls++
	}))
	defer upstream.Close()

	app := &App{
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: &authorizationTestClient{allowed: false}},
		repositories:            repositories.NewRepositories(),
	}
	response, request := requestWithIdentity(
		t,
		http.MethodGet,
		"/api/v1/connections/550e8400-e29b-41d4-a716-446655440001?namespace=test-project",
	)

	app.GetConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: "550e8400-e29b-41d4-a716-446655440001"}})

	require.Equal(t, http.StatusForbidden, response.Code)
	require.Zero(t, upstreamCalls)
}

func TestDataConnectHubHeadersUsesServiceAccountTokenForInternalAuth(t *testing.T) {
	app := &App{
		config:                  config.EnvConfig{},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: &authorizationTestClient{token: "service-account-token"}},
	}

	headers, err := app.dataConnectHubHeaders(
		context.Background(),
		&k8s.RequestIdentity{UserID: "test-user"},
		"test-project",
	)

	require.NoError(t, err)
	require.Equal(t, "Bearer service-account-token", headers.Get("Authorization"))
	require.Equal(t, "test-project", headers.Get("X-Tenant-ID"))
}

func TestDataConnectHubHeadersAllowsTokenInLocalInsecureTLSMode(t *testing.T) {
	app := &App{config: config.EnvConfig{DevMode: true, InsecureSkipVerify: true}, logger: slog.Default()}

	headers, err := app.dataConnectHubHeaders(
		context.Background(),
		&k8s.RequestIdentity{UserID: "test-user", Token: "user-token"},
		"test-project",
	)

	require.NoError(t, err)
	require.Equal(t, "Bearer user-token", headers.Get("Authorization"))
	require.Equal(t, "test-project", headers.Get("X-Tenant-ID"))
}

func TestCreateConnectionHandlerForwardsDescription(t *testing.T) {
	var upstreamRequest CreateConnectionRequest
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		require.NoError(t, json.NewDecoder(r.Body).Decode(&upstreamRequest))
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_, err := w.Write([]byte(`{
			"metadata":{"id":"550e8400-e29b-41d4-a716-446655440001","created_at":"2026-09-07T16:00:00Z","updated_at":"2026-09-07T16:00:00Z"},
			"resource":{"name":"new-connection","description":"Sales data warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"new-connection"},"properties":{}},
			"status":{"state":"ready"}
		}`))
		require.NoError(t, err)
	}))
	defer upstream.Close()

	app := &App{
		config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: &authorizationTestClient{allowed: true}},
		repositories:            repositories.NewRepositories(),
	}
	response, request := requestWithIdentity(t, http.MethodPost, "/api/v1/connections?namespace=test-project")
	request.Body = io.NopCloser(bytes.NewBufferString(`{"name":"new-connection","description":"Sales data warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials":{"secret":"new-connection","properties":{"URI":"postgres://example"}},"properties":{}}`))

	app.CreateConnectionHandler(response, request, httprouter.Params{})

	require.Equal(t, http.StatusCreated, response.Code)
	require.NotNil(t, upstreamRequest.Description)
	require.Equal(t, "Sales data warehouse", *upstreamRequest.Description)
	var body ConnectionResponse
	require.NoError(t, json.Unmarshal(response.Body.Bytes(), &body))
	require.NotNil(t, body.Data.Resource.Description)
	require.Equal(t, "Sales data warehouse", *body.Data.Resource.Description)
}

func TestCreateConnectionRequestAcceptsNullDescription(t *testing.T) {
	var request CreateConnectionRequest
	require.NoError(t, json.Unmarshal([]byte(`{"name":"new-connection","description":null,"data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials":{"secret":"new-connection","properties":{"URI":"postgres://example"}},"properties":{}}`), &request))
	require.Nil(t, request.Description)
}
