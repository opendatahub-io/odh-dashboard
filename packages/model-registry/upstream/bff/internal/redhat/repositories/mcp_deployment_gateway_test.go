package repositories

import (
	"context"
	"errors"
	"strings"
	"testing"

	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	k8stesting "k8s.io/client-go/testing"
)

var testGatewayRef = &models.McpDeploymentGatewayRef{
	ExtensionName:      "mcp-gateway-extension",
	ExtensionNamespace: "gateway-system",
	Listener:           "mcps",
}

var testMcpServerOwner = []metav1.OwnerReference{{
	APIVersion: mcpServerAPIVersion,
	Kind:       "MCPServer",
	Name:       "ocp-mcp-server",
	UID:        testMcpServerUID,
}}

// newFakeMcpDeploymentRepo returns a repository backed by a fake dynamic client.
func newFakeMcpDeploymentRepo(t *testing.T) (*McpDeploymentRepository, *dynamicfake.FakeDynamicClient) {
	t.Helper()
	dyn := newFakeMcpDynamicClient()
	repo := NewMcpDeploymentRepository(nil)
	repo.dynamicClientFor = func(k8s.KubernetesClientInterface) (dynamic.Interface, error) { return dyn, nil }
	repo.randomSuffix = func() string { return "1a2b" }
	return repo, dyn
}

// The MCPServer is created first and the ConfigMap names it as its owner in its own create,
// so the ConfigMap never exists without an owner.
func TestMcpDeploymentCreateWithGateway(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)

	got, err := repo.Create(context.Background(), nil, "team-ns", models.McpDeploymentCreateRequest{
		Name:       "ocp-mcp-server",
		Image:      "registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.1",
		YAML:       "config:\n  port: 8080\n  path: /mcp\n",
		GatewayRef: testGatewayRef,
	})
	require.NoError(t, err)

	assert.Equal(t, []string{"create mcpservers", "create configmaps"}, clientActions(dyn))
	assert.Equal(t, &models.McpDeploymentGateway{Provider: "kuadrant", ConfigRef: "ocp-mcp-server-gateway-1a2b"}, got.Gateway)

	server, err := dyn.Resource(mcpServerGVR).Namespace("team-ns").Get(context.Background(), "ocp-mcp-server", metav1.GetOptions{})
	require.NoError(t, err)
	gateway, found, err := unstructured.NestedStringMap(server.Object, "spec", "gateway")
	require.NoError(t, err)
	require.True(t, found)
	assert.Equal(t, map[string]string{"provider": "kuadrant", "configRef": "ocp-mcp-server-gateway-1a2b"}, gateway)

	sent := dyn.Actions()[1].(k8stesting.CreateActionImpl).GetObject().(*unstructured.Unstructured)
	assert.Equal(t, "ocp-mcp-server-gateway-1a2b", sent.GetName())
	assert.Equal(t, testMcpServerOwner, sent.GetOwnerReferences(), "the create of the ConfigMap carries the owner")

	configMap, err := dyn.Resource(configMapGVR).Namespace("team-ns").Get(context.Background(), "ocp-mcp-server-gateway-1a2b", metav1.GetOptions{})
	require.NoError(t, err)
	data, _, err := unstructured.NestedStringMap(configMap.Object, "data")
	require.NoError(t, err)
	assert.Equal(t, map[string]string{
		"extension-name":      "mcp-gateway-extension",
		"extension-namespace": "gateway-system",
		"section-name":        "mcps",
	}, data)
	assert.Equal(t, map[string]string{"opendatahub.io/dashboard": "true"}, configMap.GetLabels())
	assert.Equal(t, testMcpServerOwner, configMap.GetOwnerReferences())
}

func TestMcpDeploymentCreateWithoutGatewayMakesOneCall(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)

	got, err := repo.Create(context.Background(), nil, "team-ns", models.McpDeploymentCreateRequest{
		Name:  "weather",
		Image: "quay.io/example/weather:1.0",
		// The gateway is chosen only through gatewayRef, never through the YAML.
		YAML: "gateway:\n  provider: other\n  configRef: someone-elses\nconfig:\n  port: 9000\n",
	})
	require.NoError(t, err)
	assert.Nil(t, got.Gateway)
	assert.Equal(t, []string{"create mcpservers"}, clientActions(dyn))

	server, err := dyn.Resource(mcpServerGVR).Namespace("team-ns").Get(context.Background(), "weather", metav1.GetOptions{})
	require.NoError(t, err)
	_, found, err := unstructured.NestedMap(server.Object, "spec", "gateway")
	require.NoError(t, err)
	assert.False(t, found)
}

