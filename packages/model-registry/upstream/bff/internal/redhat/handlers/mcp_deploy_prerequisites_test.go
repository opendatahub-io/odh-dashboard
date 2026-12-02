package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	"github.com/kubeflow/hub/ui/bff/internal/models"
)

// With user tokens the lookups run as the user, so the handler passes the names on.
func TestMcpDeployPrerequisites(t *testing.T) {
	found := models.McpDeployPrerequisitesStatus{
		ServiceAccounts: []models.McpPrerequisiteStatus{{Name: "mcp-viewer", State: models.McpPrerequisiteMissing}},
		ConfigMaps:      []models.McpPrerequisiteStatus{{Name: "openshift-mcp-server-config", State: models.McpPrerequisiteFound}},
		Secrets:         []models.McpPrerequisiteStatus{{Name: "mariadb-credentials", State: models.McpPrerequisiteFound}},
	}
	tests := []struct {
		name     string
		query    string
		repoErr  error
		status   int
		wantCall bool
		wantSAs  []string
		wantCMs  []string
		wantSecs []string
	}{
		{
			name:   "reports each name",
			query:  "namespace=team-ns&serviceAccount=mcp-viewer&configMap=openshift-mcp-server-config&secret=mariadb-credentials",
			status: http.StatusOK, wantCall: true,
			wantSAs: []string{"mcp-viewer"}, wantCMs: []string{"openshift-mcp-server-config"}, wantSecs: []string{"mariadb-credentials"},
		},
		{
			name:   "an invalid secret name is rejected before any lookup",
			query:  "namespace=team-ns&secret=Not_Valid",
			status: http.StatusBadRequest,
		},
		{
			name:   "repeated names are checked once",
			query:  "namespace=team-ns&serviceAccount=mcp-viewer&serviceAccount=mcp-viewer",
			status: http.StatusOK, wantCall: true,
			wantSAs: []string{"mcp-viewer"}, wantCMs: []string{},
		},
		{
			name:   "comma-separated names are split",
			query:  "namespace=team-ns&configMap=a,b&configMap=c",
			status: http.StatusOK, wantCall: true,
			wantSAs: []string{}, wantCMs: []string{"a", "b", "c"},
		},
		{
			name:    "an invalid token is rejected",
			query:   "namespace=team-ns&serviceAccount=mcp-viewer",
			repoErr: apierrors.NewUnauthorized("invalid token"),
			status:  http.StatusForbidden, wantCall: true,
			wantSAs: []string{"mcp-viewer"}, wantCMs: []string{},
		},
		{
			name:   "invalid name is rejected before any lookup",
			query:  "namespace=team-ns&configMap=Not_Valid",
			status: http.StatusBadRequest,
		},
		{
			name:   "too many names are rejected",
			query:  "namespace=team-ns&configMap=a&configMap=b&configMap=c&configMap=d&configMap=e&configMap=f&configMap=g&configMap=h&configMap=i&configMap=j&configMap=k",
			status: http.StatusBadRequest,
		},
		{
			name:   "namespace is required",
			query:  "serviceAccount=mcp-viewer",
			status: http.StatusBadRequest,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var called bool
			var got models.McpPrerequisiteNames
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				prerequisitesStatusFn: func(_ context.Context, namespace string, names models.McpPrerequisiteNames) (models.McpDeployPrerequisitesStatus, error) {
					called = true
					assert.Equal(t, "team-ns", namespace)
					got = names
					if tt.repoErr != nil {
						return models.McpDeployPrerequisitesStatus{}, tt.repoErr
					}
					return found, nil
				},
			})
			handler := overrideMcpDeployPrerequisites(newRedHatTestApp(&fakeKubeFactory{}), failDefault(t))

			req := httptest.NewRequest(http.MethodGet, api.McpDeployPrerequisitesPath+"?"+tt.query, nil)
			rr := httptest.NewRecorder()
			handler(rr, req, httprouter.Params{})

			require.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Equal(t, tt.wantCall, called)
			if tt.wantCall {
				assert.Equal(t, tt.wantSAs, got.ServiceAccounts)
				assert.Equal(t, tt.wantCMs, got.ConfigMaps)
				if tt.wantSecs == nil {
					tt.wantSecs = []string{}
				}
				assert.Equal(t, tt.wantSecs, got.Secrets)
			}
			if tt.wantCall && tt.repoErr == nil {
				var envelope McpDeployPrerequisitesStatusEnvelope
				require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
				assert.Equal(t, found, envelope.Data)
			}
		})
	}
}

// With the internal auth method the lookups would run as the BFF service account, and only
// the user's access to MCPServers is checked, so nothing is looked up.
func TestMcpDeployPrerequisitesInternalAuthReadsNothing(t *testing.T) {
	tests := []struct {
		name   string
		allow  bool
		status int
	}{
		{name: "caller who can create MCPServers gets unknown for every name", allow: true, status: http.StatusOK},
		{name: "caller without create access is rejected", status: http.StatusForbidden},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				prerequisitesStatusFn: func(context.Context, string, models.McpPrerequisiteNames) (models.McpDeployPrerequisitesStatus, error) {
					t.Fatal("prerequisites must not be looked up with the BFF's credentials")
					return models.McpDeployPrerequisitesStatus{}, nil
				},
			})
			client := &mcpServersAccessKubeClient{allow: tt.allow}
			app := api.NewTestApp(
				config.EnvConfig{AuthMethod: config.AuthMethodInternal, DeploymentMode: config.DeploymentModeFederated},
				noopLogger(),
				&mcpServersAccessKubeFactory{client: client},
				nil,
			)

			req := httptest.NewRequest(http.MethodGet,
				api.McpDeployPrerequisitesPath+"?namespace=team-ns&serviceAccount=mcp-viewer&configMap=a,b&secret=s", nil)
			req.Header.Set("kubeflow-userid", "test-user")
			rr := httptest.NewRecorder()
			app.Routes().ServeHTTP(rr, req)

			require.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Equal(t, []string{"create team-ns"}, client.recordedChecks())
			if tt.status == http.StatusOK {
				var envelope McpDeployPrerequisitesStatusEnvelope
				require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
				assert.Equal(t, models.McpDeployPrerequisitesStatus{
					ServiceAccounts: []models.McpPrerequisiteStatus{{Name: "mcp-viewer", State: models.McpPrerequisiteUnknown}},
					ConfigMaps: []models.McpPrerequisiteStatus{
						{Name: "a", State: models.McpPrerequisiteUnknown},
						{Name: "b", State: models.McpPrerequisiteUnknown},
					},
					Secrets: []models.McpPrerequisiteStatus{{Name: "s", State: models.McpPrerequisiteUnknown}},
				}, envelope.Data)
			}
		})
	}
}
