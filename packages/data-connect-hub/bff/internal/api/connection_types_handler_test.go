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
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/constants"
	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	"github.com/stretchr/testify/require"
)

func connectionTypeTestApp(cfg config.EnvConfig) *App {
	return &App{
		config: cfg,
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
}

func TestMockConnectionTypesAreDeterministic(t *testing.T) {
	require.Equal(t, mockConnectionTypes("test-project"), mockConnectionTypes("test-project"))
}

func TestGetConnectionTypesHandlerLogsDroppedCount(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, err := w.Write([]byte(`{"items":[
			{"metadata":{"id":"550e8400-e29b-41d4-a716-446655440003","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"},
			 "resource":{"name":"PostgreSQL","provider":"postgres","credentials_fields":[]}},
			{"resource":{"name":"Missing metadata"}},
			{"metadata":42}
		]}`))
		require.NoError(t, err)
	}))
	t.Cleanup(server.Close)

	for _, level := range []slog.Level{slog.LevelInfo, slog.LevelDebug} {
		t.Run(level.String(), func(t *testing.T) {
			var logs bytes.Buffer
			app := connectionTypeTestApp(config.EnvConfig{MockK8Client: true, DataConnectHubAPIURL: server.URL})
			app.logger = slog.New(slog.NewJSONHandler(&logs, &slog.HandlerOptions{Level: level}))
			// Each poll creates a fresh repository; warnings must be shared by App.
			for range 2 {
				response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connection-types?namespace=test-project")
				app.GetConnectionTypesHandler(response, request, httprouter.Params{})

				require.Equal(t, http.StatusOK, response.Code)
				var envelope ConnectionTypesEnvelope
				require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
				require.Len(t, envelope.Data, 1)
				require.Equal(t, "PostgreSQL", envelope.Data[0].Resource.Name)
			}
			decoder := json.NewDecoder(&logs)
			droppedLogs := 0
			var droppedIndices []any
			for {
				var entry map[string]any
				err := decoder.Decode(&entry)
				if err == io.EOF {
					break
				}
				require.NoError(t, err)
				switch entry["msg"] {
				case "Ignoring invalid upstream connection types":
					require.Equal(t, "WARN", entry["level"])
					require.Equal(t, "test-project", entry["namespace"])
					droppedLogs++
					require.Equal(t, float64(2), entry["dropped_count"])
				case "Ignoring invalid upstream connection type":
					require.Equal(t, "DEBUG", entry["level"])
					droppedIndices = append(droppedIndices, entry["index"])
					require.NotEmpty(t, entry["error"])
				default:
					require.Equal(t, "DEBUG", entry["level"])
				}
			}
			require.Equal(t, 1, droppedLogs)
			if level == slog.LevelDebug {
				require.Equal(t, []any{float64(1), float64(2), float64(1), float64(2)}, droppedIndices)
			} else {
				require.Empty(t, droppedIndices)
			}
		})
	}
}

func TestGetConnectionTypesHandlerReturnsMockTypes(t *testing.T) {
	app := connectionTypeTestApp(config.EnvConfig{MockHTTPClient: true, MockK8Client: true})
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connection-types?namespace=test-project")

	app.GetConnectionTypesHandler(response, request, httprouter.Params{})

	require.Equal(t, http.StatusOK, response.Code)
	var envelope ConnectionTypesEnvelope
	require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
	require.Len(t, envelope.Data, 33)
	require.Equal(t, "PostgreSQL", envelope.Data[0].Resource.Name)
	require.Equal(t, "test-project", envelope.Data[0].Metadata.TenantID)
}

