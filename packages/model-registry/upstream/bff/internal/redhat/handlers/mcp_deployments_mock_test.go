package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

// The contract tests run the BFF this way: mock Kubernetes client, "internal" auth.
func newMcpMockModeTestApp(allow bool) (http.Handler, *mcpServersAccessKubeClient) {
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

func TestMcpDeployPrerequisitesInMockMode(t *testing.T) {
	routes, client := newMcpMockModeTestApp(true)

	rr := serveMcpMockMode(routes, http.MethodGet, api.McpDeployPrerequisitesPath+
		"?namespace="+redhatrepos.MockMcpNamespace+
		"&serviceAccount=mock-service-account&configMap=mock-config,other-config&secret="+redhatrepos.MockMcpUnreadableName, "")

	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var resp McpDeployPrerequisitesStatusEnvelope
	decodeResponse(t, rr, &resp)
	assert.Equal(t, models.McpDeployPrerequisitesStatus{
		ServiceAccounts: []models.McpPrerequisiteStatus{{Name: "mock-service-account", State: models.McpPrerequisiteFound}},
		ConfigMaps: []models.McpPrerequisiteStatus{
			{Name: "mock-config", State: models.McpPrerequisiteFound},
			{Name: "other-config", State: models.McpPrerequisiteMissing},
		},
		Secrets: []models.McpPrerequisiteStatus{{Name: redhatrepos.MockMcpUnreadableName, State: models.McpPrerequisiteUnknown}},
	}, resp.Data)
	assert.Equal(t, []string{"create " + redhatrepos.MockMcpNamespace}, client.recordedChecks())
}

func TestMcpDeploymentProgressInMockMode(t *testing.T) {
	routes, _ := newMcpMockModeTestApp(true)
	path := api.McpDeploymentListPath + "/" + redhatrepos.MockMcpServerName + "/progress?namespace=" + redhatrepos.MockMcpNamespace

	rr := serveMcpMockMode(routes, http.MethodGet, path, "")

	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var resp McpDeploymentProgressEnvelope
	decodeResponse(t, rr, &resp)
	assert.NotEmpty(t, resp.Data.CheckedAt)
	resp.Data.CheckedAt = ""
	assert.Equal(t, models.McpDeploymentProgress{
		Gateway: &models.McpDeploymentGatewayProgress{
			Route:        models.McpProgressItem{State: models.McpProgressDone},
			Registration: models.McpProgressItem{State: models.McpProgressPending, Message: "NotReady: mock registration is pending"},
		},
		EventsReadable: true,
		Events: []models.McpDeploymentEvent{{
			Type:           "Normal",
			Reason:         "ScalingReplicaSet",
			Message:        "Scaled up replica set mock-mcp-server-0000 from 0 to 1",
			Timestamp:      "2026-01-01T00:00:05Z",
			FirstTimestamp: "2026-01-01T00:00:05Z",
			Kind:           "Deployment",
			Name:           redhatrepos.MockMcpServerName,
		}},
	}, resp.Data)

	rr = serveMcpMockMode(routes, http.MethodGet, api.McpDeploymentListPath+"/no-such-server/progress?namespace="+redhatrepos.MockMcpNamespace, "")
	assert.Equal(t, http.StatusNotFound, rr.Code, rr.Body.String())
}

func TestMcpDeploymentsInMockMode(t *testing.T) {
	routes, _ := newMcpMockModeTestApp(true)
	listPath := api.McpDeploymentListPath + "?namespace=" + redhatrepos.MockMcpNamespace
	serverPath := api.McpDeploymentListPath + "/" + redhatrepos.MockMcpServerName + "?namespace=" + redhatrepos.MockMcpNamespace

	rr := serveMcpMockMode(routes, http.MethodGet, serverPath, "")
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var got McpDeploymentEnvelope
	decodeResponse(t, rr, &got)
	assert.Equal(t, redhatrepos.MockMcpServerName, got.Data.Name)
	assert.NotNil(t, got.Data.Gateway)
	assert.NotNil(t, got.Data.Address)
	assert.Len(t, got.Data.Conditions, 2)

	// The create asks for a ConfigMap, so the ConfigMap access check runs too.
	rr = serveMcpMockMode(routes, http.MethodPost, listPath,
		`{"data":{"image":"quay.io/example/weather:1.0","configMaps":[{"name":"mock-created-config","data":{"key":"value"}}]}}`)
	require.Equal(t, http.StatusCreated, rr.Code, rr.Body.String())
	var created McpDeploymentEnvelope
	decodeResponse(t, rr, &created)
	assert.NotEmpty(t, created.Data.UID)
	assert.Len(t, created.Data.ConfigMaps, 1)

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
	routes, _ := newMcpMockModeTestApp(false)
	for _, path := range []string{
		api.McpDeploymentListPath,
		api.McpDeploymentListPath + "/" + redhatrepos.MockMcpServerName,
		api.McpDeploymentListPath + "/" + redhatrepos.MockMcpServerName + "/progress",
		api.McpDeployPrerequisitesPath,
	} {
		rr := serveMcpMockMode(routes, http.MethodGet, path+"?namespace="+redhatrepos.MockMcpNamespace, "")
		assert.Equal(t, http.StatusForbidden, rr.Code, path)
	}
}

// Update and delete have no mock: they keep the default "not implemented" answer.
func TestMcpDeploymentUpdateAndDeleteAreNotServedInMockMode(t *testing.T) {
	routes, _ := newMcpMockModeTestApp(true)
	path := api.McpDeploymentListPath + "/" + redhatrepos.MockMcpServerName + "?namespace=" + redhatrepos.MockMcpNamespace

	for _, method := range []string{http.MethodPatch, http.MethodDelete} {
		rr := serveMcpMockMode(routes, method, path, `{"data":{}}`)
		assert.Equal(t, http.StatusInternalServerError, rr.Code, method)
	}
	rr := serveMcpMockMode(routes, http.MethodGet, path, "")
	assert.Equal(t, http.StatusOK, rr.Code, "the server is still there")
}

func TestReadsAsCaller(t *testing.T) {
	tests := []struct {
		name string
		cfg  config.EnvConfig
		want bool
	}{
		{name: "user token", cfg: config.EnvConfig{AuthMethod: config.AuthMethodUser}, want: true},
		{name: "internal", cfg: config.EnvConfig{AuthMethod: config.AuthMethodInternal}, want: false},
		{name: "internal in mock mode", cfg: config.EnvConfig{AuthMethod: config.AuthMethodInternal, MockK8Client: true}, want: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.want, readsAsCaller(api.NewTestApp(tt.cfg, noopLogger(), &fakeKubeFactory{}, nil)))
		})
	}
}
