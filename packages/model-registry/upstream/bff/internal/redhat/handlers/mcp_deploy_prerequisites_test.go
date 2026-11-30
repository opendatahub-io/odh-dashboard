package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	"github.com/kubeflow/hub/ui/bff/internal/models"
)

func TestMcpDeployPrerequisites(t *testing.T) {
	found := models.McpDeployPrerequisitesStatus{
		ServiceAccounts: []models.McpPrerequisiteStatus{{Name: "mcp-viewer", State: models.McpPrerequisiteMissing}},
		ConfigMaps:      []models.McpPrerequisiteStatus{{Name: "openshift-mcp-server-config", State: models.McpPrerequisiteFound}},
	}
	tests := []struct {
		name       string
		query      string
		allow      bool
		repoErr    error
		status     int
		wantCall   bool
		wantSAs    []string
		wantCMs    []string
		wantChecks []string
	}{
		{
			name:  "reports each name",
			query: "namespace=team-ns&serviceAccount=mcp-viewer&configMap=openshift-mcp-server-config",
			allow: true, status: http.StatusOK, wantCall: true,
			wantSAs: []string{"mcp-viewer"}, wantCMs: []string{"openshift-mcp-server-config"},
			wantChecks: []string{"create team-ns"},
		},
		{
			name:  "repeated names are checked once",
			query: "namespace=team-ns&serviceAccount=mcp-viewer&serviceAccount=mcp-viewer",
			allow: true, status: http.StatusOK, wantCall: true,
			wantSAs: []string{"mcp-viewer"}, wantCMs: []string{},
			wantChecks: []string{"create team-ns"},
		},
		{
			name:  "comma-separated names are split",
			query: "namespace=team-ns&configMap=a,b&configMap=c",
			allow: true, status: http.StatusOK, wantCall: true,
			wantSAs: []string{}, wantCMs: []string{"a", "b", "c"},
			wantChecks: []string{"create team-ns"},
		},
		{
			name:   "caller without create access is rejected",
			query:  "namespace=team-ns&serviceAccount=mcp-viewer",
			status: http.StatusForbidden, wantChecks: []string{"create team-ns"},
		},
		{
			name:    "an invalid token is rejected",
			query:   "namespace=team-ns&serviceAccount=mcp-viewer",
			allow:   true,
			repoErr: apierrors.NewUnauthorized("invalid token"),
			status:  http.StatusForbidden, wantCall: true,
			wantSAs: []string{"mcp-viewer"}, wantCMs: []string{},
			wantChecks: []string{"create team-ns"},
		},
		{
			name:   "invalid name is rejected before any check",
			query:  "namespace=team-ns&configMap=Not_Valid",
			allow:  true,
			status: http.StatusBadRequest,
		},
		{
			name:   "too many names are rejected",
			query:  "namespace=team-ns&configMap=a&configMap=b&configMap=c&configMap=d&configMap=e&configMap=f&configMap=g&configMap=h&configMap=i&configMap=j&configMap=k",
			allow:  true,
			status: http.StatusBadRequest,
		},
		{
			name:   "namespace is required",
			query:  "serviceAccount=mcp-viewer",
			allow:  true,
			status: http.StatusBadRequest,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var called bool
			var gotSAs, gotCMs []string
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				prerequisitesStatusFn: func(_ context.Context, namespace string, serviceAccounts, configMaps []string) (models.McpDeployPrerequisitesStatus, error) {
					called = true
					assert.Equal(t, "team-ns", namespace)
					gotSAs, gotCMs = serviceAccounts, configMaps
					if tt.repoErr != nil {
						return models.McpDeployPrerequisitesStatus{}, tt.repoErr
					}
					return found, nil
				},
			})
			client := &mcpServersAccessKubeClient{allow: tt.allow}
			app := api.NewTestApp(
				config.EnvConfig{AuthMethod: config.AuthMethodInternal, DeploymentMode: config.DeploymentModeFederated},
				noopLogger(),
				&mcpServersAccessKubeFactory{client: client},
				nil,
			)

			req := httptest.NewRequest(http.MethodGet, api.McpDeployPrerequisitesPath+"?"+tt.query, nil)
			req.Header.Set("kubeflow-userid", "test-user")
			rr := httptest.NewRecorder()
			app.Routes().ServeHTTP(rr, req)

			require.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Equal(t, tt.wantCall, called)
			assert.Equal(t, tt.wantChecks, client.recordedChecks())
			if tt.wantCall {
				assert.Equal(t, tt.wantSAs, gotSAs)
				assert.Equal(t, tt.wantCMs, gotCMs)
			}
			if tt.wantCall && tt.repoErr == nil {
				var envelope McpDeployPrerequisitesStatusEnvelope
				require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
				assert.Equal(t, found, envelope.Data)
			}
		})
	}
}
