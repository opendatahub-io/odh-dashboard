package handlers

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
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
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/util/validation/field"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

// openShiftMcpServerCatalogName is the catalog name of the MCP server for Red Hat OpenShift.
// Names never decide whether a gateway is required; tests use it to show that.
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
	// allowFirst is the number of checks that pass before the fields above apply.
	allowFirst int

	mu     sync.Mutex
	checks []string
}

func (c *mcpServersAccessKubeClient) CanVerbMcpServersInNamespace(_ context.Context, _ *k8s.RequestIdentity, namespace, verb string) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.checks = append(c.checks, verb+" "+namespace)
	if len(c.checks) <= c.allowFirst {
		return true, nil
	}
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
	assert.True(t, mcpImageRequiresGateway(openShiftMcpServerTestImage), "OpenShift image") //nolint:staticcheck
	assert.False(t, mcpImageRequiresGateway("quay.io/example/other:1.0"), "other image")    //nolint:staticcheck
	assert.False(t, mcpImageRequiresGateway(""), "no image")                                //nolint:staticcheck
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
			// Which gateway state gives which reason is the repository's to test. Here: a
			// server that cannot be deployed is still a 200, with the reason and no gateways.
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

// Deploying with a gateway creates an MCPServer and a ConfigMap, so readiness answers for both
// permissions and says which one is missing.
func TestMcpDeployReadinessChecksEveryPermissionOfADeploy(t *testing.T) {
	tests := []struct {
		name              string
		authMethod        string
		mcpServers        *mcpServersAccessKubeClient
		configMaps        *fakeConfigMapsAccessChecker
		status            int
		wantMissing       *models.McpMissingPermission
		wantMessage       string
		wantConfigMapAsks []string
	}{
		{
			name:              "all allowed with a user token: the reviews are about the token's owner",
			authMethod:        config.AuthMethodUser,
			mcpServers:        &mcpServersAccessKubeClient{allow: true},
			configMaps:        &fakeConfigMapsAccessChecker{allowed: true},
			status:            http.StatusOK,
			wantConfigMapAsks: []string{"caller team-ns create"},
		},
		{
			name:              "all allowed with internal auth: the reviews are about the named user",
			authMethod:        config.AuthMethodInternal,
			mcpServers:        &mcpServersAccessKubeClient{allow: true},
			configMaps:        &fakeConfigMapsAccessChecker{allowed: true},
			status:            http.StatusOK,
			wantConfigMapAsks: []string{"user test-user team-ns create"},
		},
		{
			name:              "a role that can create ConfigMaps but not patch or delete them",
			authMethod:        config.AuthMethodUser,
			mcpServers:        &mcpServersAccessKubeClient{allow: true},
			configMaps:        &fakeConfigMapsAccessChecker{allowed: true, denied: []string{"patch", "delete"}},
			status:            http.StatusOK,
			wantConfigMapAsks: []string{"caller team-ns create"},
		},
		{
			name:        "cannot create MCP servers: ConfigMaps are not asked about",
			authMethod:  config.AuthMethodUser,
			mcpServers:  &mcpServersAccessKubeClient{allow: false},
			configMaps:  &fakeConfigMapsAccessChecker{allowed: true},
			status:      http.StatusForbidden,
			wantMissing: &models.McpMissingPermission{Verb: "create", Resource: "mcpservers"},
			wantMessage: "You don't have permission to create MCP servers in this project.",
		},
		{
			name:              "cannot create ConfigMaps",
			authMethod:        config.AuthMethodUser,
			mcpServers:        &mcpServersAccessKubeClient{allow: true},
			configMaps:        &fakeConfigMapsAccessChecker{allowed: false},
			status:            http.StatusForbidden,
			wantMissing:       &models.McpMissingPermission{Verb: "create", Resource: "configmaps"},
			wantMessage:       "You don't have permission to create ConfigMaps in this project. Deploying this MCP server creates a ConfigMap for its MCP gateway.",
			wantConfigMapAsks: []string{"caller team-ns create"},
		},
		{
			// A create without a gateway answers 403 for such a token, so this does too.
			name:        "the token is no longer accepted at the MCP server check",
			authMethod:  config.AuthMethodUser,
			mcpServers:  &mcpServersAccessKubeClient{checkErr: apierrors.NewUnauthorized("token expired")},
			configMaps:  &fakeConfigMapsAccessChecker{allowed: true},
			status:      http.StatusForbidden,
			wantMessage: "Access forbidden",
		},
		{
			name:              "the token is no longer accepted at the ConfigMap check",
			authMethod:        config.AuthMethodUser,
			mcpServers:        &mcpServersAccessKubeClient{allow: true},
			configMaps:        &fakeConfigMapsAccessChecker{checkErr: apierrors.NewUnauthorized("token expired")},
			status:            http.StatusForbidden,
			wantMessage:       "Access forbidden",
			wantConfigMapAsks: []string{"caller team-ns create"},
		},
		{
			name:              "the ConfigMap check fails: not a denial",
			authMethod:        config.AuthMethodInternal,
			mcpServers:        &mcpServersAccessKubeClient{allow: true},
			configMaps:        &fakeConfigMapsAccessChecker{checkErr: errors.New("SAR failed")},
			status:            http.StatusInternalServerError,
			wantConfigMapAsks: []string{"user test-user team-ns create"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
			handler := newMcpDeployGateTestAppWithAccess(t, tt.authMethod, reader, tt.mcpServers, tt.configMaps)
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
			if tt.status == http.StatusForbidden {
				forbidden := decodeMcpForbidden(t, rr.Body.Bytes())
				assert.Equal(t, "403", forbidden.Code)
				assert.Equal(t, tt.wantMessage, forbidden.Message)
				assert.Equal(t, tt.wantMissing, forbidden.MissingPermission)
			}
		})
	}
}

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

