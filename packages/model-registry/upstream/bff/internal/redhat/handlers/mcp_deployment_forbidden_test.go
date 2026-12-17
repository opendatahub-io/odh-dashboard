package handlers

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/runtime/schema"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	"github.com/kubeflow/hub/ui/bff/internal/models"
)

func TestWriteMcpAccessAnswer(t *testing.T) {
	permission := models.McpMissingPermission{Verb: "create", Resource: "widgets"}
	tests := []struct {
		name     string
		allowed  bool
		err      error
		want     bool
		status   int
		wantBody string
	}{
		{name: "allowed: nothing is written", allowed: true, want: true, status: http.StatusOK},
		{
			name:     "denied: the 403 names the permission and carries the caller's text",
			status:   http.StatusForbidden,
			wantBody: `{"error":{"code":"403","message":"You may not create widgets.","missingPermission":{"verb":"create","resource":"widgets"}}}`,
		},
		{
			name:     "no request identity",
			err:      fmt.Errorf("check: %w", errMissingRequestIdentity),
			status:   http.StatusBadRequest,
			wantBody: `{"error":{"code":"400","message":"check: missing RequestIdentity in context"}}`,
		},
		{
			name:     "the token is no longer accepted",
			err:      apierrors.NewUnauthorized("token expired"),
			status:   http.StatusForbidden,
			wantBody: `{"error":{"code":"403","message":"Access forbidden"}}`,
		},
		{
			name:     "the check fails: not a denial",
			allowed:  true,
			err:      errors.New("SAR failed"),
			status:   http.StatusInternalServerError,
			wantBody: `{"error":{"code":"500","message":"the server encountered a problem and could not process your request"}}`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			app := api.NewTestApp(config.EnvConfig{}, nil, nil, nil)
			rr := httptest.NewRecorder()
			r := httptest.NewRequest(http.MethodPost, "/", nil)

			got := writeMcpAccessAnswer(app, rr, r, "team-ns", permission, "You may not create widgets.", tt.allowed, tt.err)

			assert.Equal(t, tt.want, got)
			assert.Equal(t, tt.status, rr.Code)
			if tt.wantBody == "" {
				assert.Empty(t, rr.Body.String())
				return
			}
			assert.JSONEq(t, tt.wantBody, rr.Body.String())
		})
	}
}

func TestMcpServersForbiddenMessage(t *testing.T) {
	assert.Equal(t, "You don't have permission to create MCP servers in this project.", mcpServersForbiddenMessage("create"))
	assert.Equal(t, "Access forbidden", mcpServersForbiddenMessage("patch"))
}

func TestKubernetesStatusMessage(t *testing.T) {
	refused := apierrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, "settings", errors.New("exceeded quota"))
	assert.Equal(t, `configmaps "settings" is forbidden: exceeded quota`, kubernetesStatusMessage(fmt.Errorf("failed to create: %w", refused)))
	assert.Equal(t, "connection reset", kubernetesStatusMessage(errors.New("connection reset")))
}
