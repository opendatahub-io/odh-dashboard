package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

const openShiftMcpServerCatalogName = "com.redhat/openshift-mcp-server"

type countingOperatorReader struct {
	obj   *unstructured.Unstructured
	err   error
	calls atomic.Int32
}

func (r *countingOperatorReader) Get(context.Context) (*unstructured.Unstructured, error) {
	r.calls.Add(1)
	if r.err != nil {
		return nil, r.err
	}
	return r.obj.DeepCopy(), nil
}

const openShiftMcpServerTestImage = "registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.0"

// mcpServersAccessKubeClient answers mcpservers access checks and records them.
type mcpServersAccessKubeClient struct {
	k8s.KubernetesClientInterface
	allow bool
	// allowVerbs, when set, decides per verb instead of allow.
	allowVerbs map[string]bool
	checkErr   error

	mu     sync.Mutex
	checks []string
}

func (c *mcpServersAccessKubeClient) CanVerbMcpServersInNamespace(_ context.Context, _ *k8s.RequestIdentity, namespace, verb string) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.checks = append(c.checks, verb+" "+namespace)
	if c.allowVerbs != nil {
		return c.allowVerbs[verb], c.checkErr
	}
	return c.allow, c.checkErr
}

func (c *mcpServersAccessKubeClient) recordedChecks() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]string(nil), c.checks...)
}

type mcpServersAccessKubeFactory struct{ client *mcpServersAccessKubeClient }

func (f *mcpServersAccessKubeFactory) GetClient(context.Context) (k8s.KubernetesClientInterface, error) {
	return f.client, nil
}
func (f *mcpServersAccessKubeFactory) ExtractRequestIdentity(http.Header) (*k8s.RequestIdentity, error) {
	return &k8s.RequestIdentity{UserID: "test-user", Token: "test-token"}, nil
}
func (f *mcpServersAccessKubeFactory) ValidateRequestIdentity(*k8s.RequestIdentity) error { return nil }

// newMcpDeployGateTestApp serves the real routes with user-token auth (as RHOAI runs the
// BFF), the given MCPLifecycleOperator reader, and a fake mcpservers access check.
func newMcpDeployGateTestApp(t *testing.T, reader redhatrepos.MCPLifecycleOperatorReader, allow bool) (http.Handler, *mcpServersAccessKubeClient) {
	t.Helper()
	return newMcpDeployGateTestAppWithClient(t, reader, &mcpServersAccessKubeClient{allow: allow})
}

func newMcpDeployGateTestAppWithClient(t *testing.T, reader redhatrepos.MCPLifecycleOperatorReader, client *mcpServersAccessKubeClient) (http.Handler, *mcpServersAccessKubeClient) {
	t.Helper()
	handler := newMcpDeployGateTestAppWithAccess(t, config.AuthMethodUser, reader, client, &fakeConfigMapsAccessChecker{allowed: true})
	return handler, client
}

func operatorWithoutGateways(t *testing.T) *unstructured.Unstructured {
	t.Helper()
	obj := redhatrepos.NewMockMCPLifecycleOperator()
	unstructured.RemoveNestedField(obj.Object, "status", "availableMCPGateways")
	return obj
}

func operatorWithoutWildcardListener(t *testing.T) *unstructured.Unstructured {
	t.Helper()
	obj := redhatrepos.NewMockMCPLifecycleOperator()
	require.NoError(t, unstructured.SetNestedSlice(obj.Object, []interface{}{map[string]interface{}{
		"name": "mcp-gateway-extension", "namespace": "mcp-system", "ready": true,
		"gateway": map[string]interface{}{
			"name": "mcp-gateway", "namespace": "gateway-system",
			"listeners": []interface{}{map[string]interface{}{"name": "mcp", "hostname": "mcp.example.com"}},
		},
	}}, "status", "availableMCPGateways"))
	return obj
}

func operatorNotReady(t *testing.T) *unstructured.Unstructured {
	t.Helper()
	obj := redhatrepos.NewMockMCPLifecycleOperator()
	require.NoError(t, unstructured.SetNestedSlice(obj.Object,
		[]interface{}{map[string]interface{}{"type": "Ready", "status": "False"}}, "status", "conditions"))
	return obj
}

func deployReadinessPath(query url.Values) string {
	return api.McpDeployReadinessPath + "?" + query.Encode()
}