// A create with a gateway checks that the caller may create ConfigMaps before it makes
// anything, with either auth method. With a user token the API server would refuse too, but
// only after the MCPServer exists. No other permission on ConfigMaps is needed.
func TestMcpDeploymentCreateChecksConfigMapAccessBeforeCreating(t *testing.T) {
	user := []string{"user test-user team-ns create"}
	caller := []string{"caller team-ns create"}
	tests := []struct {
		name        string
		authMethod  string
		checker     *fakeConfigMapsAccessChecker
		status      int
		wantCreate  bool
		wantAsks    []string
		wantMissing string
	}{
		{name: "internal auth, allowed", authMethod: config.AuthMethodInternal, checker: &fakeConfigMapsAccessChecker{allowed: true}, status: http.StatusCreated, wantCreate: true, wantAsks: user},
		{name: "internal auth, denied", authMethod: config.AuthMethodInternal, checker: &fakeConfigMapsAccessChecker{allowed: false}, status: http.StatusForbidden, wantAsks: user, wantMissing: "create"},
		{name: "internal auth, check fails", authMethod: config.AuthMethodInternal, checker: &fakeConfigMapsAccessChecker{checkErr: errors.New("SAR failed")}, status: http.StatusInternalServerError, wantAsks: user},
		{name: "user token, allowed", authMethod: config.AuthMethodUser, checker: &fakeConfigMapsAccessChecker{allowed: true}, status: http.StatusCreated, wantCreate: true, wantAsks: caller},
		{name: "user token, denied", authMethod: config.AuthMethodUser, checker: &fakeConfigMapsAccessChecker{allowed: false}, status: http.StatusForbidden, wantAsks: caller, wantMissing: "create"},
		{name: "user token, a role that can create ConfigMaps but not patch or delete them", authMethod: config.AuthMethodUser, checker: &fakeConfigMapsAccessChecker{allowed: true, denied: []string{"patch", "delete"}}, status: http.StatusCreated, wantCreate: true, wantAsks: caller},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr, creates := postGatewayCreate(t, tt.authMethod, tt.checker, nil)

			assert.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Equal(t, tt.wantCreate, creates == 1)
			assert.Equal(t, tt.wantAsks, tt.checker.recordedChecks())
			if tt.status == http.StatusForbidden {
				forbidden := decodeMcpForbidden(t, rr.Body.Bytes())
				assert.Equal(t, &models.McpMissingPermission{Verb: tt.wantMissing, Resource: "configmaps"}, forbidden.MissingPermission)
			}
		})
	}
}

