package api

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"github.com/stretchr/testify/require"
)

func TestConnectionTypeListsIsolateInvalidEntries(t *testing.T) {
	for _, invalid := range []struct {
		name         string
		body         string
		identifiable bool
	}{
		{"missing required property", `{"metadata":{"id":"TYPE_ID"},"resource":{"name":"broken","provider":"postgres","credentials_fields":[]}}`, true},
		{"invalid timestamp", `{"metadata":{"id":"TYPE_ID","created_at":"yesterday","updated_at":"2026-01-01T00:00:00Z"},"resource":{"name":"broken","provider":"postgres","credentials_fields":[]}}`, true},
		{"wrong resource type", `{"metadata":{"id":"TYPE_ID"},"resource":false}`, true},
		{"missing credential property", `{"metadata":{"id":"TYPE_ID","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"},"resource":{"name":"broken","provider":"postgres","credentials_fields":[{"name":"url","label":"URL","type":"string"}]}}`, true},
		{"missing enum label", `{"metadata":{"id":"TYPE_ID","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"},"resource":{"name":"broken","provider":"postgres","credentials_fields":[{"name":"url","label":"URL","required":true,"type":"string","enum_values":[{"value":"x"}]}]}}`, true},
		{"null multiple", `{"metadata":{"id":"TYPE_ID","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"},"resource":{"name":"broken","provider":"postgres","credentials_fields":[{"name":"url","label":"URL","required":true,"type":"string","multiple":null}]}}`, true},
		{"null sensitive", `{"metadata":{"id":"TYPE_ID","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"},"resource":{"name":"broken","provider":"postgres","credentials_fields":[{"name":"url","label":"URL","required":true,"type":"string","sensitive":null}]}}`, true},
		{"missing id", `{"metadata":{},"resource":{}}`, false},
		{"invalid id", `{"metadata":{"id":"not-a-uuid"},"resource":{}}`, false},
		{"wrong metadata type", `{"metadata":false}`, false},
		{"wrong id type", `{"metadata":{"id":7}}`, false},
		{"scalar", `42`, false},
		{"null", `null`, false},
	} {
		for _, mode := range []string{"catalog", "unrelated", "referenced"} {
			if mode == "referenced" && !invalid.identifiable {
				continue
			}
			t.Run(invalid.name+"/"+mode, func(t *testing.T) {
				types := mockConnectionTypes("test-project")
				connections := mockConnections("test-project")
				invalidID := strings.ToUpper("550e8400-e29b-41d4-a716-446655440099")
				if mode == "referenced" {
					connections[1].Resource.DataConnectionTypeID = invalidID
				}
				invalidJSON := json.RawMessage(strings.ReplaceAll(invalid.body, "TYPE_ID", invalidID))
				var calls []string
				upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					calls = append(calls, r.URL.Path)
					w.Header().Set("Content-Type", "application/json")
					switch r.URL.Path {
					case "/api/v1alpha1/data/connections":
						require.NoError(t, json.NewEncoder(w).Encode(map[string]any{"items": connections}))
					case "/api/v1alpha1/data/connection-types":
						require.NoError(t, json.NewEncoder(w).Encode(map[string]any{"items": []any{types[0], invalidJSON, types[1]}}))
					default:
						t.Errorf("unexpected upstream request: %s", r.URL.Path)
						w.WriteHeader(http.StatusInternalServerError)
					}
				}))
				defer upstream.Close()
				app := &App{config: config.EnvConfig{DataConnectHubAPIURL: upstream.URL, MockK8Client: true}, logger: slog.Default()}
				path := "/api/v1/connections?namespace=test-project&resolve_connection_types=true"
				if mode == "catalog" {
					path = "/api/v1/connection-types?namespace=test-project"
				}
				response, request := requestWithIdentity(t, http.MethodGet, path)
				if mode == "catalog" {
					app.GetConnectionTypesHandler(response, request, nil)
					require.Equal(t, http.StatusOK, response.Code, response.Body.String())
					var envelope ConnectionTypesEnvelope
					require.NoError(t, json.Unmarshal(response.Body.Bytes(), &envelope))
					require.Equal(t, types[:2], envelope.Data)
					require.Len(t, calls, 1)
					return
				}
				app.GetConnectionsHandler(response, request, nil)
				require.Equal(t, []string{"/api/v1alpha1/data/connections", "/api/v1alpha1/data/connection-types"}, calls)
				if mode == "referenced" {
					require.Equal(t, http.StatusInternalServerError, response.Code, response.Body.String())
					require.NotContains(t, response.Body.String(), `"data":`)
					return
				}
				require.Equal(t, http.StatusOK, response.Code, response.Body.String())
				var envelope ConnectionsEnvelope
				require.NoError(t, json.Unmarshal(response.Body.Bytes(), &envelope))
				for i := range connections {
					connections[i].Resource.DataConnectionType = &types[i]
				}
				require.Equal(t, connections, envelope.Data)
			})
		}
	}
}

func TestConnectionTypeListsRejectInvalidEnvelope(t *testing.T) {
	for _, body := range []string{`{"items":[`, `{"items":false}`, `{"items":null}`, `{}`, `null`} {
		t.Run(body, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/api/v1alpha1/data/connections" {
					require.NoError(t, json.NewEncoder(w).Encode(map[string]any{"items": mockConnections("test-project")}))
					return
				}
				_, err := w.Write([]byte(body))
				require.NoError(t, err)
			}))
			defer upstream.Close()
			app := &App{config: config.EnvConfig{DataConnectHubAPIURL: upstream.URL, MockK8Client: true}, logger: slog.Default()}
			for _, catalog := range []bool{false, true} {
				response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections?namespace=test-project&resolve_connection_types=true")
				if catalog {
					app.GetConnectionTypesHandler(response, request, nil)
				} else {
					app.GetConnectionsHandler(response, request, nil)
				}
				require.Equal(t, http.StatusInternalServerError, response.Code, response.Body.String())
				require.JSONEq(t, `{"error":{"code":"UPSTREAM_INVALID_RESPONSE","message":"Data Connect Hub returned an invalid response"}}`, response.Body.String())
			}
		})
	}
}

func TestGetConnectionTypesHandlerOmitsAllInvalidTypes(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, err := w.Write([]byte(`{"items":[null,{"metadata":{"id":"invalid"}}]}`))
		require.NoError(t, err)
	}))
	defer upstream.Close()
	app := &App{config: config.EnvConfig{DataConnectHubAPIURL: upstream.URL, MockK8Client: true}, logger: slog.Default()}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connection-types?namespace=test-project")
	app.GetConnectionTypesHandler(response, request, nil)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	require.JSONEq(t, `{"data":[]}`, response.Body.String())
}
