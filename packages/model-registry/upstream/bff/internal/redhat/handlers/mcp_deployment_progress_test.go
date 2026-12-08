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

type mockMcpDeploymentProgressRepo struct {
	progressFn func(namespace, name string, readDetails bool) (models.McpDeploymentProgress, error)
}

func (m *mockMcpDeploymentProgressRepo) Progress(_ context.Context, _ k8s.KubernetesClientInterface, namespace string, name string, readDetails bool) (models.McpDeploymentProgress, error) {
	return m.progressFn(namespace, name, readDetails)
}

func withMcpDeploymentProgressRepo(t *testing.T, repo mcpDeploymentProgressRepository) {
	t.Helper()
	original := newMcpDeploymentProgressRepository
	newMcpDeploymentProgressRepository = func(*api.App) mcpDeploymentProgressRepository { return repo }
	t.Cleanup(func() { newMcpDeploymentProgressRepository = original })
}

func TestMcpDeploymentProgress(t *testing.T) {
	want := models.McpDeploymentProgress{
		HasGateway:     true,
		EventsReadable: true,
		Events:         []models.McpDeploymentEvent{{Type: "Normal", Reason: "Scheduled", Kind: "Pod", Name: "my-server-abc"}},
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
		{
			name:    "MCPServer that the caller can't read",
			param:   "my-server",
			repoErr: newForbiddenError(),
			status:  http.StatusForbidden, wantCall: true,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var called bool
			withMcpDeploymentProgressRepo(t, &mockMcpDeploymentProgressRepo{
				progressFn: func(namespace, name string, readDetails bool) (models.McpDeploymentProgress, error) {
					called = true
					assert.Equal(t, "test-ns", namespace)
					assert.Equal(t, tt.param, name)
					assert.True(t, readDetails, "with the user's token the API server enforces access")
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

func TestMcpDeploymentProgressInternalAuthReadsOnlyTheMcpServer(t *testing.T) {
	want := models.McpDeploymentProgress{Events: []models.McpDeploymentEvent{}}
	tests := []struct {
		name     string
		allow    bool
		status   int
		wantCall bool
	}{
		{name: "caller with get access", allow: true, status: http.StatusOK, wantCall: true},
		{name: "caller without get access is rejected", status: http.StatusForbidden},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var called bool
			withMcpDeploymentProgressRepo(t, &mockMcpDeploymentProgressRepo{
				progressFn: func(namespace, name string, readDetails bool) (models.McpDeploymentProgress, error) {
					called = true
					assert.Equal(t, "team-ns", namespace)
					assert.Equal(t, "my-server", name)
					assert.False(t, readDetails, "reads would run with the BFF's credentials")
					return want, nil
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
			assert.Equal(t, tt.wantCall, called)
			assert.Equal(t, []string{"get team-ns"}, client.recordedChecks())
			if tt.status == http.StatusOK {
				var resp McpDeploymentProgressEnvelope
				decodeResponse(t, rr, &resp)
				assert.Equal(t, want, resp.Data)
			}
		})
	}
}

func TestMcpDeploymentProgressUsesDefaultWithMockedCluster(t *testing.T) {
	app := api.NewTestApp(config.EnvConfig{MockK8Client: true}, noopLogger(), &fakeKubeFactory{}, nil)
	var builtDefault bool
	overrideMcpDeploymentProgress(app, func() httprouter.Handle {
		builtDefault = true
		return nil
	})
	assert.True(t, builtDefault)
}