// What happens after a ConfigMap could not be created is tested with createMcpDeployConfigMap.
func TestMcpDeploymentCreateWithGatewayFailures(t *testing.T) {
	const configMapName = "ocp-mcp-server-gateway-1a2b"
	quota := func(resource string) error {
		return apierrors.NewForbidden(schema.GroupResource{Resource: resource}, "", errors.New("exceeded quota"))
	}

	tests := []struct {
		name         string
		noGateway    bool
		setup        func(t *testing.T, dyn *dynamicfake.FakeDynamicClient)
		wantActions  []string
		wantErr      string
		wantForbid   bool
		wantConflict bool
		// wantServer says whether an MCPServer of that name is in the namespace afterwards.
		wantServer bool
	}{
		{
			name: "MCPServer refused: nothing was created and nothing is deleted",
			setup: func(_ *testing.T, dyn *dynamicfake.FakeDynamicClient) {
				failCall(dyn, "create", mcpServerGVR, quota("mcpservers"))
			},
			wantActions: []string{"create mcpservers"},
			wantErr:     "failed to create MCPServer",
			wantForbid:  true,
		},
		{
			name: "MCPServer name taken: someone else's server is left alone",
			setup: func(t *testing.T, dyn *dynamicfake.FakeDynamicClient) {
				others := &unstructured.Unstructured{Object: map[string]interface{}{
					"apiVersion": mcpServerAPIVersion,
					"kind":       mcpServerKind,
					"metadata":   map[string]interface{}{"name": "ocp-mcp-server", "namespace": "team-ns"},
				}}
				require.NoError(t, dyn.Tracker().Create(mcpServerGVR, others, "team-ns"))
			},
			wantActions:  []string{"create mcpservers"},
			wantConflict: true,
			wantServer:   true,
		},
		{
			name:      "without a gateway, MCPServer refused: one call",
			noGateway: true,
			setup: func(_ *testing.T, dyn *dynamicfake.FakeDynamicClient) {
				failCall(dyn, "create", mcpServerGVR, quota("mcpservers"))
			},
			wantActions: []string{"create mcpservers"},
			wantErr:     "failed to create MCPServer",
			wantForbid:  true,
		},
		{
			name: "ConfigMap refused: the MCPServer is deleted and the ConfigMap error is returned",
			setup: func(_ *testing.T, dyn *dynamicfake.FakeDynamicClient) {
				failCall(dyn, "create", configMapGVR, quota("configmaps"))
			},
			wantActions: []string{"create mcpservers", "create configmaps", "delete mcpservers"},
			wantErr:     `failed to create ConfigMap "ocp-mcp-server-gateway-1a2b"`,
			wantForbid:  true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo, dyn := newFakeMcpDeploymentRepo(t)
			tt.setup(t, dyn)

			req := models.McpDeploymentCreateRequest{
				Name:  "ocp-mcp-server",
				Image: "registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.1",
			}
			if !tt.noGateway {
				req.GatewayRef = testGatewayRef
			}
			_, err := repo.Create(context.Background(), nil, "team-ns", req)
			require.Error(t, err)
			assert.Equal(t, tt.wantForbid, apierrors.IsForbidden(err), "a refusal keeps the Kubernetes status: %v", err)
			assert.Equal(t, tt.wantConflict, errors.Is(err, ErrMcpDeploymentConflict), "%v", err)
			if tt.wantErr != "" {
				assert.Contains(t, err.Error(), tt.wantErr)
			}
			assert.Equal(t, tt.wantActions, clientActions(dyn))

			_, getErr := dyn.Tracker().Get(mcpServerGVR, "team-ns", "ocp-mcp-server")
			assert.Equal(t, tt.wantServer, getErr == nil, "MCPServer afterwards: %v", getErr)
			_, getErr = dyn.Resource(configMapGVR).Namespace("team-ns").Get(context.Background(), configMapName, metav1.GetOptions{})
			assert.True(t, apierrors.IsNotFound(getErr), "ConfigMap afterwards: %v", getErr)
		})
	}
}

func TestMcpDeploymentCreateRejectsIncompleteGatewayRef(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	_, err := repo.Create(context.Background(), nil, "team-ns", models.McpDeploymentCreateRequest{
		Image:      "quay.io/example/weather:1.0",
		GatewayRef: &models.McpDeploymentGatewayRef{ExtensionName: "mcp-gateway-extension", ExtensionNamespace: "gateway-system"},
	})
	require.ErrorIs(t, err, ErrMcpDeploymentValidation)
	assert.Empty(t, clientActions(dyn))
}

func TestMcpGatewayConfigMapName(t *testing.T) {
	assert.Equal(t, "ocp-mcp-server-gateway-1a2b", mcpGatewayConfigMapName("ocp-mcp-server", "1a2b"))

	long := strings.Repeat("a", 239) + "-" + strings.Repeat("b", 13)
	name := mcpGatewayConfigMapName(long, "1a2b")
	// 253 leaves room for 240 characters of the server name. The cut ends on a dash, which
	// is dropped: 239 + len("-gateway-") + len("1a2b").
	assert.Len(t, name, 252)
	assert.LessOrEqual(t, len(name), maxK8sNameLength)
	assert.True(t, strings.HasSuffix(name, "a-gateway-1a2b"), name)
}

func TestConvertUnstructuredToMcpDeploymentGateway(t *testing.T) {
	obj := unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": mcpServerAPIVersion,
		"kind":       "MCPServer",
		"metadata":   map[string]interface{}{"name": "ocp-mcp-server", "namespace": "team-ns"},
		"spec": map[string]interface{}{
			"source":  map[string]interface{}{"type": "ContainerImage", "containerImage": map[string]interface{}{"ref": "img"}},
			"config":  map[string]interface{}{"port": int64(8080)},
			"gateway": map[string]interface{}{"provider": "kuadrant", "configRef": "ocp-mcp-server-gateway-1a2b"},
		},
	}}
	got, err := convertUnstructuredToMcpDeployment(obj)
	require.NoError(t, err)
	assert.Equal(t, &models.McpDeploymentGateway{Provider: "kuadrant", ConfigRef: "ocp-mcp-server-gateway-1a2b"}, got.Gateway)
	assert.NotContains(t, got.YAML, "gateway", "the gateway is not part of the editable YAML")
}
