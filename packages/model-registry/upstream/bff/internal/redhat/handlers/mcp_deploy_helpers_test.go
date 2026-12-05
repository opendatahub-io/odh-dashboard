package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/require"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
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

// newMcpDeployGateTestAppWithAccess serves the real routes with the given auth method and
// fake answers for both access checks a deploy with a gateway needs.
func newMcpDeployGateTestAppWithAccess(
	t *testing.T,
	authMethod string,
	reader redhatrepos.MCPLifecycleOperatorReader,
	client *mcpServersAccessKubeClient,
	checker *fakeConfigMapsAccessChecker,
) http.Handler {
	t.Helper()
	originalReader := newMcpLifecycleOperatorReader
	newMcpLifecycleOperatorReader = func(*api.App) redhatrepos.MCPLifecycleOperatorReader { return reader }
	originalChecker := newConfigMapsAccessChecker
	newConfigMapsAccessChecker = func(*api.App) configMapsAccessChecker { return checker }
	t.Cleanup(func() {
		newMcpLifecycleOperatorReader = originalReader
		newConfigMapsAccessChecker = originalChecker
	})

	app := api.NewTestApp(
		config.EnvConfig{AuthMethod: authMethod, DeploymentMode: config.DeploymentModeFederated},
		noopLogger(),
		&mcpServersAccessKubeFactory{client: client},
		nil,
	)
	return app.Routes()
}

// fakeConfigMapsAccessChecker answers ConfigMap access checks and records who each one asked
// about: a named user, or the caller whose token the client carries.
type fakeConfigMapsAccessChecker struct {
	allowed  bool
	checkErr error

	mu     sync.Mutex
	checks []string
}

func (c *fakeConfigMapsAccessChecker) UserCanCreateConfigMaps(_ context.Context, _ k8s.KubernetesClientInterface, identity *k8s.RequestIdentity, namespace string) (bool, error) {
	return c.record("user " + identity.UserID + " " + namespace)
}

func (c *fakeConfigMapsAccessChecker) CallerCanCreateConfigMaps(_ context.Context, _ k8s.KubernetesClientInterface, namespace string) (bool, error) {
	return c.record("caller " + namespace)
}

func (c *fakeConfigMapsAccessChecker) record(check string) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.checks = append(c.checks, check)
	return c.allowed, c.checkErr
}

func (c *fakeConfigMapsAccessChecker) recordedChecks() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]string(nil), c.checks...)
}

func decodeMcpForbidden(t *testing.T, body []byte) mcpForbiddenError {
	t.Helper()
	var envelope mcpForbiddenEnvelope
	require.NoError(t, json.Unmarshal(body, &envelope))
	return envelope.Error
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
