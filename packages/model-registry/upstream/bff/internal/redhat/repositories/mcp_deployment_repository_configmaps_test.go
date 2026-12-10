package repositories

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/kubeflow/hub/ui/bff/internal/models"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	k8stesting "k8s.io/client-go/testing"
)

const testServerConfigMapName = "openshift-mcp-server-config"

var testServerConfigMap = models.McpDeploymentConfigMap{
	Name: testServerConfigMapName,
	Data: map[string]string{"config.toml": "port = \"8080\"\nread_only = true\n"},
}

var testSecondConfigMap = models.McpDeploymentConfigMap{Name: "second-config", Data: map[string]string{"a": "b"}}

func ocpCreateRequest(configMaps ...models.McpDeploymentConfigMap) models.McpDeploymentCreateRequest {
	return models.McpDeploymentCreateRequest{
		Name:       "ocp-mcp-server",
		Image:      "registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.1",
		YAML:       "config:\n  port: 8080\n  path: /mcp\n",
		ConfigMaps: configMaps,
	}
}

func failConfigMapCreate(dyn *dynamicfake.FakeDynamicClient, name string, err error) {
	dyn.PrependReactor("create", "configmaps", func(action k8stesting.Action) (bool, runtime.Object, error) {
		create, ok := action.(k8stesting.CreateActionImpl)
		if !ok || create.GetObject().(*unstructured.Unstructured).GetName() != name {
			return false, nil, nil
		}
		return true, nil, err
	})
}

func configMapNames(t *testing.T, dyn *dynamicfake.FakeDynamicClient) []string {
	t.Helper()
	list, err := dyn.Resource(configMapGVR).Namespace("team-ns").List(context.Background(), metav1.ListOptions{})
	require.NoError(t, err)
	var names []string
	for _, item := range list.Items {
		names = append(names, item.GetName())
	}
	return names
}

func TestMcpDeploymentCreateCreatesConfigMapsAfterTheServer(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)

	created, err := repo.Create(context.Background(), nil, "team-ns", ocpCreateRequest(testSecondConfigMap, testServerConfigMap))
	require.NoError(t, err)
	assert.Equal(t, "ocp-mcp-server", created.Name)

	assert.Equal(t, []string{"create mcpservers", "create configmaps", "create configmaps"}, clientActions(dyn))
	for i, want := range []models.McpDeploymentConfigMap{testSecondConfigMap, testServerConfigMap} {
		sent := dyn.Actions()[i+1].(k8stesting.CreateActionImpl).GetObject().(*unstructured.Unstructured)
		assert.Equal(t, want.Name, sent.GetName(), "the ConfigMaps are created in the order of the request")
		_, hasOwner, err := unstructured.NestedFieldNoCopy(sent.Object, "metadata", "ownerReferences")
		require.NoError(t, err)
		assert.False(t, hasOwner, "the create of ConfigMap %q carries no ownerReferences", want.Name)
		assert.Equal(t, map[string]string{"opendatahub.io/dashboard": "true"}, sent.GetLabels())
		data, _, err := unstructured.NestedStringMap(sent.Object, "data")
		require.NoError(t, err)
		assert.Equal(t, want.Data, data)
	}
}

func TestMcpDeploymentCreateWithoutConfigMapsCreatesOnlyTheServer(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)

	_, err := repo.Create(context.Background(), nil, "team-ns", ocpCreateRequest())
	require.NoError(t, err)
	assert.Equal(t, []string{"create mcpservers"}, clientActions(dyn))
}

func TestMcpDeploymentCreateLeavesExistingConfigMapAlone(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	existing, err := newMcpDeployConfigMap("team-ns", testServerConfigMapName, map[string]string{"config.toml": "read_only = false\n"})
	require.NoError(t, err)
	_, err = dyn.Resource(configMapGVR).Namespace("team-ns").Create(context.Background(), existing, metav1.CreateOptions{})
	require.NoError(t, err)
	dyn.ClearActions()

	_, err = repo.Create(context.Background(), nil, "team-ns", ocpCreateRequest(testServerConfigMap, testSecondConfigMap))
	require.NoError(t, err)

	assert.Equal(t, []string{"create mcpservers", "create configmaps", "create configmaps"}, clientActions(dyn),
		"nothing is sent about the ConfigMap that exists, and the ConfigMap after it is still created")
	configMap, err := dyn.Resource(configMapGVR).Namespace("team-ns").Get(context.Background(), testServerConfigMapName, metav1.GetOptions{})
	require.NoError(t, err)
	data, _, err := unstructured.NestedStringMap(configMap.Object, "data")
	require.NoError(t, err)
	assert.Equal(t, map[string]string{"config.toml": "read_only = false\n"}, data)
	_, err = dyn.Resource(mcpServerGVR).Namespace("team-ns").Get(context.Background(), "ocp-mcp-server", metav1.GetOptions{})
	require.NoError(t, err)
}

