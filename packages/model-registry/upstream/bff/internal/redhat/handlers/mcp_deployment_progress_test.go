package handlers

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

func TestMcpDeploymentProgress(t *testing.T) {
	want := models.McpDeploymentProgress{
		Gateway: &models.McpDeploymentGatewayProgress{
			Route:        models.McpProgressItem{State: models.McpProgressFailed, Message: "NotAllowedByListeners"},
			Registration: models.McpProgressItem{State: models.McpProgressPending},
		},
		Events: []models.McpDeploymentEvent{{Type: "Normal", Reason: "Scheduled", Kind: "Pod", Name: "my-server-abc"}},
	}
	tests := []struct {
		name     string
		param    string
		repoErr  error
		status   int
		wantCall bool
	}{
		{name: "returns the progress", param: "my-server", status: http.StatusOK, wantCall: true},
		{name: "missing name", param: " ", status: http.StatusBadRequest},
		{
			name:    "unknown deployment",
			param:   "gone",
			repoErr: fmt.Errorf("%w: %q", redhatrepos.ErrMcpDeploymentNotFound, "gone"),
			status:  http.StatusNotFound, wantCall: true,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var called bool
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				progressFn: func(_ context.Context, namespace, name string) (models.McpDeploymentProgress, error) {
					called = true
					assert.Equal(t, "test-ns", namespace)
					assert.Equal(t, tt.param, name)
					return want, tt.repoErr
				},
			})
			handler := overrideMcpDeploymentProgress(newRedHatTestApp(&fakeKubeFactory{}), failDefault(t))

			req := httptest.NewRequest(http.MethodGet, api.McpDeploymentProgressPath+"?namespace=test-ns", nil)
			rr := httptest.NewRecorder()
			handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: tt.param}})

			require.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Equal(t, tt.wantCall, called)
			if tt.status == http.StatusOK {
				var resp McpDeploymentProgressEnvelope
				decodeResponse(t, rr, &resp)
				assert.Equal(t, want, resp.Data)
			}
		})
	}
}

// With the internal auth method the reads would run as the BFF service account, and only
// the user's access to the MCPServer is checked, so its gateway objects and events are not read.
func TestMcpDeploymentProgressInternalAuthReadsNothingElse(t *testing.T) {
	unknown := models.McpProgressItem{State: models.McpProgressUnknown}
	tests := []struct {
		name    string
		allow   bool
		gateway *models.McpDeploymentGateway
		getErr  error
		status  int
		want    models.McpDeploymentProgress
	}{
		{
			name:   "deployment without a gateway",
			allow:  true,
			status: http.StatusOK,
			want:   models.McpDeploymentProgress{Events: []models.McpDeploymentEvent{}},
		},
		{
			name:    "deployment with a gateway",
			allow:   true,
			gateway: &models.McpDeploymentGateway{Provider: "kuadrant", ConfigRef: "my-server-gateway-1a2b"},
			status:  http.StatusOK,
			want: models.McpDeploymentProgress{
				Gateway: &models.McpDeploymentGatewayProgress{Route: unknown, Registration: unknown},
				Events:  []models.McpDeploymentEvent{},
			},
		},
		{
			name:   "unknown deployment",
			allow:  true,
			getErr: fmt.Errorf("%w: %q", redhatrepos.ErrMcpDeploymentNotFound, "my-server"),
			status: http.StatusNotFound,
		},
		{name: "caller without get access is rejected", status: http.StatusForbidden},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				getFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace, name string) (models.McpDeployment, error) {
					return models.McpDeployment{Name: name, Namespace: namespace, Gateway: tt.gateway}, tt.getErr
				},
				progressFn: func(context.Context, string, string) (models.McpDeploymentProgress, error) {
					t.Fatal("progress details must not be read with the BFF's credentials")
					return models.McpDeploymentProgress{}, nil
				},
			})
			client := &mcpServersAccessKubeClient{allow: tt.allow}
			app := api.NewTestApp(
				config.EnvConfig{AuthMethod: config.AuthMethodInternal, DeploymentMode: config.DeploymentModeFederated},
				noopLogger(),
				&mcpServersAccessKubeFactory{client: client},
				nil,
			)

			req := httptest.NewRequest(http.MethodGet, api.McpDeploymentListPath+"/my-server/progress?namespace=team-ns", nil)
			req.Header.Set("kubeflow-userid", "test-user")
			rr := httptest.NewRecorder()
			app.Routes().ServeHTTP(rr, req)

			require.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Equal(t, []string{"get team-ns"}, client.recordedChecks())
			if tt.status == http.StatusOK {
				var resp McpDeploymentProgressEnvelope
				decodeResponse(t, rr, &resp)
				assert.NotEmpty(t, resp.Data.CheckedAt)
				resp.Data.CheckedAt = ""
				assert.Equal(t, tt.want, resp.Data)
				assert.False(t, resp.Data.EventsReadable)
			}
		})
	}
}
