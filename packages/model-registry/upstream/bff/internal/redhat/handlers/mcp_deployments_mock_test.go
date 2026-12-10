package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

// The contract tests run the BFF this way: mock Kubernetes client, "internal" auth.
func newMcpMockModeTestApp(t *testing.T, allow bool) (http.Handler, *mcpServersAccessKubeClient) {
	t.Helper()
	original := mockMcpDeploymentRepository
	mockMcpDeploymentRepository = sync.OnceValue(func() mcpDeploymentRepository {
		return redhatrepos.NewMockMcpDeploymentRepository()
	})
	t.Cleanup(func() { mockMcpDeploymentRepository = original })

	client := &mcpServersAccessKubeClient{allow: allow}
	app := api.NewTestApp(
		config.EnvConfig{AuthMethod: config.AuthMethodInternal, DeploymentMode: config.DeploymentModeFederated, MockK8Client: true},
		noopLogger(),
		&mcpServersAccessKubeFactory{client: client},
		nil,
	)
	return app.Routes(), client
}

func serveMcpMockMode(routes http.Handler, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("kubeflow-userid", "test-user")
	rr := httptest.NewRecorder()
	routes.ServeHTTP(rr, req)
	return rr
}

func TestMcpDeploymentsInMockMode(t *testing.T) {
	routes, _ := newMcpMockModeTestApp(t, true)
	listPath := api.McpDeploymentListPath + "?namespace=" + redhatrepos.MockMcpNamespace
	serverPath := api.McpDeploymentListPath + "/" + redhatrepos.MockMcpServerName + "?namespace=" + redhatrepos.MockMcpNamespace

	rr := serveMcpMockMode(routes, http.MethodGet, serverPath, "")
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var got McpDeploymentEnvelope
	decodeResponse(t, rr, &got)
	assert.Equal(t, redhatrepos.MockMcpServerName, got.Data.Name)
	assert.NotNil(t, got.Data.Address)
	assert.Len(t, got.Data.Conditions, 3)

	rr = serveMcpMockMode(routes, http.MethodPost, listPath,
		`{"data":{"image":"quay.io/example/weather:1.0","configMaps":[{"name":"mock-created-config","data":{"key":"value"}}]}}`)
	require.Equal(t, http.StatusCreated, rr.Code, rr.Body.String())
	var created McpDeploymentEnvelope
	decodeResponse(t, rr, &created)
	assert.NotEmpty(t, created.Data.UID)

	rr = serveMcpMockMode(routes, http.MethodGet, api.McpDeployPrerequisitesPath+
		"?namespace="+redhatrepos.MockMcpNamespace+"&configMap=mock-created-config", "")
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var status McpDeployPrerequisitesStatusEnvelope
	decodeResponse(t, rr, &status)
	assert.Equal(t, []models.McpPrerequisiteStatus{{Name: "mock-created-config", State: models.McpPrerequisiteFound}}, status.Data.ConfigMaps)

	rr = serveMcpMockMode(routes, http.MethodGet, listPath, "")
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var list McpDeploymentListEnvelope
	decodeResponse(t, rr, &list)
	names := make([]string, 0, len(list.Data.Items))
	for _, item := range list.Data.Items {
		names = append(names, item.Name)
	}
	assert.Contains(t, names, redhatrepos.MockMcpServerName)
	assert.Contains(t, names, created.Data.Name)

	rr = serveMcpMockMode(routes, http.MethodPost, listPath, `{"data":{"name":"`+redhatrepos.MockMcpServerName+`","image":"quay.io/example/weather:1.0"}}`)
	assert.Equal(t, http.StatusConflict, rr.Code, rr.Body.String())
	rr = serveMcpMockMode(routes, http.MethodPost, listPath, `{"data":{}}`)
	assert.Equal(t, http.StatusBadRequest, rr.Code, rr.Body.String())
}

func TestMcpDeploymentsInMockModeStillCheckAccess(t *testing.T) {
	routes, _ := newMcpMockModeTestApp(t, false)
	for _, path := range []string{
		api.McpDeploymentListPath,
		api.McpDeploymentListPath + "/" + redhatrepos.MockMcpServerName,
		api.McpDeployPrerequisitesPath,
	} {
		rr := serveMcpMockMode(routes, http.MethodGet, path+"?namespace="+redhatrepos.MockMcpNamespace, "")
		assert.Equal(t, http.StatusForbidden, rr.Code, path)
	}
}

func TestMcpDeploymentUpdateAndDeleteAreNotServedInMockMode(t *testing.T) {
	routes, _ := newMcpMockModeTestApp(t, true)
	path := api.McpDeploymentListPath + "/" + redhatrepos.MockMcpServerName + "?namespace=" + redhatrepos.MockMcpNamespace

	for _, method := range []string{http.MethodPatch, http.MethodDelete} {
		rr := serveMcpMockMode(routes, method, path, `{"data":{}}`)
		assert.Equal(t, http.StatusInternalServerError, rr.Code, method)
	}
	rr := serveMcpMockMode(routes, http.MethodGet, path, "")
	assert.Equal(t, http.StatusOK, rr.Code, "the server is still there")
}
