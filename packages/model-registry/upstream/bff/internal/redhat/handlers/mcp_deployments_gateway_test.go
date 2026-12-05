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

// mockGatewayRef selects the gateway and wildcard listener of NewMockMCPLifecycleOperator.
const mockGatewayRef = `"gatewayRef":{"extensionName":"mcp-gateway-extension","extensionNamespace":"mcp-system","listener":"mcps"}`

const (
	gatewayRequiredMessage    = "This MCP server requires an MCP gateway."
	gatewayUnavailableMessage = "The selected MCP gateway or listener is no longer available."
)

func TestMcpDeploymentCreateGatewayGate(t *testing.T) {
	tests := []struct {
		name        string
		body        string
		reader      *countingOperatorReader
		allow       bool
		status      int
		wantMessage string
		wantCreate  bool
		wantReads   int32
		wantChecks  []string
	}{
		{
			name:   "OpenShift image without a gateway selection is rejected without reading the CR",
			body:   `{"data":{"image":"` + openShiftMcpServerTestImage + `"}}`,
			reader: &countingOperatorReader{err: errors.New("must not be called")},
			allow:  true, status: http.StatusBadRequest, wantMessage: "gatewayRef is required",
		},
		{
			name:   "a gateway selection with an empty field is a bad request, whatever the gateways are",
			body:   `{"data":{"image":"` + openShiftMcpServerTestImage + `","gatewayRef":{"extensionName":"","extensionNamespace":"mcp-system","listener":"mcps"}}}`,
			reader: &countingOperatorReader{err: errors.New("must not be called")},
			allow:  true, status: http.StatusBadRequest, wantMessage: "gatewayRef needs extensionName, extensionNamespace and listener",
		},
		{
			name:   "a missing image is reported before the gateway selection",
			body:   `{"data":{` + mockGatewayRef + `}}`,
			reader: &countingOperatorReader{err: errors.New("must not be called")},
			allow:  true, status: http.StatusBadRequest, wantMessage: "image is required",
		},
		{
			name:   "OpenShift image without a gateway is rejected",
			body:   `{"data":{"image":"` + openShiftMcpServerTestImage + `",` + mockGatewayRef + `}}`,
			reader: &countingOperatorReader{obj: operatorWithoutGateways(t)},
			allow:  true, status: http.StatusConflict, wantMessage: gatewayRequiredMessage + " No MCP gateway is available on this cluster.", wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:   "OpenShift image with a gateway that has no wildcard listener is rejected",
			body:   `{"data":{"image":"` + openShiftMcpServerTestImage + `",` + mockGatewayRef + `}}`,
			reader: &countingOperatorReader{obj: operatorWithoutWildcardListener(t)},
			allow:  true, status: http.StatusConflict, wantMessage: gatewayRequiredMessage + " No MCP gateway on this cluster has a listener with a wildcard hostname.", wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:   "renamed registration of the OpenShift image with the operator not ready is rejected",
			body:   `{"data":{"registryServer":"io.example/renamed-copy","image":"` + openShiftMcpServerTestImage + `",` + mockGatewayRef + `}}`,
			reader: &countingOperatorReader{obj: operatorNotReady(t)},
			allow:  true, status: http.StatusConflict, wantMessage: gatewayRequiredMessage + " The MCP lifecycle operator is not ready.", wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:   "OpenShift image is rejected when the gateway status cannot be read",
			body:   `{"data":{"image":"` + openShiftMcpServerTestImage + `",` + mockGatewayRef + `}}`,
			reader: &countingOperatorReader{err: errors.New("forbidden")},
			allow:  true, status: http.StatusConflict, wantMessage: gatewayRequiredMessage + " MCP gateway availability could not be determined.", wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:   "a listener the gateway does not have is rejected",
			body:   `{"data":{"image":"` + openShiftMcpServerTestImage + `","gatewayRef":{"extensionName":"mcp-gateway-extension","extensionNamespace":"mcp-system","listener":"gone"}}}`,
			reader: &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()},
			allow:  true, status: http.StatusConflict, wantMessage: gatewayUnavailableMessage, wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:   "the extension's direct listener is rejected",
			body:   `{"data":{"image":"` + openShiftMcpServerTestImage + `","gatewayRef":{"extensionName":"mcp-gateway-extension","extensionNamespace":"mcp-system","listener":"mcp"}}}`,
			reader: &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()},
			allow:  true, status: http.StatusConflict, wantMessage: gatewayUnavailableMessage, wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:   "the Gateway's namespace in place of the extension's is rejected",
			body:   `{"data":{"image":"` + openShiftMcpServerTestImage + `","gatewayRef":{"extensionName":"mcp-gateway-extension","extensionNamespace":"gateway-system","listener":"mcps"}}}`,
			reader: &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()},
			allow:  true, status: http.StatusConflict, wantMessage: gatewayUnavailableMessage, wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:   "OpenShift image with an available gateway is created",
			body:   `{"data":{"image":"` + openShiftMcpServerTestImage + `",` + mockGatewayRef + `}}`,
			reader: &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()},
			allow:  true, status: http.StatusCreated, wantCreate: true, wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:   "other image with a gateway selection is rejected without reading the CR",
			body:   `{"data":{"image":"quay.io/example/other:1.0",` + mockGatewayRef + `}}`,
			reader: &countingOperatorReader{err: errors.New("must not be called")},
			allow:  true, status: http.StatusBadRequest, wantMessage: "gatewayRef is only supported for MCP servers that require an MCP gateway",
		},
		{
			name:   "other image registered under the OpenShift server name is created without reading the CR",
			body:   `{"data":{"registryServer":"` + openShiftMcpServerCatalogName + `","image":"quay.io/example/other:1.0"}}`,
			reader: &countingOperatorReader{err: errors.New("must not be called")},
			allow:  true, status: http.StatusCreated, wantCreate: true,
		},
		{
			name:   "other server is created without reading the CR",
			body:   `{"data":{"image":"quay.io/example/other:1.0"}}`,
			reader: &countingOperatorReader{err: errors.New("must not be called")},
			allow:  true, status: http.StatusCreated, wantCreate: true,
		},
		{
			name:   "OpenShift image for a caller who cannot create does not reveal the gateway status",
			body:   `{"data":{"image":"` + openShiftMcpServerTestImage + `",` + mockGatewayRef + `}}`,
			reader: &countingOperatorReader{obj: operatorWithoutGateways(t)},
			allow:  false, status: http.StatusForbidden, wantChecks: []string{"create team-ns"},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var creates atomic.Int32
			var gotRef *models.McpDeploymentGatewayRef
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				createFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string, req models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
					creates.Add(1)
					gotRef = req.GatewayRef
					return models.McpDeployment{Name: "mcp-test", Namespace: namespace, Image: req.Image}, nil
				},
			})
			handler, client := newMcpDeployGateTestApp(t, tt.reader, tt.allow)

			req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=team-ns", strings.NewReader(tt.body))
			req.Header.Set("Content-Type", "application/json")
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, req)

			require.Equal(t, tt.status, rr.Code, rr.Body.String())
			if tt.wantMessage != "" {
				assert.Contains(t, rr.Body.String(), tt.wantMessage)
			}
			assert.Equal(t, tt.wantCreate, creates.Load() == 1)
			if tt.wantCreate && strings.Contains(tt.body, "gatewayRef") {
				assert.Equal(t, &models.McpDeploymentGatewayRef{ExtensionName: "mcp-gateway-extension", ExtensionNamespace: "mcp-system", Listener: "mcps"}, gotRef)
			}
			assert.Equal(t, tt.wantReads, tt.reader.calls.Load())
			assert.Equal(t, tt.wantChecks, client.recordedChecks())
		})
	}
}

