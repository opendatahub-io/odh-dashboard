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

func TestConnectionHandlersValidateUpstreamConnection(t *testing.T) {
	for _, tc := range []struct {
		name, nameJSON, credentialsRef, secret, properties string
		wantProperties                                     map[string]string
		wantErr                                            bool
		omitName                                           bool
	}{
		{name: "missing name", omitName: true, credentialsRef: `,"credentials_ref":{"secret":""}`, wantErr: true},
		{name: "null name", nameJSON: `null`, credentialsRef: `,"credentials_ref":{"secret":""}`, wantErr: true},
		{name: "numeric name", nameJSON: `0`, credentialsRef: `,"credentials_ref":{"secret":""}`, wantErr: true},
		{name: "boolean name", nameJSON: `false`, credentialsRef: `,"credentials_ref":{"secret":""}`, wantErr: true},
		{name: "object name", nameJSON: `{}`, credentialsRef: `,"credentials_ref":{"secret":""}`, wantErr: true},
		{name: "array name", nameJSON: `[]`, credentialsRef: `,"credentials_ref":{"secret":""}`, wantErr: true},
		{name: "empty name", nameJSON: `""`, credentialsRef: `,"credentials_ref":{"secret":""}`},
		{name: "missing credentials_ref", wantErr: true},
		{name: "null credentials_ref", credentialsRef: `,"credentials_ref":null`, wantErr: true},
		{name: "missing secret", credentialsRef: `,"credentials_ref":{}`, wantErr: true},
		{name: "null secret", credentialsRef: `,"credentials_ref":{"secret":null}`, wantErr: true},
		{name: "invalid credentials_ref type", credentialsRef: `,"credentials_ref":false`, wantErr: true},
		{name: "invalid secret type", credentialsRef: `,"credentials_ref":{"secret":123}`, wantErr: true},
		{name: "empty secret", credentialsRef: `,"credentials_ref":{"secret":""}`},
		{name: "named secret", credentialsRef: `,"credentials_ref":{"secret":"warehouse"}`, secret: "warehouse"},
		{name: "null property value", credentialsRef: `,"credentials_ref":{"secret":""}`, properties: `,"properties":{"database":null}`, wantErr: true},
		{name: "numeric property value", credentialsRef: `,"credentials_ref":{"secret":""}`, properties: `,"properties":{"database":123}`, wantErr: true},
		{name: "boolean property value", credentialsRef: `,"credentials_ref":{"secret":""}`, properties: `,"properties":{"database":false}`, wantErr: true},
		{name: "object property value", credentialsRef: `,"credentials_ref":{"secret":""}`, properties: `,"properties":{"database":{}}`, wantErr: true},
		{name: "array property value", credentialsRef: `,"credentials_ref":{"secret":""}`, properties: `,"properties":{"database":[]}`, wantErr: true},
		{name: "empty property value", credentialsRef: `,"credentials_ref":{"secret":""}`, properties: `,"properties":{"database":""}`, wantProperties: map[string]string{"database": ""}},
		{name: "string property value", credentialsRef: `,"credentials_ref":{"secret":""}`, properties: `,"properties":{"database":"sales"}`, wantProperties: map[string]string{"database": "sales"}},
		{name: "empty properties", credentialsRef: `,"credentials_ref":{"secret":""}`, properties: `,"properties":{}`},
		{name: "null properties", credentialsRef: `,"credentials_ref":{"secret":""}`, properties: `,"properties":null`},
		{name: "omitted properties", credentialsRef: `,"credentials_ref":{"secret":""}`},
	} {
		for _, operation := range []string{"list", "get", "create"} {
			t.Run(tc.name+"/"+operation, func(t *testing.T) {
				const id = "550e8400-e29b-41d4-a716-446655440001"
				nameProperty := `"name":"warehouse",`
				if tc.omitName {
					nameProperty = ""
				} else if tc.nameJSON != "" {
					nameProperty = `"name":` + tc.nameJSON + `,`
				}
				connectionJSON := `{
					"metadata":{"id":"` + id + `"},
					"resource":{` + nameProperty + `"data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular"` + tc.properties + tc.credentialsRef + `},
					"status":{"state":"ready"}
				}`
				upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
					w.Header().Set("Content-Type", "application/json")
					body := connectionJSON
					if operation == "list" {
						if tc.wantErr {
							valid, err := json.Marshal(mockConnections("test-project")[0])
							require.NoError(t, err)
							body = string(valid) + "," + body
						}
						body = `{"items":[` + body + `]}`
					}
					if operation == "create" {
						w.WriteHeader(http.StatusCreated)
					}
					_, err := io.WriteString(w, body)
					require.NoError(t, err)
				}))
				defer upstream.Close()
				app := &App{config: config.EnvConfig{DataConnectHubAPIURL: upstream.URL, MockK8Client: true}, logger: slog.Default()}
				method := http.MethodGet
				if operation == "create" {
					method = http.MethodPost
				}
				response, request := requestWithIdentity(t, method, "/api/v1/connections?namespace=test-project")
				wantStatus := http.StatusOK
				switch operation {
				case "list":
					app.GetConnectionsHandler(response, request, nil)
				case "get":
					app.GetConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: id}})
				case "create":
					request.Body = io.NopCloser(strings.NewReader(`{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials":{"secret":"warehouse","properties":{}},"properties":{}}`))
					app.CreateConnectionHandler(response, request, nil)
					wantStatus = http.StatusCreated
				}
				if tc.wantErr {
					require.Equal(t, http.StatusInternalServerError, response.Code, response.Body.String())
					require.JSONEq(t, `{"error":{"code":"UPSTREAM_INVALID_RESPONSE","message":"Data Connect Hub returned an invalid response"}}`, response.Body.String())
					return
				}
				require.Equal(t, wantStatus, response.Code, response.Body.String())
				wantName := "warehouse"
				if tc.nameJSON != "" {
					require.NoError(t, json.Unmarshal([]byte(tc.nameJSON), &wantName))
				}
				wantProperties := tc.wantProperties
				if wantProperties == nil {
					wantProperties = map[string]string{}
				}
				if operation == "list" {
					var envelope ConnectionsEnvelope
					require.NoError(t, json.Unmarshal(response.Body.Bytes(), &envelope))
					require.Len(t, envelope.Data, 1)
					require.Equal(t, wantName, envelope.Data[0].Resource.Name)
					require.Equal(t, tc.secret, envelope.Data[0].Resource.CredentialsRef.Secret)
					require.Equal(t, wantProperties, envelope.Data[0].Resource.Properties)
				} else {
					var envelope ConnectionResponse
					require.NoError(t, json.Unmarshal(response.Body.Bytes(), &envelope))
					require.Equal(t, wantName, envelope.Data.Resource.Name)
					require.Equal(t, tc.secret, envelope.Data.Resource.CredentialsRef.Secret)
					require.Equal(t, wantProperties, envelope.Data.Resource.Properties)
				}
			})
		}
	}
}