func TestGetConnectionTypeHandlerReturnsMockType(t *testing.T) {
	app := connectionTypeTestApp(config.EnvConfig{MockHTTPClient: true, MockK8Client: true})
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connection-types/550e8400-e29b-41d4-a716-446655440003?namespace=test-project")

	app.GetConnectionTypeHandler(response, request, httprouter.Params{{Key: "connection_type_id", Value: "550e8400-e29b-41d4-a716-446655440003"}})

	require.Equal(t, http.StatusOK, response.Code)
	var envelope ConnectionTypeEnvelope
	require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
	require.Equal(t, "550e8400-e29b-41d4-a716-446655440003", envelope.Data.Metadata.ID)
	require.Equal(t, "test-project", envelope.Data.Metadata.TenantID)
	require.Equal(t, "PostgreSQL", envelope.Data.Resource.Name)
}

func TestGetConnectionTypeHandlerReturnsNotFoundForUnknownMockType(t *testing.T) {
	app := connectionTypeTestApp(config.EnvConfig{MockHTTPClient: true, MockK8Client: true})
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connection-types/550e8400-e29b-41d4-a716-446655440009?namespace=test-project")

	app.GetConnectionTypeHandler(response, request, httprouter.Params{{Key: "connection_type_id", Value: "550e8400-e29b-41d4-a716-446655440009"}})

	require.Equal(t, http.StatusNotFound, response.Code)
}

func TestGetConnectionTypeHandlerValidatesRequest(t *testing.T) {
	tests := []struct {
		name        string
		path        string
		params      httprouter.Params
		addIdentity bool
	}{
		{
			name:        "missing namespace",
			path:        "/api/v1/connection-types/550e8400-e29b-41d4-a716-446655440003",
			params:      httprouter.Params{{Key: "connection_type_id", Value: "550e8400-e29b-41d4-a716-446655440003"}},
			addIdentity: true,
		},
		{
			name:        "invalid namespace",
			path:        "/api/v1/connection-types/550e8400-e29b-41d4-a716-446655440003?namespace=Not_Valid",
			params:      httprouter.Params{{Key: "connection_type_id", Value: "550e8400-e29b-41d4-a716-446655440003"}},
			addIdentity: true,
		},
		{
			name:   "missing identity",
			path:   "/api/v1/connection-types/550e8400-e29b-41d4-a716-446655440003?namespace=test-project",
			params: httprouter.Params{{Key: "connection_type_id", Value: "550e8400-e29b-41d4-a716-446655440003"}},
		},
		{
			name:        "missing connection type id",
			path:        "/api/v1/connection-types/?namespace=test-project",
			addIdentity: true,
		},
		{
			name:        "invalid connection type id",
			path:        "/api/v1/connection-types/invalid-id?namespace=test-project",
			params:      httprouter.Params{{Key: "connection_type_id", Value: "invalid-id"}},
			addIdentity: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			app := connectionTypeTestApp(config.EnvConfig{MockHTTPClient: true, MockK8Client: true})
			request := httptest.NewRequest(http.MethodGet, tt.path, nil)
			if tt.addIdentity {
				identity := &k8s.RequestIdentity{UserID: "test-user", Token: "test-token"}
				request = request.WithContext(context.WithValue(request.Context(), constants.RequestIdentityKey, identity))
			}
			response := httptest.NewRecorder()

			app.GetConnectionTypeHandler(response, request, tt.params)

			require.Equal(t, http.StatusBadRequest, response.Code)
		})
	}
}