func TestIsOpenShiftMcpServerImage(t *testing.T) {
	tests := []struct {
		ref  string
		want bool
	}{
		{openShiftMcpServerTestImage, true},
		{"oci://registry.redhat.io/openshift-mcp-tech-preview/openshift-mcp-server-rhel9:0.4", true},
		{"mirror.example.com:5000/ocp/openshift-mcp-server-rhel9@sha256:0123abcd", true},
		{"localhost:5000/openshift-mcp-server-rhel9", true},
		{"openshift-mcp-server-rhel9:1.0", true},
		{"quay.io/example/openshift-mcp-server:latest", true},
		{"  REGISTRY.REDHAT.IO/OPENSHIFT-MCP/OPENSHIFT-MCP-SERVER-RHEL9:1.0  ", true},
		{"quay.io/containers/kubernetes_mcp_server:latest", false},
		{"quay.io/example/openshift-mcp-server-proxy:1.0", false},
		{"quay.io/openshift-mcp-server-rhel9/other-server:1.0", false},
		{"", false},
	}
	for _, tt := range tests {
		t.Run(tt.ref, func(t *testing.T) {
			assert.Equal(t, tt.want, isOpenShiftMcpServerImage(tt.ref))
		})
	}
}

func TestMcpImageRequiresGateway(t *testing.T) {
	assert.True(t, mcpImageRequiresGateway(openShiftMcpServerTestImage), "OpenShift image")
	assert.False(t, mcpImageRequiresGateway("quay.io/example/other:1.0"), "other image")
	assert.False(t, mcpImageRequiresGateway(""), "no image")
}

func TestMcpDeployReadiness(t *testing.T) {
	tests := []struct {
		name            string
		query           url.Values
		reader          *countingOperatorReader
		gatewayRequired bool
		deployable      bool
		reason          models.McpDeployReadinessReason
		wantReads       int32
		wantChecks      []string
	}{
		{
			name:            "OpenShift image with a usable gateway",
			query:           url.Values{"image": {openShiftMcpServerTestImage}},
			reader:          &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()},
			gatewayRequired: true, deployable: true, wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:            "renamed copy of the mirrored OpenShift image without a gateway",
			query:           url.Values{"image": {"mirror.example.com:5000/ocp/openshift-mcp-server-rhel9@sha256:0123abcd"}, "registryServer": {"io.example/renamed-copy"}},
			reader:          &countingOperatorReader{obj: operatorWithoutGateways(t)},
			gatewayRequired: true, reason: models.McpDeployReadinessNoGatewayAvailable, wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:            "OpenShift image when the CR cannot be read",
			query:           url.Values{"image": {openShiftMcpServerTestImage}},
			reader:          &countingOperatorReader{err: errors.New("forbidden")},
			gatewayRequired: true, reason: models.McpDeployReadinessGatewayStatusUnavailable, wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:       "other image registered under the OpenShift server name is not gated",
			query:      url.Values{"image": {"quay.io/example/other:1.0"}, "registryServer": {openShiftMcpServerCatalogName}},
			reader:     &countingOperatorReader{err: errors.New("must not be called")},
			deployable: true, wantReads: 0,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handler, client := newMcpDeployGateTestApp(t, tt.reader, true)
			tt.query.Set("namespace", "team-ns")
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, deployReadinessPath(tt.query), nil))

			require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
			var envelope McpServerDeployReadinessEnvelope
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
			assert.Equal(t, tt.gatewayRequired, envelope.Data.GatewayRequired)
			assert.Equal(t, tt.deployable, envelope.Data.Deployable)
			assert.Equal(t, tt.reason, envelope.Data.Reason)
			assert.Equal(t, tt.wantReads, tt.reader.calls.Load())
			assert.Equal(t, tt.wantChecks, client.recordedChecks())
			if tt.deployable && tt.gatewayRequired {
				require.Len(t, envelope.Data.Gateways, 1)
				assert.Equal(t, "mcp-gateway-extension", envelope.Data.Gateways[0].ExtensionName)
				assert.Equal(t, "mcp-system", envelope.Data.Gateways[0].ExtensionNamespace)
				assert.Contains(t, rr.Body.String(), `"extensionName": "mcp-gateway-extension"`)
				assert.Contains(t, rr.Body.String(), `"extensionNamespace": "mcp-system"`)
				assert.Equal(t, []models.McpGatewayListener{{Name: "mcps", Hostname: "*.mcp.example.com"}}, envelope.Data.Gateways[0].Gateway.Listeners)
			} else {
				assert.Empty(t, envelope.Data.Gateways)
			}
		})
	}
}

// Other images need no gateway, so a caller who cannot create MCP servers (or whose
// access check fails) still gets a normal answer instead of an error on every server.
func TestMcpDeployReadinessOtherImageSkipsAccessCheck(t *testing.T) {
	for name, client := range map[string]*mcpServersAccessKubeClient{
		"caller cannot create": {allow: false},
		"access check fails":   {checkErr: errors.New("SSAR failed")},
	} {
		t.Run(name, func(t *testing.T) {
			reader := &countingOperatorReader{err: errors.New("must not be called")}
			handler, client := newMcpDeployGateTestAppWithClient(t, reader, client)
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, deployReadinessPath(url.Values{
				"namespace": {"team-ns"}, "image": {"quay.io/example/other:1.0"},
			}), nil))

			require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
			var envelope McpServerDeployReadinessEnvelope
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
			assert.Equal(t, models.McpServerDeployReadiness{Deployable: true}, envelope.Data)
			assert.Empty(t, client.recordedChecks())
			assert.Zero(t, reader.calls.Load())
		})
	}
}