func TestConnectionHandlersIgnoreUpstreamEmbeddedType(t *testing.T) {
	const connectionJSON = `{
		"metadata":{"id":"550e8400-e29b-41d4-a716-446655440001","tenant_id":"test-project","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-02T00:00:00Z"},
		"resource":{"name":"warehouse","description":"Sales data warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials_ref":{"secret":"warehouse"},"properties":{"database":"sales"}},
		"status":{"state":"ready","message":"Connected","updated_at":"2026-01-02T00:00:00Z"}
	}`
	for _, embedded := range []struct {
		name string
		json string
	}{
		{"partial type", `{"metadata":{"id":"550e8400-e29b-41d4-a716-446655440003"},"resource":{"name":"PostgreSQL","provider":"postgres","credentials_fields":[]}}`},
		{"invalid field types", `{"metadata":false,"resource":{"credentials_fields":"ignored"}}`},
		{"null", `null`},
	} {
		for _, tc := range []struct {
			name, query  string
			list, create bool
			resolve      bool
		}{
			{name: "list", list: true},
			{name: "list unresolved", list: true, query: "&resolve_connection_types=false"},
			{name: "list resolved", list: true, query: "&resolve_connection_types=true", resolve: true},
			{name: "get"},
			{name: "get unresolved", query: "&resolve_connection_types=false"},
			{name: "get resolved", query: "&resolve_connection_types=true", resolve: true},
			{name: "create", create: true},
		} {
			t.Run(embedded.name+"/"+tc.name, func(t *testing.T) {
				var expected Connection
				require.NoError(t, json.Unmarshal([]byte(connectionJSON), &expected))
				connectionType := mockConnectionTypes("test-project")[0]
				upstreamJSON := strings.Replace(connectionJSON, `"data_connection_type_id":`, `"data_connection_type":`+embedded.json+`,"data_connection_type_id":`, 1)
				var calls []string
				upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					calls = append(calls, r.URL.Path)
					w.Header().Set("Content-Type", "application/json")
					switch r.URL.Path {
					case "/api/v1alpha1/data/connection-types":
						require.NoError(t, json.NewEncoder(w).Encode(map[string]any{"items": []ConnectionType{connectionType}}))
					case "/api/v1alpha1/data/connection-types/" + connectionType.Metadata.ID:
						require.NoError(t, json.NewEncoder(w).Encode(connectionType))
					default:
						body := upstreamJSON
						if tc.list {
							body = `{"items":[` + body + `]}`
						}
						if tc.create {
							w.WriteHeader(http.StatusCreated)
						}
						_, err := io.WriteString(w, body)
						require.NoError(t, err)
					}
				}))
				defer upstream.Close()
				app := &App{config: config.EnvConfig{DataConnectHubAPIURL: upstream.URL, MockK8Client: true}, logger: slog.Default()}
				method := http.MethodGet
				if tc.create {
					method = http.MethodPost
				}
				response, request := requestWithIdentity(t, method, "/api/v1/connections?namespace=test-project"+tc.query)
				wantStatus := http.StatusOK
				switch {
				case tc.list:
					app.GetConnectionsHandler(response, request, nil)
				case tc.create:
					request.Body = io.NopCloser(strings.NewReader(`{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular","credentials":{"secret":"warehouse","properties":{}},"properties":{"database":"sales"}}`))
					app.CreateConnectionHandler(response, request, nil)
					wantStatus = http.StatusCreated
				default:
					app.GetConnectionHandler(response, request, httprouter.Params{{Key: "id", Value: expected.Metadata.ID}})
				}
				require.Equal(t, wantStatus, response.Code, response.Body.String())
				if tc.resolve {
					expected.Resource.DataConnectionType = &connectionType
					require.Len(t, calls, 2)
				} else {
					require.NotContains(t, response.Body.String(), `"data_connection_type":`)
					require.Len(t, calls, 1)
				}
				if tc.list {
					var envelope ConnectionsEnvelope
					require.NoError(t, json.Unmarshal(response.Body.Bytes(), &envelope))
					require.Equal(t, []Connection{expected}, envelope.Data)
				} else {
					var envelope ConnectionResponse
					require.NoError(t, json.Unmarshal(response.Body.Bytes(), &envelope))
					require.Equal(t, expected, envelope.Data)
				}
			})
		}
	}
}