func TestMcpDeploymentCreateGatewayGateAccessCheckError(t *testing.T) {
	var creates atomic.Int32
	withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
		createFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string, req models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
			creates.Add(1)
			return models.McpDeployment{Name: "mcp-test", Namespace: namespace, Image: req.Image}, nil
		},
	})
	reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
	handler, _ := newMcpDeployGateTestAppWithClient(t, reader, &mcpServersAccessKubeClient{checkErr: errors.New("SSAR failed")})

	req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=team-ns",
		strings.NewReader(`{"data":{"image":"`+openShiftMcpServerTestImage+`",`+mockGatewayRef+`}}`))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)

	// A check that could not be made is not a denial, so it is not reported as 403.
	assert.Equal(t, http.StatusInternalServerError, rr.Code, rr.Body.String())
	assert.Zero(t, creates.Load(), "nothing must be created")
	assert.Zero(t, reader.calls.Load(), "the gateway status must not be read")
}

// With internal auth the BFF creates objects with its own service account, so it checks the
// user's permission on ConfigMaps before creating the gateway ConfigMap. With a user token the
// API server refuses the create itself, so nothing is asked beforehand.
func TestMcpDeploymentCreateChecksConfigMapAccessForInternalAuthOnly(t *testing.T) {
	tests := []struct {
		name       string
		authMethod string
		checker    *fakeConfigMapsAccessChecker
		status     int
		wantCreate bool
		wantAsks   []string
	}{
		{name: "internal auth, allowed", authMethod: config.AuthMethodInternal, checker: &fakeConfigMapsAccessChecker{allowed: true}, status: http.StatusCreated, wantCreate: true, wantAsks: []string{"user test-user team-ns"}},
		{name: "internal auth, denied", authMethod: config.AuthMethodInternal, checker: &fakeConfigMapsAccessChecker{allowed: false}, status: http.StatusForbidden, wantAsks: []string{"user test-user team-ns"}},
		{name: "internal auth, check fails", authMethod: config.AuthMethodInternal, checker: &fakeConfigMapsAccessChecker{checkErr: errors.New("SAR failed")}, status: http.StatusInternalServerError, wantAsks: []string{"user test-user team-ns"}},
		{name: "user token: left to the API server", authMethod: config.AuthMethodUser, checker: &fakeConfigMapsAccessChecker{allowed: false}, status: http.StatusCreated, wantCreate: true},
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

			req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=team-ns",
				strings.NewReader(`{"data":{"image":"`+openShiftMcpServerTestImage+`",`+mockGatewayRef+`}}`))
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

// With a user token the API server is what refuses a create. Its answer names the resource,
// and the response keeps that instead of a bare "Access forbidden".
func TestMcpDeploymentCreateRefusedByAPIServerNamesTheResource(t *testing.T) {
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
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				createFn: func(context.Context, k8s.KubernetesClientInterface, string, models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
					return models.McpDeployment{}, fmt.Errorf("failed to create: %w", apierrors.NewForbidden(tt.resource, "", errors.New("denied")))
				},
			})
			reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
			handler, _ := newMcpDeployGateTestApp(t, reader, true)

			req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=team-ns",
				strings.NewReader(`{"data":{"image":"`+openShiftMcpServerTestImage+`",`+mockGatewayRef+`}}`))
			req.Header.Set("Content-Type", "application/json")
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, req)

			require.Equal(t, http.StatusForbidden, rr.Code, rr.Body.String())
			forbidden := decodeMcpForbidden(t, rr.Body.Bytes())
			assert.Equal(t, tt.wantMessage, forbidden.Message)
			assert.Equal(t, &models.McpMissingPermission{Verb: "create", Resource: tt.resource.Resource}, forbidden.MissingPermission)
		})
	}
}