func TestMcpDeploymentCreateWithATakenNameCreatesNoConfigMap(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	failCall(dyn, "create", mcpServerGVR, apierrors.NewAlreadyExists(mcpServerGVR.GroupResource(), "ocp-mcp-server"))

	_, err := repo.Create(context.Background(), nil, "team-ns", ocpCreateRequest(testServerConfigMap))

	require.ErrorIs(t, err, ErrMcpDeploymentConflict)
	assert.Equal(t, []string{"create mcpservers"}, clientActions(dyn))
}

func TestMcpDeploymentDeleteLeavesTheConfigMapASecondDeploymentUses(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	ctx := context.Background()
	second := ocpCreateRequest(testServerConfigMap)
	second.Name = "ocp-mcp-server-2"

	_, err := repo.Create(ctx, nil, "team-ns", ocpCreateRequest(testServerConfigMap))
	require.NoError(t, err)
	_, err = repo.Create(ctx, nil, "team-ns", second)
	require.NoError(t, err)
	assert.Equal(t, []string{"create mcpservers", "create configmaps", "create mcpservers", "create configmaps"}, clientActions(dyn))
	assert.Equal(t, []string{testServerConfigMapName}, configMapNames(t, dyn), "the second deployment uses the ConfigMap of the first")
	dyn.ClearActions()

	require.NoError(t, repo.Delete(ctx, nil, "team-ns", "ocp-mcp-server"))

	assert.Equal(t, []string{"delete mcpservers"}, clientActions(dyn), "no delete of the ConfigMap is sent")
	configMap, err := dyn.Resource(configMapGVR).Namespace("team-ns").Get(ctx, testServerConfigMapName, metav1.GetOptions{})
	require.NoError(t, err)
	// The fake cluster has no garbage collector: without an owner a real one has nothing to collect either.
	assert.Empty(t, configMap.GetOwnerReferences())
	data, _, err := unstructured.NestedStringMap(configMap.Object, "data")
	require.NoError(t, err)
	assert.Equal(t, testServerConfigMap.Data, data)
	_, err = dyn.Resource(mcpServerGVR).Namespace("team-ns").Get(ctx, "ocp-mcp-server-2", metav1.GetOptions{})
	require.NoError(t, err)
}

func TestMcpDeploymentCreateStopsAtTheFirstConfigMapThatFails(t *testing.T) {
	third := models.McpDeploymentConfigMap{Name: "third-config", Data: map[string]string{"c": "d"}}
	quota := errors.New("quota exceeded")
	repo, dyn := newFakeMcpDeploymentRepo(t)
	failConfigMapCreate(dyn, "second-config", quota)

	_, err := repo.Create(context.Background(), nil, "team-ns", ocpCreateRequest(testServerConfigMap, testSecondConfigMap, third))

	require.ErrorIs(t, err, quota)
	var failed *McpDeployConfigMapError
	require.ErrorAs(t, err, &failed)
	assert.Equal(t, McpPrerequisiteConfigMapKind, failed.Kind)
	assert.Equal(t, "second-config", failed.Name)
	var kept *McpServerKeptError
	assert.False(t, errors.As(err, &kept))
	assert.Equal(t, []string{"create mcpservers", "create configmaps", "create configmaps", "delete mcpservers"}, clientActions(dyn))

	// A ConfigMap created before the one that failed has no owner, so it stays without the server.
	assert.Equal(t, []string{testServerConfigMapName}, configMapNames(t, dyn))
	configMap, getErr := dyn.Resource(configMapGVR).Namespace("team-ns").Get(context.Background(), testServerConfigMapName, metav1.GetOptions{})
	require.NoError(t, getErr)
	assert.Empty(t, configMap.GetOwnerReferences())
	_, serverErr := dyn.Resource(mcpServerGVR).Namespace("team-ns").Get(context.Background(), "ocp-mcp-server", metav1.GetOptions{})
	assert.True(t, apierrors.IsNotFound(serverErr), "MCPServer afterwards: %v", serverErr)
}