func TestMcpDeployReadinessErrors(t *testing.T) {
	tests := []struct {
		name   string
		query  url.Values
		status int
	}{
		{name: "missing image", query: url.Values{"namespace": {"team-ns"}, "registryServer": {openShiftMcpServerCatalogName}}, status: http.StatusBadRequest},
		{name: "missing namespace", query: url.Values{"image": {openShiftMcpServerTestImage}}, status: http.StatusBadRequest},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
			handler, _ := newMcpDeployGateTestApp(t, reader, true)
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, deployReadinessPath(tt.query), nil))

			assert.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Zero(t, reader.calls.Load(), "the gateway status must not be read")
		})
	}
}

func TestMcpDeployReadinessChecksEveryPermissionOfADeploy(t *testing.T) {
	tests := []struct {
		name              string
		mcpServers        *mcpServersAccessKubeClient
		configMaps        *fakeConfigMapsAccessChecker
		status            int
		wantMissing       *models.McpMissingPermission
		wantMessage       string
		wantConfigMapAsks []string
	}{
		{
			name:              "all allowed with a user token: the reviews are about the token's owner",
			mcpServers:        &mcpServersAccessKubeClient{allow: true},
			configMaps:        &fakeConfigMapsAccessChecker{allowed: true},
			status:            http.StatusOK,
			wantConfigMapAsks: []string{"caller team-ns create"},
		},
		{
			name:        "cannot create MCP servers: ConfigMaps are not asked about",
			mcpServers:  &mcpServersAccessKubeClient{allow: false},
			configMaps:  &fakeConfigMapsAccessChecker{allowed: true},
			status:      http.StatusForbidden,
			wantMissing: &models.McpMissingPermission{Verb: "create", Resource: "mcpservers"},
			wantMessage: "You don't have permission to create MCP servers in this project.",
		},
		{
			name:              "cannot create ConfigMaps",
			mcpServers:        &mcpServersAccessKubeClient{allow: true},
			configMaps:        &fakeConfigMapsAccessChecker{allowed: false},
			status:            http.StatusForbidden,
			wantMissing:       &models.McpMissingPermission{Verb: "create", Resource: "configmaps"},
			wantMessage:       "You don't have permission to create ConfigMaps in this project. Deploying this MCP server creates a ConfigMap for its MCP gateway.",
			wantConfigMapAsks: []string{"caller team-ns create"},
		},
		{
			name:        "the token is no longer accepted at the MCP server check",
			mcpServers:  &mcpServersAccessKubeClient{checkErr: apierrors.NewUnauthorized("token expired")},
			configMaps:  &fakeConfigMapsAccessChecker{allowed: true},
			status:      http.StatusForbidden,
			wantMessage: "Access forbidden",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
			handler := newMcpDeployGateTestAppWithAccess(t, config.AuthMethodUser, reader, tt.mcpServers, tt.configMaps)
			req := httptest.NewRequest(http.MethodGet, deployReadinessPath(url.Values{
				"namespace": {"team-ns"}, "image": {openShiftMcpServerTestImage},
			}), nil)
			req.Header.Set("kubeflow-userid", "test-user")
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, req)

			require.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Equal(t, []string{"create team-ns"}, tt.mcpServers.recordedChecks())
			assert.Equal(t, tt.wantConfigMapAsks, tt.configMaps.recordedChecks())
			if tt.status == http.StatusOK {
				assert.EqualValues(t, 1, reader.calls.Load())
				return
			}
			assert.Zero(t, reader.calls.Load(), "the gateway status must not be read")
			forbidden := decodeMcpForbidden(t, rr.Body.Bytes())
			assert.Equal(t, "403", forbidden.Code)
			assert.Equal(t, tt.wantMessage, forbidden.Message)
			assert.Equal(t, tt.wantMissing, forbidden.MissingPermission)
		})
	}
}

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
			name:   "a gateway selection with an empty extensionNamespace is a bad request",
			body:   `{"data":{"image":"` + openShiftMcpServerTestImage + `","gatewayRef":{"extensionName":"mcp-gateway-extension","extensionNamespace":"","listener":"mcps"}}}`,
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
			name:   "the extension's direct listener is rejected",
			body:   `{"data":{"image":"` + openShiftMcpServerTestImage + `","gatewayRef":{"extensionName":"mcp-gateway-extension","extensionNamespace":"mcp-system","listener":"mcp"}}}`,
			reader: &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()},
			allow:  true, status: http.StatusConflict, wantMessage: gatewayUnavailableMessage, wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:   "another extension name with the gateway's namespace and listener is rejected",
			body:   `{"data":{"image":"` + openShiftMcpServerTestImage + `","gatewayRef":{"extensionName":"other-extension","extensionNamespace":"mcp-system","listener":"mcps"}}}`,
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

	assert.Equal(t, http.StatusInternalServerError, rr.Code, rr.Body.String())
	assert.Zero(t, creates.Load(), "nothing must be created")
	assert.Zero(t, reader.calls.Load(), "the gateway status must not be read")
}

