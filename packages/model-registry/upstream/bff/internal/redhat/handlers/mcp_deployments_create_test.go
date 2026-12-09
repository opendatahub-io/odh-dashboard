package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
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

const (
	configMapsCreateBody   = `{"data":{"image":"quay.io/example/other:1.0","configMaps":[{"name":"server-config","data":{"config.toml":"x"}}]}}`
	noConfigMapsCreateBody = `{"data":{"image":"quay.io/example/other:1.0"}}`

	prerequisiteConfigMapsForbidden = "You don't have permission to create ConfigMaps in this project. Deploying this MCP server creates the ConfigMaps it requires that are missing from this project."
	prerequisiteServerKept          = `The MCP server was created without ConfigMap "server-config". Delete the MCP server from the MCP deployments page before you deploy again.`
)

func prerequisiteConfigMapError(cause error) error {
	return &redhatrepos.McpDeployConfigMapError{Kind: redhatrepos.McpPrerequisiteConfigMapKind, Name: "server-config", Cause: cause}
}

func postMcpCreate(
	t *testing.T,
	authMethod, body string,
	mcpServers *mcpServersAccessKubeClient,
	checker *fakeConfigMapsAccessChecker,
	createErr error,
) (*httptest.ResponseRecorder, *atomic.Int32) {
	t.Helper()
	var creates atomic.Int32
	withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
		createFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string, req models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
			creates.Add(1)
			if createErr != nil {
				return models.McpDeployment{}, createErr
			}
			return models.McpDeployment{Name: "mcp-test", Namespace: namespace, Image: req.Image}, nil
		},
	})
	reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
	handler := newMcpDeployGateTestAppWithAccess(t, authMethod, reader, mcpServers, checker)

	req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=team-ns", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("kubeflow-userid", "test-user")
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	return rr, &creates
}

func TestMcpDeploymentCreateChecksConfigMapAccessOnlyForARequestWithConfigMaps(t *testing.T) {
	caller := []string{"caller team-ns create"}
	tests := []struct {
		name       string
		authMethod string
		body       string
		checker    *fakeConfigMapsAccessChecker
		status     int
		wantAsks   []string
	}{
		{name: "user token, allowed", authMethod: config.AuthMethodUser, body: configMapsCreateBody, checker: &fakeConfigMapsAccessChecker{allowed: true}, status: http.StatusCreated, wantAsks: caller},
		{name: "user token, denied", authMethod: config.AuthMethodUser, body: configMapsCreateBody, checker: &fakeConfigMapsAccessChecker{}, status: http.StatusForbidden, wantAsks: caller},
		{name: "user token, no configMaps", authMethod: config.AuthMethodUser, body: noConfigMapsCreateBody, checker: &fakeConfigMapsAccessChecker{}, status: http.StatusCreated},
		{name: "user token, an empty configMaps list", authMethod: config.AuthMethodUser, body: `{"data":{"image":"quay.io/example/other:1.0","configMaps":[]}}`, checker: &fakeConfigMapsAccessChecker{}, status: http.StatusCreated},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr, creates := postMcpCreate(t, tt.authMethod, tt.body, &mcpServersAccessKubeClient{allow: true}, tt.checker, nil)

			assert.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Equal(t, tt.status == http.StatusCreated, creates.Load() == 1)
			assert.Equal(t, tt.wantAsks, tt.checker.recordedChecks())
			if tt.status == http.StatusForbidden {
				forbidden := decodeMcpForbidden(t, rr.Body.Bytes())
				assert.Equal(t, &models.McpMissingPermission{Verb: "create", Resource: "configmaps"}, forbidden.MissingPermission)
				assert.Equal(t, prerequisiteConfigMapsForbidden, forbidden.Message)
			}
		})
	}
}

func TestMcpDeploymentCreateRejectsAMalformedRequestBeforeTheConfigMapAccessCheck(t *testing.T) {
	bodies := map[string]string{
		"ConfigMap without data": `{"data":{"image":"quay.io/example/other:1.0","configMaps":[{"name":"server-config"}]}}`,
		"no image":               `{"data":{"configMaps":[{"name":"server-config","data":{"k":"v"}}]}}`,
	}
	for name, body := range bodies {
		t.Run(name, func(t *testing.T) {
			checker := &fakeConfigMapsAccessChecker{}
			rr, creates := postMcpCreate(t, config.AuthMethodUser, body, &mcpServersAccessKubeClient{allow: true}, checker, nil)

			assert.Equal(t, http.StatusBadRequest, rr.Code, rr.Body.String())
			assert.Empty(t, checker.recordedChecks())
			assert.Zero(t, creates.Load())
		})
	}
}

