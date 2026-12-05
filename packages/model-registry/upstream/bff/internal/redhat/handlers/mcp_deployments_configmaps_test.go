package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/util/validation/field"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

const configMapsCreateBody = `{"data":{"image":"quay.io/example/other:1.0","configMaps":[{"name":"server-config","data":{"config.toml":"x"}}]}}`

// A server that needs no gateway still has its ConfigMaps created by the BFF. With internal
// auth the BFF creates objects with its own service account, so it checks the user's
// permission on ConfigMaps first, and only when the request asks for ConfigMaps. With a user
// token the API server refuses the create itself, so nothing is asked beforehand.
func TestMcpDeploymentCreateChecksConfigMapAccessForConfigMapsWithoutGateway(t *testing.T) {
	tests := []struct {
		name       string
		authMethod string
		body       string
		checker    *fakeConfigMapsAccessChecker
		status     int
		wantCreate bool
		wantAsks   []string
	}{
		{name: "internal auth, allowed", authMethod: config.AuthMethodInternal, body: configMapsCreateBody, checker: &fakeConfigMapsAccessChecker{allowed: true}, status: http.StatusCreated, wantCreate: true, wantAsks: []string{"user test-user team-ns"}},
		{name: "internal auth, denied", authMethod: config.AuthMethodInternal, body: configMapsCreateBody, checker: &fakeConfigMapsAccessChecker{allowed: false}, status: http.StatusForbidden, wantAsks: []string{"user test-user team-ns"}},
		{name: "internal auth, check fails", authMethod: config.AuthMethodInternal, body: configMapsCreateBody, checker: &fakeConfigMapsAccessChecker{checkErr: errors.New("SAR failed")}, status: http.StatusInternalServerError, wantAsks: []string{"user test-user team-ns"}},
		{name: "internal auth, no configMaps", authMethod: config.AuthMethodInternal, body: `{"data":{"image":"quay.io/example/other:1.0"}}`, checker: &fakeConfigMapsAccessChecker{allowed: false}, status: http.StatusCreated, wantCreate: true},
		{name: "user token: left to the API server", authMethod: config.AuthMethodUser, body: configMapsCreateBody, checker: &fakeConfigMapsAccessChecker{allowed: false}, status: http.StatusCreated, wantCreate: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var creates atomic.Int32
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				createFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string, req models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
					creates.Add(1)
					return models.McpDeployment{Name: "mcp-test", Namespace: namespace, Image: req.Image}, nil
				},
			})
			reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
			handler := newMcpDeployGateTestAppWithAccess(t, tt.authMethod, reader, &mcpServersAccessKubeClient{allow: true}, tt.checker)

			req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=team-ns", strings.NewReader(tt.body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("kubeflow-userid", "test-user")
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, req)

			assert.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Equal(t, tt.wantCreate, creates.Load() == 1)
			assert.Equal(t, tt.wantAsks, tt.checker.recordedChecks())
			if tt.status == http.StatusForbidden {
				forbidden := decodeMcpForbidden(t, rr.Body.Bytes())
				assert.Equal(t, &models.McpMissingPermission{Verb: "create", Resource: "configmaps"}, forbidden.MissingPermission)
				assert.Contains(t, forbidden.Message, "You don't have permission to create ConfigMaps in this project.")
			}
		})
	}
}

// postConfigMapsCreate sends a create that asks for a ConfigMap to a handler whose repository
// fails with createErr.
func postConfigMapsCreate(t *testing.T, createErr error) *httptest.ResponseRecorder {
	t.Helper()
	withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
		createFn: func(context.Context, k8s.KubernetesClientInterface, string, models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
			return models.McpDeployment{}, createErr
		},
	})
	reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
	handler, _ := newMcpDeployGateTestApp(t, reader, true)

	req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=team-ns", strings.NewReader(configMapsCreateBody))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	return rr
}

// With a user token the API server is what refuses a create. Its answer names the resource,
// and the response keeps that instead of a bare "Access forbidden".
func TestMcpDeploymentCreateWithConfigMapsRefusedByAPIServerNamesTheResource(t *testing.T) {
	tests := []struct {
		name        string
		resource    schema.GroupResource
		wantMessage string
	}{
		{name: "ConfigMap", resource: schema.GroupResource{Resource: "configmaps"}, wantMessage: "You don't have permission to create ConfigMaps in this project. Deploying this MCP server creates a ConfigMap for its MCP gateway or for the catalog's default settings."},
		{name: "MCPServer", resource: schema.GroupResource{Group: "mcp.x-k8s.io", Resource: "mcpservers"}, wantMessage: "You don't have permission to create MCP servers in this project."},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr := postConfigMapsCreate(t, fmt.Errorf("failed to create: %w", apierrors.NewForbidden(tt.resource, "", errors.New("denied"))))

			require.Equal(t, http.StatusForbidden, rr.Code, rr.Body.String())
			forbidden := decodeMcpForbidden(t, rr.Body.Bytes())
			assert.Equal(t, tt.wantMessage, forbidden.Message)
			assert.Equal(t, &models.McpMissingPermission{Verb: "create", Resource: tt.resource.Resource}, forbidden.MissingPermission)
		})
	}
}