func TestGetConnectionTypeHandlerForwardsUpstreamRequest(t *testing.T) {
	var requestedPath string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestedPath = r.URL.EscapedPath()
		require.Equal(t, "Bearer test-token", r.Header.Get("Authorization"))
		require.Equal(t, "test-project", r.Header.Get("X-Tenant-ID"))
		require.Equal(t, "test-user", r.Header.Get("X-Remote-User"))
		w.Header().Set("Content-Type", "application/json")
		_, err := w.Write([]byte(`{
			"metadata":{"id":"550e8400-e29b-41d4-a716-446655440007","tenant_id":"test-project","created_at":"2026-09-08T16:00:00Z","updated_at":"2026-09-09T16:00:00Z"},
			"resource":{"name":"Provider type","provider":"provider","credentials_fields":[]},
			"status":{"flight_ready":true}
		}`))
		require.NoError(t, err)
	}))
	t.Cleanup(server.Close)
	app := connectionTypeTestApp(config.EnvConfig{
		MockK8Client:         true,
		DataConnectHubAPIURL: server.URL,
	})
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connection-types/550e8400-e29b-41d4-a716-446655440007?namespace=test-project")

	app.GetConnectionTypeHandler(response, request, httprouter.Params{{Key: "connection_type_id", Value: "550e8400-e29b-41d4-a716-446655440007"}})

	require.Equal(t, http.StatusOK, response.Code)
	require.Equal(t, "/api/v1alpha1/data/connection-types/550e8400-e29b-41d4-a716-446655440007", requestedPath)
	var envelope ConnectionTypeEnvelope
	require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
	require.Equal(t, "550e8400-e29b-41d4-a716-446655440007", envelope.Data.Metadata.ID)
	require.True(t, envelope.Data.Status.FlightReady)
}

func TestConnectionTypeHandlersPreserveUpstreamTags(t *testing.T) {
	tests := []struct {
		name     string
		resource string
		wantTags any
	}{
		{name: "populated", resource: `,"tags":["domain: database","engine: postgresql"]`, wantTags: []any{"domain: database", "engine: postgresql"}},
		{name: "empty", resource: `,"tags":[]`, wantTags: []any{}},
		{name: "null", resource: `,"tags":null`},
		{name: "omitted"},
	}
	for _, tt := range tests {
		for _, list := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/list=%t", tt.name, list), func(t *testing.T) {
				upstream := fmt.Sprintf(`{
					"metadata":{"id":"550e8400-e29b-41d4-a716-446655440003","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"},
					"resource":{"name":"PostgreSQL","provider":"postgres","credentials_fields":[]%s}
				}`, tt.resource)
				if list {
					upstream = `{"items":[` + upstream + `]}`
				}
				server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
					_, err := w.Write([]byte(upstream))
					require.NoError(t, err)
				}))
				t.Cleanup(server.Close)
				app := connectionTypeTestApp(config.EnvConfig{MockK8Client: true, DataConnectHubAPIURL: server.URL})
				response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connection-types?namespace=test-project")
				if list {
					app.GetConnectionTypesHandler(response, request, httprouter.Params{})
				} else {
					app.GetConnectionTypeHandler(response, request, httprouter.Params{{Key: "connection_type_id", Value: "550e8400-e29b-41d4-a716-446655440003"}})
				}

				require.Equal(t, http.StatusOK, response.Code)
				var envelope struct {
					Data json.RawMessage `json:"data"`
				}
				require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
				data := envelope.Data
				if list {
					var items []json.RawMessage
					require.NoError(t, json.Unmarshal(data, &items))
					require.Len(t, items, 1)
					data = items[0]
				}
				var connectionType struct {
					Resource map[string]any `json:"resource"`
				}
				require.NoError(t, json.Unmarshal(data, &connectionType))
				if tt.wantTags == nil {
					require.NotContains(t, connectionType.Resource, "tags")
				} else {
					require.Equal(t, tt.wantTags, connectionType.Resource["tags"])
				}
			})
		}
	}
}