// The API server answers 403 for a missing permission, and also for an exceeded quota or a
// refusing admission webhook. The create names a missing permission only when an access check
// says the caller lacks it; otherwise the API server's own message is what the caller gets.
func TestMcpDeploymentCreateRefusedWith403(t *testing.T) {
	const otherImage = "quay.io/example/other:1.0"
	rbac := func(group, resource string) error {
		return apierrors.NewForbidden(schema.GroupResource{Group: group, Resource: resource}, "", errors.New("denied"))
	}
	quota := apierrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, "ocp-mcp-server-gateway-1a2b",
		errors.New("exceeded quota: team-quota, requested: count/configmaps=1, used: count/configmaps=20, limited: count/configmaps=20"))
	webhook := &apierrors.StatusError{ErrStatus: metav1.Status{
		Status:  metav1.StatusFailure,
		Code:    http.StatusForbidden,
		Reason:  metav1.StatusReasonForbidden,
		Message: `admission webhook "images.example.com" denied the request: images from quay.io are not allowed`,
	}}
	serviceAccount := apierrors.NewForbidden(schema.GroupResource{Group: "mcp.x-k8s.io", Resource: "mcpservers"}, "",
		errors.New(`User "system:serviceaccount:opendatahub:model-registry-ui" cannot create resource "mcpservers" in API group "mcp.x-k8s.io" in the namespace "team-ns"`))

	tests := []struct {
		name string
		// authMethod is the user token's when empty.
		authMethod string
		body       string
		createErr  error
		mcpServers *mcpServersAccessKubeClient
		configMaps *fakeConfigMapsAccessChecker
		wantBody   string
	}{
		{
			// The check before the create passed, so the caller lost the permission since.
			name:       "the ConfigMap is refused: the caller may not create ConfigMaps",
			body:       `{"data":{"image":"` + openShiftMcpServerTestImage + `",` + mockGatewayRef + `}}`,
			createErr:  rbac("", "configmaps"),
			mcpServers: &mcpServersAccessKubeClient{allow: true},
			configMaps: &fakeConfigMapsAccessChecker{allowed: false, allowFirst: 1},
			wantBody: `{"error":{"code":"403",
				"message":"You don't have permission to create ConfigMaps in this project. Deploying this MCP server creates a ConfigMap for its MCP gateway.",
				"missingPermission":{"verb":"create","resource":"configmaps"}}}`,
		},
		{
			name:       "the caller may not create MCP servers",
			body:       `{"data":{"image":"` + otherImage + `"}}`,
			createErr:  rbac("mcp.x-k8s.io", "mcpservers"),
			mcpServers: &mcpServersAccessKubeClient{allow: false},
			configMaps: &fakeConfigMapsAccessChecker{allowed: true},
			wantBody: `{"error":{"code":"403",
				"message":"You don't have permission to create MCP servers in this project.",
				"missingPermission":{"verb":"create","resource":"mcpservers"}}}`,
		},
		{
			name:       "a quota is exceeded: the error names a resource, but no permission is missing",
			body:       `{"data":{"image":"` + openShiftMcpServerTestImage + `",` + mockGatewayRef + `}}`,
			createErr:  quota,
			mcpServers: &mcpServersAccessKubeClient{allow: true},
			configMaps: &fakeConfigMapsAccessChecker{allowed: true},
			wantBody: `{"error":{"code":"403",
				"message":"configmaps \"ocp-mcp-server-gateway-1a2b\" is forbidden: exceeded quota: team-quota, requested: count/configmaps=1, used: count/configmaps=20, limited: count/configmaps=20"}}`,
		},
		{
			name:       "an admission webhook refuses: the error names no resource",
			body:       `{"data":{"image":"` + otherImage + `"}}`,
			createErr:  webhook,
			mcpServers: &mcpServersAccessKubeClient{allow: true},
			configMaps: &fakeConfigMapsAccessChecker{allowed: true},
			wantBody: `{"error":{"code":"403",
				"message":"admission webhook \"images.example.com\" denied the request: images from quay.io are not allowed"}}`,
		},
		{
			name:       "the access check fails: nothing is claimed about permissions, and the API server's message is passed on",
			body:       `{"data":{"image":"` + otherImage + `"}}`,
			createErr:  webhook,
			mcpServers: &mcpServersAccessKubeClient{checkErr: errors.New("SSAR failed")},
			configMaps: &fakeConfigMapsAccessChecker{allowed: true},
			wantBody: `{"error":{"code":"403",
				"message":"admission webhook \"images.example.com\" denied the request: images from quay.io are not allowed"}}`,
		},
		{
			name:       "internal auth, the BFF service account is refused and the access check fails: the API server's message is not passed on",
			authMethod: config.AuthMethodInternal,
			body:       `{"data":{"image":"` + otherImage + `"}}`,
			createErr:  serviceAccount,
			mcpServers: &mcpServersAccessKubeClient{checkErr: errors.New("SAR failed"), allowFirst: 1},
			configMaps: &fakeConfigMapsAccessChecker{allowed: true},
			wantBody:   `{"error":{"code":"403","message":"Access forbidden"}}`,
		},
		{
			name:       "internal auth, an admission webhook refuses: the API server's message is passed on",
			authMethod: config.AuthMethodInternal,
			body:       `{"data":{"image":"` + otherImage + `"}}`,
			createErr:  webhook,
			mcpServers: &mcpServersAccessKubeClient{allow: true},
			configMaps: &fakeConfigMapsAccessChecker{allowed: true},
			wantBody: `{"error":{"code":"403",
				"message":"admission webhook \"images.example.com\" denied the request: images from quay.io are not allowed"}}`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				createFn: func(context.Context, k8s.KubernetesClientInterface, string, models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
					return models.McpDeployment{}, fmt.Errorf("failed to create: %w", tt.createErr)
				},
			})
			reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
			authMethod := cmp.Or(tt.authMethod, config.AuthMethodUser)
			handler := newMcpDeployGateTestAppWithAccess(t, authMethod, reader, tt.mcpServers, tt.configMaps)

			req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=team-ns", strings.NewReader(tt.body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("kubeflow-userid", "test-user")
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, req)

			require.Equal(t, http.StatusForbidden, rr.Code, rr.Body.String())
			assert.JSONEq(t, tt.wantBody, rr.Body.String())
		})
	}
}