// postGatewayCreate sends a create for the gated image to a handler whose repository fails
// with createErr.
func postGatewayCreate(t *testing.T, createErr error) *httptest.ResponseRecorder {
	t.Helper()
	withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
		createFn: func(context.Context, k8s.KubernetesClientInterface, string, models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
			return models.McpDeployment{}, createErr
		},
	})
	reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
	handler, _ := newMcpDeployGateTestApp(t, reader, true)

	req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=team-ns",
		strings.NewReader(`{"data":{"image":"`+openShiftMcpServerTestImage+`",`+mockGatewayRef+`}}`))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	return rr
}

// An object the API server refuses is the caller's to fix, so it is a 400 with the API
// server's own message, not a 500.
func TestMcpDeploymentCreateRefusedObjectIsBadRequest(t *testing.T) {
	mcpServers := schema.GroupKind{Group: "mcp.x-k8s.io", Kind: "MCPServer"}
	tests := []struct {
		name        string
		err         error
		wantMessage string
	}{
		{
			name: "invalid",
			err: apierrors.NewInvalid(mcpServers, "ocp-mcp-server", field.ErrorList{
				field.Invalid(field.NewPath("spec", "config", "port"), 70000, "must be less than or equal to 65535"),
			}),
			wantMessage: `MCPServer.mcp.x-k8s.io "ocp-mcp-server" is invalid: spec.config.port: Invalid value: 70000: must be less than or equal to 65535`,
		},
		{
			name:        "bad request",
			err:         apierrors.NewBadRequest("admission webhook denied the request: env name is reserved"),
			wantMessage: "admission webhook denied the request: env name is reserved",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr := postGatewayCreate(t, fmt.Errorf("failed to create MCPServer: %w", tt.err))

			require.Equal(t, http.StatusBadRequest, rr.Code, rr.Body.String())
			var envelope api.ErrorEnvelope
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
			assert.Equal(t, tt.wantMessage, envelope.Error.Message)
		})
	}
}

