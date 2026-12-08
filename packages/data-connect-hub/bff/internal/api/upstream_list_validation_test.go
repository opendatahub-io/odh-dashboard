package api

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"github.com/stretchr/testify/require"
)

func TestUpstreamListEnvelopeResponses(t *testing.T) {
	for _, body := range []string{`{"items":[]}`, `{"items":null}`, `{}`, `{"items":false}`, `{"items":{}}`, `{"items":[`, `null`, `[]`} {
		t.Run(body, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				_, err := w.Write([]byte(body))
				require.NoError(t, err)
			}))
			defer upstream.Close()
			app := &App{
				config:                  config.EnvConfig{DataConnectHubAPIURL: upstream.URL},
				logger:                  slog.Default(),
				kubernetesClientFactory: &authorizationTestFactory{client: &authorizationTestClient{allowed: true}},
			}
			for _, endpoint := range []struct {
				path    string
				handler httprouter.Handle
			}{
				{"/api/v1/connections?namespace=test-project", app.GetConnectionsHandler},
				{"/api/v1/connections?namespace=test-project&resolve_connection_types=false", app.GetConnectionsHandler},
				{"/api/v1/connections?namespace=test-project&resolve_connection_types=true", app.GetConnectionsHandler},
				{"/api/v1/connection-types?namespace=test-project", app.GetConnectionTypesHandler},
				{"/api/v1/connection-name-availability?namespace=test-project&name=warehouse", app.ConnectionNameAvailabilityHandler},
			} {
				t.Run(endpoint.path, func(t *testing.T) {
					response, request := requestWithIdentity(t, http.MethodGet, endpoint.path)
					endpoint.handler(response, request, nil)
					if body == `{"items":[]}` {
						require.Equal(t, http.StatusOK, response.Code, response.Body.String())
						if endpoint.path == "/api/v1/connection-name-availability?namespace=test-project&name=warehouse" {
							require.JSONEq(t, `{"data":{"available":true,"conflicts_with":[]}}`, response.Body.String())
						} else {
							require.JSONEq(t, `{"data":[]}`, response.Body.String())
						}
						return
					}
					require.Equal(t, http.StatusInternalServerError, response.Code, response.Body.String())
					require.JSONEq(t, `{"error":{"code":"UPSTREAM_INVALID_RESPONSE","message":"Data Connect Hub returned an invalid response"}}`, response.Body.String())
				})
			}
		})
	}
}
