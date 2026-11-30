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
