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
	"k8s.io/apimachinery/pkg/runtime/schema"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	k8stesting "k8s.io/client-go/testing"
)

const testServerConfigMapName = "openshift-mcp-server-config"

var testServerConfigMap = models.McpDeploymentConfigMap{
	Name: testServerConfigMapName,
	Data: map[string]string{"config.toml": "port = \"8080\"\nread_only = true\n"},
}

func ocpCreateRequest(configMaps ...models.McpDeploymentConfigMap) models.McpDeploymentCreateRequest {
	return models.McpDeploymentCreateRequest{
		Name:       "ocp-mcp-server",
		Image:      "registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.1",
		YAML:       "config:\n  port: 8080\n  path: /mcp\n",
		GatewayRef: testGatewayRef,
		ConfigMaps: configMaps,
	}
}

// failConfigMapCreate makes the real (not dry-run) create of the named ConfigMap fail.
func failConfigMapCreate(dyn *dynamicfake.FakeDynamicClient, name string, err error) {
	dyn.PrependReactor("create", "configmaps", func(action k8stesting.Action) (bool, runtime.Object, error) {
		create, ok := action.(k8stesting.CreateActionImpl)
		if !ok || len(create.CreateOptions.DryRun) > 0 {
			return false, nil, nil
		}
		if create.GetObject().(*unstructured.Unstructured).GetName() != name {
			return false, nil, nil
		}
		return true, nil, err
	})
}

func TestMcpDeploymentCreateCreatesMissingConfigMap(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)

	created, err := repo.Create(context.Background(), nil, "team-ns", ocpCreateRequest(testServerConfigMap))
	require.NoError(t, err)
	assert.Equal(t, []models.McpDeploymentConfigMapResult{{Name: testServerConfigMapName, Created: true}}, created.ConfigMaps)

	// Both ConfigMaps exist before the MCPServer that refers to them.
	assert.Equal(t, []string{
		"create configmaps (dry run)",
		"create configmaps (dry run)",
		"create mcpservers (dry run)",
		"create configmaps",
		"create configmaps",
		"create mcpservers",
		"patch configmaps",
	}, createActions(dyn))

	configMap, err := dyn.Resource(configMapGVR).Namespace("team-ns").Get(context.Background(), testServerConfigMapName, metav1.GetOptions{})
	require.NoError(t, err)
	data, _, err := unstructured.NestedStringMap(configMap.Object, "data")
	require.NoError(t, err)
	assert.Equal(t, testServerConfigMap.Data, data)
	assert.Equal(t, map[string]string{"opendatahub.io/dashboard": "true"}, configMap.GetLabels())
	assert.Empty(t, configMap.GetOwnerReferences(), "other MCP servers can mount it, so no single server owns it")
}

func TestMcpDeploymentCreateLeavesExistingConfigMapAlone(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	existing := buildMcpConfigMap("team-ns", models.McpDeploymentConfigMap{
		Name: testServerConfigMapName,
		Data: map[string]string{"config.toml": "read_only = false\n"},
	})
	_, err := dyn.Resource(configMapGVR).Namespace("team-ns").Create(context.Background(), existing, metav1.CreateOptions{})
	require.NoError(t, err)
	dyn.ClearActions()

	created, err := repo.Create(context.Background(), nil, "team-ns", ocpCreateRequest(testServerConfigMap))
	require.NoError(t, err)
	assert.Equal(t, []models.McpDeploymentConfigMapResult{{Name: testServerConfigMapName, Created: false}}, created.ConfigMaps)

	assert.Equal(t, []string{
		"create configmaps (dry run)",
		"create mcpservers (dry run)",
		"create configmaps",
		"create mcpservers",
		"patch configmaps",
	}, createActions(dyn))
	configMap, err := dyn.Resource(configMapGVR).Namespace("team-ns").Get(context.Background(), testServerConfigMapName, metav1.GetOptions{})
	require.NoError(t, err)
	data, _, err := unstructured.NestedStringMap(configMap.Object, "data")
	require.NoError(t, err)
	assert.Equal(t, map[string]string{"config.toml": "read_only = false\n"}, data)
}

func TestMcpDeploymentCreateConfigMapCreatedConcurrently(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	failConfigMapCreate(dyn, testServerConfigMapName,
		apierrors.NewAlreadyExists(schema.GroupResource{Resource: "configmaps"}, testServerConfigMapName))

	created, err := repo.Create(context.Background(), nil, "team-ns", ocpCreateRequest(testServerConfigMap))
	require.NoError(t, err)
	assert.Equal(t, []models.McpDeploymentConfigMapResult{{Name: testServerConfigMapName, Created: false}}, created.ConfigMaps)

	_, err = dyn.Resource(mcpServerGVR).Namespace("team-ns").Get(context.Background(), "ocp-mcp-server", metav1.GetOptions{})
	require.NoError(t, err, "the MCPServer is kept when someone else created the ConfigMap first")
}

