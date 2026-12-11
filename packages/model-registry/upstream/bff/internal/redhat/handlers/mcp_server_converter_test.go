package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	"github.com/kubeflow/hub/ui/bff/internal/integrations/httpclient"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	"github.com/kubeflow/hub/ui/bff/internal/repositories"
)

type oneServerCatalogClient struct {
	repositories.ModelCatalogClientInterface
	server models.McpServer
}

func (c oneServerCatalogClient) GetMcpServer(httpclient.HTTPClientInterface, string, url.Values) (*models.McpServer, error) {
	return &c.server, nil
}

func TestMcpServerConverterReturnsTheVariablesTheUserSets(t *testing.T) {
	required := true
	server := models.McpServer{
		Name:      "mariadb-mcp",
		Artifacts: []models.McpArtifact{{URI: "oci://quay.io/example/mariadb-mcp:1.0"}},
		RuntimeMetadata: &models.McpRuntimeMetadata{
			RequiredEnvironmentVariables: []models.McpEnvVarMetadata{
				{Name: "DB_HOST", Description: "Host"},
				{Name: "DB_PORT", Description: "Port"},
				{Name: "DB_USER", Description: "User"},
			},
			Prerequisites: &models.McpPrerequisites{
				Secrets: []models.McpSecretRequirement{{
					Name: "mariadb-credentials",
					Keys: []models.McpSecretKey{{Key: "db-user", EnvVarName: ptr("DB_USER"), Required: &required}},
				}},
			},
		},
		ServerJson: map[string]interface{}{
			"packages": []interface{}{
				map[string]interface{}{
					"environmentVariables": []interface{}{map[string]interface{}{"name": "DB_PORT", "default": float64(3306)}},
				},
			},
		},
	}
	app := api.NewTestApp(
		config.EnvConfig{AuthMethod: config.AuthMethodInternal},
		noopLogger(),
		&runtimeCatalogKubeFactory{client: &runtimeCatalogKubeClient{address: "catalog.invalid:8080"}},
		&repositories.Repositories{
			ModelCatalog:       repositories.NewCatalogRepository(),
			ModelCatalogClient: oneServerCatalogClient{server: server},
		},
	)

	req := httptest.NewRequest(http.MethodGet, api.McpServerListPath+"/1/mcpserver?namespace=catalog-ns", nil)
	rr := httptest.NewRecorder()
	overrideMcpServerConverter(app, failDefault(t))(rr, req, httprouter.Params{{Key: api.McpServerId, Value: "1"}})

	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var body struct {
		Data struct {
			Spec struct {
				Config struct {
					Env []map[string]interface{} `json:"env"`
				} `json:"config"`
			} `json:"spec"`
		} `json:"data"`
		Metadata map[string]json.RawMessage `json:"metadata"`
	}
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &body))

	// DB_USER comes from the Secret, so the user does not set it.
	assert.JSONEq(t, `[
		{"name": "DB_HOST", "description": "Host", "required": true},
		{"name": "DB_PORT", "description": "Port", "required": true}
	]`, string(body.Metadata["environmentVariables"]))

	values := map[string]interface{}{}
	for _, env := range body.Data.Spec.Config.Env {
		values[env["name"].(string)] = env["value"]
	}
	assert.Equal(t, "<DB_HOST>", values["DB_HOST"])
	assert.Equal(t, "3306", values["DB_PORT"], "the server.json default is used when the runtime metadata has none")
}

func ptr(s string) *string { return &s }