// A create that fails and cannot undo itself still fails with its own status, and says which
// objects are left in which project.
func TestMcpDeploymentCreateReportsLeftovers(t *testing.T) {
	configMap := redhatrepos.McpLeftoverObject{Kind: "ConfigMap", Name: "ocp-mcp-server-gateway-1a2b", Namespace: "team-ns"}
	server := redhatrepos.McpLeftoverObject{Kind: "MCPServer", Name: "ocp-mcp-server", Namespace: "team-ns"}
	unconfirmedServer := server
	unconfirmedServer.Unconfirmed = true

	tests := []struct {
		name        string
		cause       error
		leftovers   []redhatrepos.McpLeftoverObject
		status      int
		wantMessage string
	}{
		{
			name:        "the server and its ConfigMap stay",
			cause:       errors.New("failed to set the owner: connection reset by 10.0.0.1"),
			leftovers:   []redhatrepos.McpLeftoverObject{server, configMap},
			status:      http.StatusInternalServerError,
			wantMessage: `The MCP server was not deployed. MCPServer "ocp-mcp-server" was left in project "team-ns". ConfigMap "ocp-mcp-server-gateway-1a2b" was left in project "team-ns".`,
		},
		{
			name:        "the server could not be looked for",
			cause:       context.DeadlineExceeded,
			leftovers:   []redhatrepos.McpLeftoverObject{configMap, unconfirmedServer},
			status:      http.StatusInternalServerError,
			wantMessage: `The MCP server was not deployed. ConfigMap "ocp-mcp-server-gateway-1a2b" was left in project "team-ns". MCPServer "ocp-mcp-server" may have been created in project "team-ns".`,
		},
		{
			name:        "the name was taken: still a conflict",
			cause:       fmt.Errorf("%w: %q in namespace %q", redhatrepos.ErrMcpDeploymentConflict, "ocp-mcp-server", "team-ns"),
			leftovers:   []redhatrepos.McpLeftoverObject{configMap},
			status:      http.StatusConflict,
			wantMessage: `The MCP server was not deployed. ConfigMap "ocp-mcp-server-gateway-1a2b" was left in project "team-ns".`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr := postGatewayCreate(t, &redhatrepos.McpCreateLeftoverError{Cause: tt.cause, Leftovers: tt.leftovers})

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

func TestMcpDeploymentUpdateGatewayGate(t *testing.T) {
	const otherImage = "quay.io/example/other:1.0"
	withGateway := &models.McpDeploymentGateway{Provider: "kuadrant", ConfigRef: "mcp-test-gateway-1a2b"}
	tests := []struct {
		name           string
		currentImage   string
		currentGateway *models.McpDeploymentGateway
		body           string
		reader         *countingOperatorReader
		allow          bool
		status         int
		wantUpdate     bool
		wantGets       int32
		wantReads      int32
		wantChecks     []string
		// gatewayRef is what the deployment's own gateway ConfigMap says; nil means the default.
		gatewayRef    *models.McpDeploymentGatewayRef
		gatewayRefErr error
		wantRefReads  []string
		wantMessage   string
	}{
		{
			name:         "switching a deployment without a gateway to the OpenShift image is rejected",
			currentImage: otherImage,
			body:         `{"data":{"image":"` + openShiftMcpServerTestImage + `"}}`,
			reader:       &countingOperatorReader{err: errors.New("must not be called")},
			allow:        true, status: http.StatusConflict, wantGets: 1, wantChecks: []string{"patch team-ns"},
		},
		{
			name:           "switching to the OpenShift image without an available gateway is rejected",
			currentImage:   otherImage,
			currentGateway: withGateway,
			body:           `{"data":{"image":"` + openShiftMcpServerTestImage + `"}}`,
			reader:         &countingOperatorReader{obj: operatorWithoutGateways(t)},
			allow:          true, status: http.StatusConflict, wantGets: 1, wantReads: 1, wantChecks: []string{"patch team-ns"},
		},
		{
			name:           "switching to the OpenShift image is rejected when the gateway status cannot be read",
			currentImage:   otherImage,
			currentGateway: withGateway,
			body:           `{"data":{"image":"` + openShiftMcpServerTestImage + `"}}`,
			reader:         &countingOperatorReader{err: errors.New("forbidden")},
			allow:          true, status: http.StatusConflict, wantGets: 1, wantReads: 1, wantChecks: []string{"patch team-ns"},
		},
		{
			name:           "switching back to the OpenShift image is allowed while the deployment's own gateway is usable",
			currentImage:   otherImage,
			currentGateway: withGateway,
			body:           `{"data":{"image":"` + openShiftMcpServerTestImage + `"}}`,
			reader:         &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()},
			allow:          true, status: http.StatusOK, wantUpdate: true, wantGets: 1, wantReads: 1, wantChecks: []string{"patch team-ns"},
			wantRefReads: []string{"team-ns/mcp-test-gateway-1a2b"},
		},
		{
			name:           "switching back is rejected when the deployment's own gateway is gone, even if another is usable",
			currentImage:   otherImage,
			currentGateway: withGateway,
			body:           `{"data":{"image":"` + openShiftMcpServerTestImage + `"}}`,
			reader:         &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()},
			allow:          true, status: http.StatusConflict, wantGets: 1, wantReads: 1, wantChecks: []string{"patch team-ns"},
			gatewayRef:   &models.McpDeploymentGatewayRef{ExtensionName: "removed-extension", ExtensionNamespace: "mcp-system", Listener: "mcps"},
			wantRefReads: []string{"team-ns/mcp-test-gateway-1a2b"},
			wantMessage:  "The MCP gateway or listener that this deployment uses is no longer available.",
		},
		{
			name:           "switching back is rejected when the deployment's listener is no longer a usable one",
			currentImage:   otherImage,
			currentGateway: withGateway,
			body:           `{"data":{"image":"` + openShiftMcpServerTestImage + `"}}`,
			reader:         &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()},
			allow:          true, status: http.StatusConflict, wantGets: 1, wantReads: 1, wantChecks: []string{"patch team-ns"},
			gatewayRef:   &models.McpDeploymentGatewayRef{ExtensionName: "mcp-gateway-extension", ExtensionNamespace: "mcp-system", Listener: "mcp"},
			wantRefReads: []string{"team-ns/mcp-test-gateway-1a2b"},
			wantMessage:  "The MCP gateway or listener that this deployment uses is no longer available.",
		},
		{
			name:           "switching back is rejected when the deployment's gateway ConfigMap is missing",
			currentImage:   otherImage,
			currentGateway: withGateway,
			body:           `{"data":{"image":"` + openShiftMcpServerTestImage + `"}}`,
			reader:         &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()},
			allow:          true, status: http.StatusConflict, wantGets: 1, wantReads: 1, wantChecks: []string{"patch team-ns"},
			gatewayRefErr: fmt.Errorf("%w: ConfigMap", redhatrepos.ErrMcpGatewayConfigNotFound),
			wantRefReads:  []string{"team-ns/mcp-test-gateway-1a2b"},
			wantMessage:   "The gateway configuration of this deployment is missing, so deploy the server again and select a gateway.",
		},
		{
			name:           "switching back fails when the deployment's gateway ConfigMap cannot be read",
			currentImage:   otherImage,
			currentGateway: withGateway,
			body:           `{"data":{"image":"` + openShiftMcpServerTestImage + `"}}`,
			reader:         &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()},
			allow:          true, status: http.StatusInternalServerError, wantGets: 1, wantReads: 1, wantChecks: []string{"patch team-ns"},
			gatewayRefErr: errors.New("connection reset"),
			wantRefReads:  []string{"team-ns/mcp-test-gateway-1a2b"},
		},
		{
			name:         "switching to the OpenShift image for a caller who cannot update does not reveal the gateway status",
			currentImage: otherImage,
			body:         `{"data":{"image":"` + openShiftMcpServerTestImage + `"}}`,
			reader:       &countingOperatorReader{obj: operatorWithoutGateways(t)},
			allow:        false, status: http.StatusForbidden, wantChecks: []string{"patch team-ns"},
		},
		{
			name:         "editing an existing OpenShift deployment without a gateway is allowed",
			currentImage: openShiftMcpServerTestImage,
			body:         `{"data":{"displayName":"Renamed","image":"` + openShiftMcpServerTestImage + `","yaml":"config:\n  port: 8080\n"}}`,
			reader:       &countingOperatorReader{err: errors.New("must not be called")},
			allow:        true, status: http.StatusOK, wantUpdate: true, wantGets: 1, wantChecks: []string{"patch team-ns"},
		},
		{
			name:         "changing to another image is not gated",
			currentImage: otherImage,
			body:         `{"data":{"image":"quay.io/example/other:2.0"}}`,
			reader:       &countingOperatorReader{err: errors.New("must not be called")},
			allow:        true, status: http.StatusOK, wantUpdate: true,
		},
		{
			name:         "an update without an image is not gated",
			currentImage: otherImage,
			body:         `{"data":{"displayName":"Renamed"}}`,
			reader:       &countingOperatorReader{err: errors.New("must not be called")},
			allow:        true, status: http.StatusOK, wantUpdate: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var gets, updates atomic.Int32
			var refReads []string
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				getFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace, name string) (models.McpDeployment, error) {
					gets.Add(1)
					return models.McpDeployment{Name: name, Namespace: namespace, Image: tt.currentImage, Gateway: tt.currentGateway}, nil
				},
				gatewayRefFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace, configRef string) (models.McpDeploymentGatewayRef, error) {
					refReads = append(refReads, namespace+"/"+configRef)
					if tt.gatewayRefErr != nil {
						return models.McpDeploymentGatewayRef{}, tt.gatewayRefErr
					}
					if tt.gatewayRef != nil {
						return *tt.gatewayRef, nil
					}
					return models.McpDeploymentGatewayRef{ExtensionName: "mcp-gateway-extension", ExtensionNamespace: "mcp-system", Listener: "mcps"}, nil
				},
				updateFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace, name string, _ models.McpDeploymentUpdateRequest) (models.McpDeployment, error) {
					updates.Add(1)
					return models.McpDeployment{Name: name, Namespace: namespace}, nil
				},
			})
			handler, client := newMcpDeployGateTestApp(t, tt.reader, tt.allow)

			req := httptest.NewRequest(http.MethodPatch, api.McpDeploymentListPath+"/mcp-test?namespace=team-ns", strings.NewReader(tt.body))
			req.Header.Set("Content-Type", "application/json")
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, req)

			require.Equal(t, tt.status, rr.Code, rr.Body.String())
			if tt.status == http.StatusConflict {
				assert.Contains(t, rr.Body.String(), gatewayRequiredMessage)
				assert.Contains(t, rr.Body.String(), tt.wantMessage)
			}
			assert.Equal(t, tt.wantRefReads, refReads)
			assert.Equal(t, tt.wantUpdate, updates.Load() == 1)
			assert.Equal(t, tt.wantGets, gets.Load())
			assert.Equal(t, tt.wantReads, tt.reader.calls.Load())
			assert.Equal(t, tt.wantChecks, client.recordedChecks())
		})
	}
}