func TestValidateCreateConfigMaps(t *testing.T) {
	tooMany := make([]models.McpDeploymentConfigMap, maxMcpDeploymentConfigMaps+1)
	for i := range tooMany {
		tooMany[i] = models.McpDeploymentConfigMap{Name: fmt.Sprintf("config-%d", i), Data: map[string]string{"k": "v"}}
	}

	tests := []struct {
		name       string
		configMaps []models.McpDeploymentConfigMap
		wantErr    string
	}{
		{name: "none", configMaps: nil},
		{name: "valid", configMaps: []models.McpDeploymentConfigMap{testServerConfigMap}},
		{
			name:       "name with dots, as Kubernetes allows",
			configMaps: []models.McpDeploymentConfigMap{{Name: "mcp.server-config", Data: map[string]string{"config.toml": "v"}}},
		},
		{
			name:       "invalid name",
			configMaps: []models.McpDeploymentConfigMap{{Name: "Bad_Name", Data: map[string]string{"k": "v"}}},
			wantErr:    `invalid configMaps name "Bad_Name"`,
		},
		{name: "the same name twice", configMaps: []models.McpDeploymentConfigMap{testServerConfigMap, testServerConfigMap}},
		{
			name:       "no data",
			configMaps: []models.McpDeploymentConfigMap{{Name: "empty"}},
			wantErr:    `configMaps "empty" needs data`,
		},
		{
			name:       "invalid key",
			configMaps: []models.McpDeploymentConfigMap{{Name: "bad-key", Data: map[string]string{"../etc/passwd": "x"}}},
			wantErr:    `configMaps "bad-key" has an invalid key "../etc/passwd"`,
		},
		{name: "too many", configMaps: tooMany, wantErr: "at most 10 configMaps are allowed"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := validateCreateConfigMaps(tt.configMaps)
			if tt.wantErr == "" {
				require.NoError(t, err)
				return
			}
			require.Error(t, err)
			assert.ErrorIs(t, err, ErrMcpDeploymentValidation)
			assert.Contains(t, err.Error(), tt.wantErr)
		})
	}
}

func TestMcpDeploymentCreateWithGatewayAndConfigMaps(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	req := ocpCreateRequest(testServerConfigMap)
	req.GatewayRef = testGatewayRef

	got, err := repo.Create(context.Background(), nil, "team-ns", req)
	require.NoError(t, err)

	assert.Equal(t, []string{"create mcpservers", "create configmaps", "create configmaps"}, clientActions(dyn))
	assert.Equal(t, &models.McpDeploymentGateway{Provider: "kuadrant", ConfigRef: "ocp-mcp-server-gateway-1a2b"}, got.Gateway)
	gateway := dyn.Actions()[1].(k8stesting.CreateActionImpl).GetObject().(*unstructured.Unstructured)
	assert.Equal(t, "ocp-mcp-server-gateway-1a2b", gateway.GetName())
	assert.Equal(t, testMcpServerOwner, gateway.GetOwnerReferences())
	settings := dyn.Actions()[2].(k8stesting.CreateActionImpl).GetObject().(*unstructured.Unstructured)
	assert.Equal(t, testServerConfigMapName, settings.GetName())
	assert.Empty(t, settings.GetOwnerReferences(), "a ConfigMap the server requires is not owned by it")
}

func TestMcpDeploymentCreateWithGatewayStopsAtAConfigMapThatFails(t *testing.T) {
	quota := errors.New("quota exceeded")
	repo, dyn := newFakeMcpDeploymentRepo(t)
	failConfigMapCreate(dyn, testServerConfigMapName, quota)
	req := ocpCreateRequest(testServerConfigMap)
	req.GatewayRef = testGatewayRef

	_, err := repo.Create(context.Background(), nil, "team-ns", req)

	require.ErrorIs(t, err, quota)
	var failed *McpDeployConfigMapError
	require.ErrorAs(t, err, &failed)
	assert.Equal(t, McpPrerequisiteConfigMapKind, failed.Kind)
	assert.Equal(t, testServerConfigMapName, failed.Name)
	assert.Equal(t, []string{"create mcpservers", "create configmaps", "create configmaps", "delete mcpservers"}, clientActions(dyn))
}