// postGatewayCreate sends a create for the gated image and returns the answer and how many creates reached the repository, which answers createErr.
func postGatewayCreate(t *testing.T, authMethod string, checker *fakeConfigMapsAccessChecker, createErr error) (*httptest.ResponseRecorder, int32) {
	t.Helper()
	var creates atomic.Int32
	withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
		createFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string, req models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
			creates.Add(1)
			return models.McpDeployment{Name: "mcp-test", Namespace: namespace, Image: req.Image}, createErr
		},
	})
	reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
	handler := newMcpDeployGateTestAppWithAccess(t, authMethod, reader, &mcpServersAccessKubeClient{allow: true}, checker)

	req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=team-ns",
		strings.NewReader(`{"data":{"image":"`+openShiftMcpServerTestImage+`",`+mockGatewayRef+`}}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("kubeflow-userid", "test-user")
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	return rr, creates.Load()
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
			rr, _ := postGatewayCreate(t, config.AuthMethodUser, &fakeConfigMapsAccessChecker{allowed: true}, fmt.Errorf("failed to create MCPServer: %w", tt.err))

			require.Equal(t, http.StatusBadRequest, rr.Code, rr.Body.String())
			var envelope api.ErrorEnvelope
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
			assert.Equal(t, tt.wantMessage, envelope.Error.Message)
		})
	}
}

// The name of the gateway ConfigMap is generated, so one that is taken is a 409 that tells
// the user to deploy again, not a 500.
func TestMcpDeploymentCreateGatewayConfigMapNameTaken(t *testing.T) {
	rr, _ := postGatewayCreate(t, config.AuthMethodUser, &fakeConfigMapsAccessChecker{allowed: true}, fmt.Errorf("%w: %q in namespace %q", redhatrepos.ErrMcpDeployConfigMapExists, "ocp-mcp-server-gateway-1a2b", "team-ns"))

	require.Equal(t, http.StatusConflict, rr.Code, rr.Body.String())
	assert.JSONEq(t, `{"error":{"code":"409",
		"message":"A ConfigMap with the name generated for the gateway configuration of this MCP server already exists in this project. Deploy the MCP server again to use another name."}}`, rr.Body.String())
}

// When the gateway ConfigMap fails and the MCPServer cannot be deleted again, the create still
// fails with the status of the ConfigMap failure, and one more sentence says what is left and
// what to do.
func TestMcpDeploymentCreateServerKept(t *testing.T) {
	const kept = "The MCP server was created without its gateway configuration, so delete it from the MCP deployments page before you deploy again."
	quota := fmt.Errorf("failed to create gateway ConfigMap: %w", apierrors.NewForbidden(
		schema.GroupResource{Resource: "configmaps"}, "ocp-mcp-server-gateway-1a2b", errors.New("exceeded quota: team-quota")))
	serviceAccount := fmt.Errorf("failed to create gateway ConfigMap: %w", apierrors.NewForbidden(
		schema.GroupResource{Resource: "configmaps"}, "", errors.New(`User "system:serviceaccount:opendatahub:model-registry-ui" cannot create resource "configmaps" in API group "" in the namespace "team-ns"`)))

	tests := []struct {
		name string
		// authMethod is the user token's when empty.
		authMethod  string
		cause       error
		status      int
		wantMessage string
	}{
		{
			name:        "the ConfigMap was refused with 403",
			cause:       quota,
			status:      http.StatusForbidden,
			wantMessage: `configmaps "ocp-mcp-server-gateway-1a2b" is forbidden: exceeded quota: team-quota. ` + kept,
		},
		{
			name:        "internal auth, the BFF service account was refused: the API server's message is not passed on",
			authMethod:  config.AuthMethodInternal,
			cause:       serviceAccount,
			status:      http.StatusForbidden,
			wantMessage: "The gateway configuration of the MCP server could not be created. " + kept,
		},
		{
			name:        "internal auth, the ConfigMap was refused with 403 by a quota: the API server's message is passed on",
			authMethod:  config.AuthMethodInternal,
			cause:       quota,
			status:      http.StatusForbidden,
			wantMessage: `configmaps "ocp-mcp-server-gateway-1a2b" is forbidden: exceeded quota: team-quota. ` + kept,
		},
		{
			name:        "the ConfigMap name was taken",
			cause:       fmt.Errorf("%w: %q in namespace %q", redhatrepos.ErrMcpDeployConfigMapExists, "ocp-mcp-server-gateway-1a2b", "team-ns"),
			status:      http.StatusConflict,
			wantMessage: "A ConfigMap with the name generated for the gateway configuration of this MCP server already exists in this project. Deploy the MCP server again to use another name. " + kept,
		},
		{
			name:        "the ConfigMap was refused as a bad request",
			cause:       fmt.Errorf("failed to create gateway ConfigMap: %w", apierrors.NewBadRequest("admission webhook denied the request: label is reserved")),
			status:      http.StatusBadRequest,
			wantMessage: "admission webhook denied the request: label is reserved. " + kept,
		},
		{
			name:        "the ConfigMap create got no answer: the cause stays in the log",
			cause:       errors.New("failed to create gateway ConfigMap: connection reset by 10.0.0.1"),
			status:      http.StatusInternalServerError,
			wantMessage: "The gateway configuration of the MCP server could not be created. " + kept,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr, _ := postGatewayCreate(t, cmp.Or(tt.authMethod, config.AuthMethodUser), &fakeConfigMapsAccessChecker{allowed: true}, &redhatrepos.McpServerKeptError{Cause: tt.cause})

			require.Equal(t, tt.status, rr.Code, rr.Body.String())
			var envelope api.ErrorEnvelope
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
			assert.Equal(t, fmt.Sprint(tt.status), envelope.Error.Code)
			assert.Equal(t, tt.wantMessage, envelope.Error.Message)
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
		wantMessage    string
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