func TestMcpDeploymentUpdateGatewayGateDeploymentNotFound(t *testing.T) {
	var updates atomic.Int32
	withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
		getFn: func(context.Context, k8s.KubernetesClientInterface, string, string) (models.McpDeployment, error) {
			return models.McpDeployment{}, redhatrepos.ErrMcpDeploymentNotFound
		},
		updateFn: func(context.Context, k8s.KubernetesClientInterface, string, string, models.McpDeploymentUpdateRequest) (models.McpDeployment, error) {
			updates.Add(1)
			return models.McpDeployment{}, nil
		},
	})
	reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
	handler, _ := newMcpDeployGateTestApp(t, reader, true)

	req := httptest.NewRequest(http.MethodPatch, api.McpDeploymentListPath+"/missing?namespace=team-ns",
		strings.NewReader(`{"data":{"image":"`+openShiftMcpServerTestImage+`"}}`))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)

	assert.Equal(t, http.StatusNotFound, rr.Code, rr.Body.String())
	assert.Zero(t, updates.Load(), "nothing must be updated")
	assert.Zero(t, reader.calls.Load(), "the gateway status must not be read")
}

// The repository applies updates as a Kubernetes patch, so the gate checks the patch verb:
// a caller who may patch but not update can switch images, and the reverse cannot.
func TestMcpDeploymentUpdateGatewayGateChecksPatchVerb(t *testing.T) {
	tests := []struct {
		name       string
		verbs      map[string]bool
		status     int
		wantUpdate bool
		wantReads  int32
	}{
		{name: "patch allowed, update denied", verbs: map[string]bool{"patch": true}, status: http.StatusOK, wantUpdate: true, wantReads: 1},
		{name: "update allowed, patch denied", verbs: map[string]bool{"update": true}, status: http.StatusForbidden},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var updates atomic.Int32
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				getFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace, name string) (models.McpDeployment, error) {
					return models.McpDeployment{
						Name: name, Namespace: namespace, Image: "quay.io/example/other:1.0",
						Gateway: &models.McpDeploymentGateway{Provider: "kuadrant", ConfigRef: "mcp-test-gateway-1a2b"},
					}, nil
				},
				updateFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace, name string, _ models.McpDeploymentUpdateRequest) (models.McpDeployment, error) {
					updates.Add(1)
					return models.McpDeployment{Name: name, Namespace: namespace}, nil
				},
			})
			reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
			handler, _ := newMcpDeployGateTestAppWithClient(t, reader, &mcpServersAccessKubeClient{allowVerbs: tt.verbs})

			req := httptest.NewRequest(http.MethodPatch, api.McpDeploymentListPath+"/mcp-test?namespace=team-ns",
				strings.NewReader(`{"data":{"image":"`+openShiftMcpServerTestImage+`"}}`))
			req.Header.Set("Content-Type", "application/json")
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, req)

			assert.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Equal(t, tt.wantUpdate, updates.Load() == 1)
			assert.Equal(t, tt.wantReads, reader.calls.Load())
		})
	}
}