func TestMcpDeploymentCreateRefusedByTheAPIServer(t *testing.T) {
	configMapRefused := prerequisiteConfigMapError(fmt.Errorf("failed to create ConfigMap %q: %w", "server-config",
		apierrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, "server-config", errors.New("exceeded quota: team-quota"))))
	serverRefused := fmt.Errorf("failed to create MCPServer: %w",
		apierrors.NewForbidden(schema.GroupResource{Group: "mcp.x-k8s.io", Resource: "mcpservers"}, "", errors.New("denied")))

	tests := []struct {
		name        string
		body        string
		createErr   error
		mcpServers  *mcpServersAccessKubeClient
		checker     *fakeConfigMapsAccessChecker
		wantMessage string
		wantMissing *models.McpMissingPermission
		wantAsks    []string
	}{
		{
			name:        "the caller lost the permission to create ConfigMaps",
			body:        configMapsCreateBody,
			createErr:   configMapRefused,
			mcpServers:  &mcpServersAccessKubeClient{allow: true},
			checker:     &fakeConfigMapsAccessChecker{allowFirst: 1},
			wantMessage: prerequisiteConfigMapsForbidden,
			wantMissing: &models.McpMissingPermission{Verb: "create", Resource: "configmaps"},
			wantAsks:    []string{"caller team-ns create", "caller team-ns create"},
		},
		{
			name:        "a request without ConfigMaps: ConfigMaps are not asked about",
			body:        noConfigMapsCreateBody,
			createErr:   serverRefused,
			mcpServers:  &mcpServersAccessKubeClient{allow: true},
			checker:     &fakeConfigMapsAccessChecker{},
			wantMessage: `mcpservers.mcp.x-k8s.io is forbidden: denied`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr, _ := postMcpCreate(t, config.AuthMethodUser, tt.body, tt.mcpServers, tt.checker, tt.createErr)

			require.Equal(t, http.StatusForbidden, rr.Code, rr.Body.String())
			forbidden := decodeMcpForbidden(t, rr.Body.Bytes())
			assert.Equal(t, tt.wantMessage, forbidden.Message)
			assert.Equal(t, tt.wantMissing, forbidden.MissingPermission)
			assert.Equal(t, tt.wantAsks, tt.checker.recordedChecks())
		})
	}
}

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
			createErr := prerequisiteConfigMapError(fmt.Errorf("failed to create ConfigMap %q: %w", "server-config", tt.err))
			rr, _ := postMcpCreate(t, config.AuthMethodUser, configMapsCreateBody, &mcpServersAccessKubeClient{allow: true}, &fakeConfigMapsAccessChecker{allowed: true}, createErr)

			require.Equal(t, http.StatusBadRequest, rr.Code, rr.Body.String())
			var envelope api.ErrorEnvelope
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
			assert.Equal(t, tt.wantMessage, envelope.Error.Message)
		})
	}
}

func TestMcpDeploymentCreateSaysWhenTheServerWasKept(t *testing.T) {
	createErr := prerequisiteConfigMapError(&redhatrepos.McpServerKeptError{
		Cause: fmt.Errorf("failed to create ConfigMap %q: %w", "server-config", errors.New("connection reset by 10.0.0.1")),
	})
	rr, _ := postMcpCreate(t, config.AuthMethodUser, configMapsCreateBody, &mcpServersAccessKubeClient{allow: true}, &fakeConfigMapsAccessChecker{allowed: true}, createErr)

	require.Equal(t, http.StatusInternalServerError, rr.Code, rr.Body.String())
	var envelope api.ErrorEnvelope
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
	assert.Equal(t, `ConfigMap "server-config" could not be created in this project. `+prerequisiteServerKept, envelope.Error.Message)
	assert.NotContains(t, rr.Body.String(), "10.0.0.1")
}

func TestMcpPrerequisiteConfigMapTexts(t *testing.T) {
	assert.Empty(t, mcpPrerequisiteConfigMapTexts.nameTaken, "an existing ConfigMap is not an error for this kind")
}

func TestMcpDeploymentCreateWithGatewayAndConfigMapsChecksConfigMapAccessOnce(t *testing.T) {
	body := `{"data":{"image":"` + openShiftMcpServerTestImage + `",` + mockGatewayRef + `,"configMaps":[{"name":"server-config","data":{"config.toml":"x"}}]}}`
	checker := &fakeConfigMapsAccessChecker{}

	rr, creates := postMcpCreate(t, config.AuthMethodUser, body, &mcpServersAccessKubeClient{allow: true}, checker, nil)

	require.Equal(t, http.StatusForbidden, rr.Code, rr.Body.String())
	assert.JSONEq(t, `{"error":{"code":"403",
		"message":"You don't have permission to create ConfigMaps in this project. Deploying this MCP server creates a ConfigMap for its MCP gateway. Deploying this MCP server creates the ConfigMaps it requires that are missing from this project.",
		"missingPermission":{"verb":"create","resource":"configmaps"}}}`, rr.Body.String())
	assert.Equal(t, []string{"caller team-ns create"}, checker.recordedChecks())
	assert.Zero(t, creates.Load())
}