// The lookup of a ConfigMap comes before any create and can be what the API server refuses.
// The response then names the read, not a create the user may well be allowed.
func TestMcpDeploymentCreateWithConfigMapsRefusedLookupNamesTheRead(t *testing.T) {
	refused := apierrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, "server-config", errors.New("denied"))
	rr := postConfigMapsCreate(t, &redhatrepos.McpLookupError{Err: fmt.Errorf("failed to check ConfigMap %q: %w", "server-config", refused)})

	require.Equal(t, http.StatusForbidden, rr.Code, rr.Body.String())
	forbidden := decodeMcpForbidden(t, rr.Body.Bytes())
	assert.Equal(t, &models.McpMissingPermission{Verb: "get", Resource: "configmaps"}, forbidden.MissingPermission)
	assert.Equal(t, "You don't have permission to view ConfigMaps in this project. Deploying this MCP server checks which of its ConfigMaps the project already has.", forbidden.Message)
}

// An object the API server refuses is the caller's to fix, so it is a 400 with the API
// server's own message, not a 500.
func TestMcpDeploymentCreateWithConfigMapsRefusedObjectIsBadRequest(t *testing.T) {
	tests := []struct {
		name        string
		err         error
		wantMessage string
	}{
		{
			name: "invalid",
			err: apierrors.NewInvalid(schema.GroupKind{Kind: "ConfigMap"}, "server-config", field.ErrorList{
				field.TooLong(field.NewPath("data"), "", 1048576),
			}),
			wantMessage: `ConfigMap "server-config" is invalid: data: Too long: may not be more than 1048576 bytes`,
		},
		{
			name:        "bad request",
			err:         apierrors.NewBadRequest("admission webhook denied the request: key is reserved"),
			wantMessage: "admission webhook denied the request: key is reserved",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr := postConfigMapsCreate(t, fmt.Errorf("failed to create ConfigMap %q: %w", "server-config", tt.err))

			require.Equal(t, http.StatusBadRequest, rr.Code, rr.Body.String())
			var envelope api.ErrorEnvelope
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
			assert.Equal(t, tt.wantMessage, envelope.Error.Message)
		})
	}
}

// A create that fails after making default ConfigMaps still fails with its own status, and
// says which ConfigMaps are left in which project.
func TestMcpDeploymentCreateReportsConfigMapsLeftBehind(t *testing.T) {
	configMap := redhatrepos.McpLeftoverObject{Kind: "ConfigMap", Name: "server-config", Namespace: "team-ns"}
	unconfirmedConfigMap := redhatrepos.McpLeftoverObject{Kind: "ConfigMap", Name: "second-config", Namespace: "team-ns", Unconfirmed: true}

	tests := []struct {
		name        string
		cause       error
		leftovers   []redhatrepos.McpLeftoverObject
		status      int
		wantMessage string
	}{
		{
			name:        "the ConfigMap it made stays",
			cause:       errors.New("failed to create MCPServer: connection reset by 10.0.0.1"),
			leftovers:   []redhatrepos.McpLeftoverObject{configMap},
			status:      http.StatusInternalServerError,
			wantMessage: `The MCP server was not deployed. ConfigMap "server-config" was left in project "team-ns".`,
		},
		{
			name:        "a ConfigMap could not be looked for",
			cause:       context.DeadlineExceeded,
			leftovers:   []redhatrepos.McpLeftoverObject{configMap, unconfirmedConfigMap},
			status:      http.StatusInternalServerError,
			wantMessage: `The MCP server was not deployed. ConfigMap "server-config" was left in project "team-ns". ConfigMap "second-config" may have been created in project "team-ns".`,
		},
		{
			name:        "the name was taken: still a conflict",
			cause:       fmt.Errorf("%w: %q in namespace %q", redhatrepos.ErrMcpDeploymentConflict, "mcp-test", "team-ns"),
			leftovers:   []redhatrepos.McpLeftoverObject{configMap},
			status:      http.StatusConflict,
			wantMessage: `The MCP server was not deployed. ConfigMap "server-config" was left in project "team-ns".`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr := postConfigMapsCreate(t, &redhatrepos.McpCreateLeftoverError{Cause: tt.cause, Leftovers: tt.leftovers})

			require.Equal(t, tt.status, rr.Code, rr.Body.String())
			var envelope mcpCreateLeftoverEnvelope
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
			assert.Equal(t, strconv.Itoa(tt.status), envelope.Error.Code)
			assert.Equal(t, tt.wantMessage, envelope.Error.Message)
			assert.Equal(t, tt.leftovers, envelope.Error.Leftovers)
			assert.NotContains(t, rr.Body.String(), "10.0.0.1", "the cause stays in the log")
		})
	}
}