func TestMcpDeploymentCreateChecksConfigMapAccessBeforeCreating(t *testing.T) {
	tests := []struct {
		name       string
		checker    *fakeConfigMapsAccessChecker
		status     int
		wantCreate bool
	}{
		{name: "allowed", checker: &fakeConfigMapsAccessChecker{allowed: true}, status: http.StatusCreated, wantCreate: true},
		{name: "denied", checker: &fakeConfigMapsAccessChecker{allowed: false}, status: http.StatusForbidden},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr, creates := postGatewayCreate(t, tt.checker, nil)

			assert.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Equal(t, tt.wantCreate, creates == 1)
			assert.Equal(t, []string{"caller team-ns create"}, tt.checker.recordedChecks())
			if tt.status == http.StatusForbidden {
				forbidden := decodeMcpForbidden(t, rr.Body.Bytes())
				assert.Equal(t, &models.McpMissingPermission{Verb: "create", Resource: "configmaps"}, forbidden.MissingPermission)
			}
		})
	}
}

func postGatewayCreate(t *testing.T, checker *fakeConfigMapsAccessChecker, createErr error) (*httptest.ResponseRecorder, int32) {
	t.Helper()
	var creates atomic.Int32
	withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
		createFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string, req models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
			creates.Add(1)
			return models.McpDeployment{Name: "mcp-test", Namespace: namespace, Image: req.Image}, createErr
		},
	})
	reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
	handler := newMcpDeployGateTestAppWithAccess(t, config.AuthMethodUser, reader, &mcpServersAccessKubeClient{allow: true}, checker)

	req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=team-ns",
		strings.NewReader(`{"data":{"image":"`+openShiftMcpServerTestImage+`",`+mockGatewayRef+`}}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("kubeflow-userid", "test-user")
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	return rr, creates.Load()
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
		wantMessage    string
	}{
		{
			name:         "switching a deployment without a gateway to the OpenShift image is rejected",
			currentImage: otherImage,
			body:         `{"data":{"image":"` + openShiftMcpServerTestImage + `"}}`,
			reader:       &countingOperatorReader{err: errors.New("must not be called")},
			allow:        true, status: http.StatusConflict, wantGets: 1, wantChecks: []string{"patch team-ns"}, wantMessage: "This deployment has none, so deploy the server again and select a gateway.",
		},
		{
			name:           "switching to the OpenShift image without an available gateway is rejected",
			currentImage:   otherImage,
			currentGateway: withGateway,
			body:           `{"data":{"image":"` + openShiftMcpServerTestImage + `"}}`,
			reader:         &countingOperatorReader{obj: operatorWithoutGateways(t)},
			allow:          true, status: http.StatusConflict, wantGets: 1, wantReads: 1, wantChecks: []string{"patch team-ns"}, wantMessage: "No MCP gateway is available on this cluster.",
		},
		{
			name:           "switching to the OpenShift image is rejected when the gateway status cannot be read",
			currentImage:   otherImage,
			currentGateway: withGateway,
			body:           `{"data":{"image":"` + openShiftMcpServerTestImage + `"}}`,
			reader:         &countingOperatorReader{err: errors.New("forbidden")},
			allow:          true, status: http.StatusConflict, wantGets: 1, wantReads: 1, wantChecks: []string{"patch team-ns"}, wantMessage: "MCP gateway availability could not be determined.",
		},
		{
			// Whether the gateway that the deployment was created with is still usable is not checked.
			name:           "switching back to the OpenShift image is allowed for a deployment that has a gateway",
			currentImage:   otherImage,
			currentGateway: withGateway,
			body:           `{"data":{"image":"` + openShiftMcpServerTestImage + `"}}`,
			reader:         &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()},
			allow:          true, status: http.StatusOK, wantUpdate: true, wantGets: 1, wantReads: 1, wantChecks: []string{"patch team-ns"},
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
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				getFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace, name string) (models.McpDeployment, error) {
					gets.Add(1)
					return models.McpDeployment{Name: name, Namespace: namespace, Image: tt.currentImage, Gateway: tt.currentGateway}, nil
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
