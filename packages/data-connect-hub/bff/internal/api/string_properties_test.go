package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"github.com/stretchr/testify/require"
)

func TestRequestStringProperties(t *testing.T) {
	const createBody = `{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials":{"secret":"warehouse","properties":{}},"properties":{}}`
	const testBody = `{"data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","credentials":{}}`
	for _, endpoint := range []struct {
		name, path, body, parent, property string
		handler                            func(*App) httprouter.Handle
		status                             int
	}{
		{"create configuration", "/api/v1/connections", createBody, "", "properties", func(app *App) httprouter.Handle { return app.CreateConnectionHandler }, http.StatusCreated},
		{"create credentials", "/api/v1/connections", createBody, "credentials", "properties", func(app *App) httprouter.Handle { return app.CreateConnectionHandler }, http.StatusCreated},
		{"test credentials", "/api/v1/test/credentials", testBody, "", "credentials", func(app *App) httprouter.Handle { return app.TestCredentialsHandler }, http.StatusNoContent},
	} {
		for _, tc := range []struct {
			name, value string
			wantErr     bool
		}{
			{"omitted map", "", true},
			{"null map", `null`, true},
			{"non-object map", `[]`, true},
			{"empty object", `{}`, false},
			{"empty string", `{"value":""}`, false},
			{"string", `{"value":"example"}`, false},
			{"null member", `{"value":null}`, true},
			{"numeric member", `{"value":0}`, true},
			{"boolean member", `{"value":false}`, true},
			{"object member", `{"value":{}}`, true},
			{"array member", `{"value":[]}`, true},
			{"invalid member after valid", `{"first":"valid","second":null}`, true},
		} {
			t.Run(endpoint.name+"/"+tc.name, func(t *testing.T) {
				var object map[string]any
				require.NoError(t, json.Unmarshal([]byte(endpoint.body), &object))
				target := object
				if endpoint.parent != "" {
					target = object[endpoint.parent].(map[string]any)
				}
				if tc.value == "" {
					delete(target, endpoint.property)
				} else {
					target[endpoint.property] = json.RawMessage(tc.value)
				}
				body, err := json.Marshal(object)
				require.NoError(t, err)
				upstreamCalls := 0
				upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					upstreamCalls++
					forwarded, err := io.ReadAll(r.Body)
					require.NoError(t, err)
					require.JSONEq(t, string(body), string(forwarded))
					w.WriteHeader(endpoint.status)
					if endpoint.status == http.StatusCreated {
						require.NoError(t, json.NewEncoder(w).Encode(mockConnections("test-project")[0]))
					}
				}))
				defer upstream.Close()
				app := &App{config: config.EnvConfig{DataConnectHubAPIURL: upstream.URL, MockK8Client: true}, logger: slog.Default()}
				response, request := requestWithIdentity(t, http.MethodPost, endpoint.path+"?namespace=test-project")
				request.Body = io.NopCloser(strings.NewReader(string(body)))
				endpoint.handler(app)(response, request, nil)
				if tc.wantErr {
					require.Equal(t, http.StatusBadRequest, response.Code, response.Body.String())
					require.Zero(t, upstreamCalls)
					var failure HTTPError
					require.NoError(t, json.Unmarshal(response.Body.Bytes(), &failure))
					require.Equal(t, "400", failure.Error.Code)
					return
				}
				require.Equal(t, endpoint.status, response.Code, response.Body.String())
				require.Equal(t, 1, upstreamCalls)
			})
		}
	}
}