// Another deploy can create the ConfigMap between this one's check and its dry run.
func TestMcpDeploymentCreateConfigMapCreatedBeforeTheDryRun(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	dyn.PrependReactor("create", "configmaps", func(action k8stesting.Action) (bool, runtime.Object, error) {
		create, ok := action.(k8stesting.CreateActionImpl)
		if !ok || len(create.CreateOptions.DryRun) == 0 {
			return false, nil, nil
		}
		if create.GetObject().(*unstructured.Unstructured).GetName() != testServerConfigMapName {
			return false, nil, nil
		}
		return true, nil, apierrors.NewAlreadyExists(schema.GroupResource{Resource: "configmaps"}, testServerConfigMapName)
	})

	created, err := repo.Create(context.Background(), nil, "team-ns", ocpCreateRequest(testServerConfigMap))
	require.NoError(t, err)
	assert.Equal(t, []models.McpDeploymentConfigMapResult{{Name: testServerConfigMapName, Created: false}}, created.ConfigMaps)

	_, err = dyn.Resource(mcpServerGVR).Namespace("team-ns").Get(context.Background(), "ocp-mcp-server", metav1.GetOptions{})
	require.NoError(t, err)
}

// A default ConfigMap is shared with other servers in the namespace, and a deploy running at
// the same time may already count on it, so a failed create leaves it in place.
func TestMcpDeploymentCreateLeavesSharedConfigMapsWhenItFails(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	second := models.McpDeploymentConfigMap{Name: "second-config", Data: map[string]string{"a": "b"}}
	failConfigMapCreate(dyn, "second-config", errors.New("etcd unavailable"))

	_, err := repo.Create(context.Background(), nil, "team-ns", ocpCreateRequest(testServerConfigMap, second))
	require.Error(t, err)
	assert.Contains(t, err.Error(), `failed to create ConfigMap "second-config": etcd unavailable`)

	assert.Equal(t, []string{
		"create configmaps (dry run)",
		"create configmaps (dry run)",
		"create configmaps (dry run)",
		"create mcpservers (dry run)",
		"create configmaps",
		"create configmaps",
	}, createActions(dyn))

	_, err = dyn.Resource(configMapGVR).Namespace("team-ns").Get(context.Background(), testServerConfigMapName, metav1.GetOptions{})
	require.NoError(t, err, "the shared ConfigMap this create made is kept")
	_, err = dyn.Resource(mcpServerGVR).Namespace("team-ns").Get(context.Background(), "ocp-mcp-server", metav1.GetOptions{})
	assert.True(t, apierrors.IsNotFound(err), "no MCPServer is created")
}

// Rolling back the MCPServer and its gateway ConfigMap does not touch the shared ConfigMap.
func TestMcpDeploymentCreateRollbackKeepsSharedConfigMap(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	dyn.PrependReactor("patch", "configmaps", func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, errors.New("conflict")
	})

	_, err := repo.Create(context.Background(), nil, "team-ns", ocpCreateRequest(testServerConfigMap))
	require.Error(t, err)

	_, err = dyn.Resource(configMapGVR).Namespace("team-ns").Get(context.Background(), testServerConfigMapName, metav1.GetOptions{})
	require.NoError(t, err, "the shared ConfigMap is kept")
	_, err = dyn.Resource(configMapGVR).Namespace("team-ns").Get(context.Background(), "ocp-mcp-server-gateway-1a2b", metav1.GetOptions{})
	assert.True(t, apierrors.IsNotFound(err), "the gateway ConfigMap is removed")
	_, err = dyn.Resource(mcpServerGVR).Namespace("team-ns").Get(context.Background(), "ocp-mcp-server", metav1.GetOptions{})
	assert.True(t, apierrors.IsNotFound(err), "the MCPServer is removed")
}

func TestMcpDeploymentCreateFailsBeforeAnythingExistsWhenConfigMapDryRunFails(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	dyn.PrependReactor("create", "configmaps", func(action k8stesting.Action) (bool, runtime.Object, error) {
		create, ok := action.(k8stesting.CreateActionImpl)
		if ok && create.GetObject().(*unstructured.Unstructured).GetName() == testServerConfigMapName {
			return true, nil, apierrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, testServerConfigMapName, errors.New("denied"))
		}
		return false, nil, nil
	})

	_, err := repo.Create(context.Background(), nil, "team-ns", ocpCreateRequest(testServerConfigMap))
	require.Error(t, err)
	assert.True(t, apierrors.IsForbidden(errors.Unwrap(err)))
	assert.NotContains(t, createActions(dyn), "create mcpservers")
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
		{
			name:       "duplicate",
			configMaps: []models.McpDeploymentConfigMap{testServerConfigMap, testServerConfigMap},
			wantErr:    `configMaps lists "openshift-mcp-server-config" more than once`,
		},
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
		{
			name:       "key that is a path component",
			configMaps: []models.McpDeploymentConfigMap{{Name: "bad-key", Data: map[string]string{"..": "x"}}},
			wantErr:    `configMaps "bad-key" has an invalid key ".."`,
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
			assert.True(t, errors.Is(err, ErrMcpDeploymentValidation))
			assert.Contains(t, err.Error(), tt.wantErr)
		})
	}
}

func TestMcpDeploymentCreateReportsNoConfigMapsWhenNoneRequested(t *testing.T) {
	repo, _ := newFakeMcpDeploymentRepo(t)

	created, err := repo.Create(context.Background(), nil, "team-ns", ocpCreateRequest())
	require.NoError(t, err)
	assert.Nil(t, created.ConfigMaps)
}