func TestConnectionTypeHandlersPreserveUpstreamSensitiveAndMultipleFields(t *testing.T) {
	const metadata = `"metadata":{"id":"550e8400-e29b-41d4-a716-446655440003","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"}`
	const credentialsFields = `"credentials_fields":[
		{"name":"URI","label":"URI","required":true,"type":"string","sensitive":true},
		{"name":"USERNAME","label":"Username","required":true,"type":"string","sensitive":false},
		{"name":"CA_CERT","label":"CA certificate","required":false,"type":"string"},
		{"name":"ACCESS_TYPE","label":"Access type","required":false,"type":"enum","multiple":true,"enum_values":[{"value":"Pull","label":"Pull"},{"value":"Push","label":"Push"}]}
	]`

	tests := []struct {
		name     string
		list     bool
		upstream string
	}{
		{
			name:     "detail",
			upstream: `{` + metadata + `,"resource":{"name":"PostgreSQL","provider":"postgres",` + credentialsFields + `}}`,
		},
		{
			name:     "list",
			list:     true,
			upstream: `{"items":[{` + metadata + `,"resource":{"name":"PostgreSQL","provider":"postgres",` + credentialsFields + `}}]}`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				_, err := w.Write([]byte(tt.upstream))
				require.NoError(t, err)
			}))
			t.Cleanup(server.Close)
			app := connectionTypeTestApp(config.EnvConfig{MockK8Client: true, DataConnectHubAPIURL: server.URL})
			response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connection-types?namespace=test-project")
			if tt.list {
				app.GetConnectionTypesHandler(response, request, httprouter.Params{})
			} else {
				app.GetConnectionTypeHandler(response, request, httprouter.Params{{Key: "connection_type_id", Value: "550e8400-e29b-41d4-a716-446655440003"}})
			}

			require.Equal(t, http.StatusOK, response.Code)
			var envelope struct {
				Data json.RawMessage `json:"data"`
			}
			require.NoError(t, json.NewDecoder(response.Body).Decode(&envelope))
			data := envelope.Data
			if tt.list {
				var items []json.RawMessage
				require.NoError(t, json.Unmarshal(data, &items))
				require.Len(t, items, 1)
				data = items[0]
			}
			var connectionType struct {
				Resource struct {
					CredentialsFields []struct {
						Name      string `json:"name"`
						Sensitive *bool  `json:"sensitive"`
						Multiple  bool   `json:"multiple"`
					} `json:"credentials_fields"`
				} `json:"resource"`
			}
			require.NoError(t, json.Unmarshal(data, &connectionType))
			require.Len(t, connectionType.Resource.CredentialsFields, 4)

			fields := connectionType.Resource.CredentialsFields
			require.NotNil(t, fields[0].Sensitive)
			require.True(t, *fields[0].Sensitive)
			require.NotNil(t, fields[1].Sensitive)
			require.False(t, *fields[1].Sensitive)
			require.Nil(t, fields[2].Sensitive)
			require.True(t, fields[3].Multiple)
		})
	}
}

func TestGetConnectionTypeHandlerHandlesInvalidUpstreamResponse(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, err := w.Write([]byte(`{"metadata":`))
		require.NoError(t, err)
	}))
	t.Cleanup(server.Close)
	app := connectionTypeTestApp(config.EnvConfig{MockK8Client: true, DataConnectHubAPIURL: server.URL})
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connection-types/550e8400-e29b-41d4-a716-446655440003?namespace=test-project")

	app.GetConnectionTypeHandler(response, request, httprouter.Params{{Key: "connection_type_id", Value: "550e8400-e29b-41d4-a716-446655440003"}})

	require.Equal(t, http.StatusInternalServerError, response.Code)
}

func TestGetConnectionTypeHandlerPreservesUpstreamError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		_, err := w.Write([]byte(`{"code":"connection_type_not_found","message":"connection type does not exist"}`))
		require.NoError(t, err)
	}))
	t.Cleanup(server.Close)
	app := connectionTypeTestApp(config.EnvConfig{MockK8Client: true, DataConnectHubAPIURL: server.URL})
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connection-types/550e8400-e29b-41d4-a716-446655440009?namespace=test-project")

	app.GetConnectionTypeHandler(response, request, httprouter.Params{{Key: "connection_type_id", Value: "550e8400-e29b-41d4-a716-446655440009"}})

	require.Equal(t, http.StatusNotFound, response.Code)
	var responseError HTTPError
	require.NoError(t, json.NewDecoder(response.Body).Decode(&responseError))
	require.Equal(t, "connection_type_not_found", responseError.Error.Code)
	require.Equal(t, "connection type does not exist", responseError.Error.Message)
}