// A caller who may patch but cannot read the current deployment gets the Kubernetes error
// for the read, and nothing is updated or revealed.
func TestMcpDeploymentUpdateGatewayGateGetForbidden(t *testing.T) {
	var updates atomic.Int32
	withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
		getFn: func(context.Context, k8s.KubernetesClientInterface, string, string) (models.McpDeployment, error) {
			return models.McpDeployment{}, apierrors.NewForbidden(schema.GroupResource{Group: "mcp.x-k8s.io", Resource: "mcpservers"}, "mcp-test", errors.New("denied"))
		},
		updateFn: func(context.Context, k8s.KubernetesClientInterface, string, string, models.McpDeploymentUpdateRequest) (models.McpDeployment, error) {
			updates.Add(1)
			return models.McpDeployment{}, nil
		},
	})
	reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
	handler, _ := newMcpDeployGateTestApp(t, reader, true)

	req := httptest.NewRequest(http.MethodPatch, api.McpDeploymentListPath+"/mcp-test?namespace=team-ns",
		strings.NewReader(`{"data":{"image":"`+openShiftMcpServerTestImage+`"}}`))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)

	assert.Equal(t, http.StatusForbidden, rr.Code, rr.Body.String())
	assert.Zero(t, updates.Load(), "nothing must be updated")
	assert.Zero(t, reader.calls.Load(), "the gateway status must not be read")
}
