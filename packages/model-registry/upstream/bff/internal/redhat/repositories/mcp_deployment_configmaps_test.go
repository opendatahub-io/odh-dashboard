package repositories

import (
	"context"
	"errors"
	"fmt"
	"sync/atomic"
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

	assert.Equal(t, []string{
		"create configmaps (dry run)",
		"create mcpservers (dry run)",
		"create configmaps",
		"create mcpservers",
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
		"create mcpservers (dry run)",
		"create mcpservers",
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
// the same time may already count on it, so a failed create leaves it in place and says so.
func TestMcpDeploymentCreateWithConfigMapsFailures(t *testing.T) {
	second := models.McpDeploymentConfigMap{Name: "second-config", Data: map[string]string{"a": "b"}}
	first := McpLeftoverObject{Kind: "ConfigMap", Name: testServerConfigMapName, Namespace: "team-ns"}
	// createsThenFails stores the named ConfigMap and still answers with an error, as a
	// create that times out after going through does.
	createsThenFails := func(dyn *dynamicfake.FakeDynamicClient, name string) {
		dyn.PrependReactor("create", "configmaps", func(action k8stesting.Action) (bool, runtime.Object, error) {
			create := action.(k8stesting.CreateActionImpl)
			if len(create.CreateOptions.DryRun) > 0 || create.GetObject().(*unstructured.Unstructured).GetName() != name {
				return false, nil, nil
			}
			if err := dyn.Tracker().Create(configMapGVR, create.GetObject(), "team-ns"); err != nil {
				return true, nil, err
			}
			return true, nil, context.DeadlineExceeded
		})
	}

	tests := []struct {
		name           string
		configMaps     []models.McpDeploymentConfigMap
		setup          func(dyn *dynamicfake.FakeDynamicClient)
		wantActions    []string
		wantErr        string
		wantErrIs      error
		wantConfigMaps []string
		wantLeftovers  []McpLeftoverObject
	}{
		{
			name:       "the only ConfigMap is refused: nothing is left",
			configMaps: []models.McpDeploymentConfigMap{testServerConfigMap},
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				failConfigMapCreate(dyn, testServerConfigMapName, errors.New("quota exceeded"))
			},
			wantActions: []string{"create configmaps (dry run)", "create mcpservers (dry run)", "create configmaps"},
			wantErr:     `failed to create ConfigMap "openshift-mcp-server-config": quota exceeded`,
		},
		{
			name:       "the second ConfigMap is refused: the first is kept and named",
			configMaps: []models.McpDeploymentConfigMap{testServerConfigMap, second},
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				failConfigMapCreate(dyn, "second-config", errors.New("etcd unavailable"))
			},
			wantActions: []string{
				"create configmaps (dry run)",
				"create configmaps (dry run)",
				"create mcpservers (dry run)",
				"create configmaps",
				"create configmaps",
			},
			wantErr:        `failed to create ConfigMap "second-config": etcd unavailable; ConfigMap "openshift-mcp-server-config" was left in namespace "team-ns"`,
			wantConfigMaps: []string{testServerConfigMapName},
			wantLeftovers:  []McpLeftoverObject{first},
		},
		{
			name:       "ConfigMap create times out after going through: it is kept and named",
			configMaps: []models.McpDeploymentConfigMap{testServerConfigMap},
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				createsThenFails(dyn, testServerConfigMapName)
			},
			wantActions:    []string{"create configmaps (dry run)", "create mcpservers (dry run)", "create configmaps"},
			wantErr:        `failed to create ConfigMap "openshift-mcp-server-config": context deadline exceeded; ConfigMap "openshift-mcp-server-config" was left in namespace "team-ns"`,
			wantConfigMaps: []string{testServerConfigMapName},
			wantLeftovers:  []McpLeftoverObject{first},
		},
		{
			name:       "ConfigMap create fails and it can't be looked for: the error says it may be there",
			configMaps: []models.McpDeploymentConfigMap{testServerConfigMap},
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				var createTried atomic.Bool
				dyn.PrependReactor("create", "configmaps", func(action k8stesting.Action) (bool, runtime.Object, error) {
					if len(action.(k8stesting.CreateActionImpl).CreateOptions.DryRun) > 0 {
						return false, nil, nil
					}
					createTried.Store(true)
					return true, nil, context.DeadlineExceeded
				})
				dyn.PrependReactor("get", "configmaps", func(k8stesting.Action) (bool, runtime.Object, error) {
					if createTried.Load() {
						return true, nil, errors.New("connection reset")
					}
					return false, nil, nil
				})
			},
			wantActions: []string{"create configmaps (dry run)", "create mcpservers (dry run)", "create configmaps"},
			wantErr:     `failed to create ConfigMap "openshift-mcp-server-config": context deadline exceeded; ConfigMap "openshift-mcp-server-config" may have been created in namespace "team-ns"`,
			wantLeftovers: []McpLeftoverObject{
				{Kind: "ConfigMap", Name: testServerConfigMapName, Namespace: "team-ns", Unconfirmed: true},
			},
		},
		{
			name:       "the server name was taken after the dry run: still a conflict, and the ConfigMap is named",
			configMaps: []models.McpDeploymentConfigMap{testServerConfigMap},
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				dyn.PrependReactor("create", "mcpservers", func(action k8stesting.Action) (bool, runtime.Object, error) {
					if len(action.(k8stesting.CreateActionImpl).CreateOptions.DryRun) > 0 {
						return false, nil, nil
					}
					return true, nil, apierrors.NewAlreadyExists(mcpServerGVR.GroupResource(), "ocp-mcp-server")
				})
			},
			wantActions:    []string{"create configmaps (dry run)", "create mcpservers (dry run)", "create configmaps", "create mcpservers"},
			wantErr:        `"ocp-mcp-server" in namespace "team-ns"; ConfigMap "openshift-mcp-server-config" was left in namespace "team-ns"`,
			wantErrIs:      ErrMcpDeploymentConflict,
			wantConfigMaps: []string{testServerConfigMapName},
			wantLeftovers:  []McpLeftoverObject{first},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo, dyn := newFakeMcpDeploymentRepo(t)
			tt.setup(dyn)

			_, err := repo.Create(context.Background(), nil, "team-ns", ocpCreateRequest(tt.configMaps...))
			require.Error(t, err)
			assert.Contains(t, err.Error(), tt.wantErr)
			if tt.wantErrIs != nil {
				assert.ErrorIs(t, err, tt.wantErrIs)
			}
			assert.Equal(t, tt.wantActions, createActions(dyn))

			var leftover *McpCreateLeftoverError
			if tt.wantLeftovers == nil {
				assert.False(t, errors.As(err, &leftover), "nothing is reported as left behind: %v", err)
			} else if assert.ErrorAs(t, err, &leftover) {
				assert.Equal(t, tt.wantLeftovers, leftover.Leftovers)
			}

			list, listErr := dyn.Resource(configMapGVR).Namespace("team-ns").List(context.Background(), metav1.ListOptions{})
			require.NoError(t, listErr)
			var kept []string
			for _, item := range list.Items {
				kept = append(kept, item.GetName())
			}
			assert.Equal(t, tt.wantConfigMaps, kept, "the shared ConfigMaps this create made are kept")
			_, serverErr := dyn.Resource(mcpServerGVR).Namespace("team-ns").Get(context.Background(), "ocp-mcp-server", metav1.GetOptions{})
			assert.True(t, apierrors.IsNotFound(serverErr), "no MCPServer is created")
		})
	}
}

// The gateway ConfigMap is this deployment's alone and is removed when the deploy fails. A
// default ConfigMap is shared, so it stays and the error names it.
func TestMcpDeploymentCreateWithGatewayAndConfigMaps(t *testing.T) {
	const gatewayConfigMapName = "ocp-mcp-server-gateway-1a2b"
	request := ocpCreateRequest(testServerConfigMap)
	request.GatewayRef = testGatewayRef
	kept := McpLeftoverObject{Kind: "ConfigMap", Name: testServerConfigMapName, Namespace: "team-ns"}
	configMapNames := func(t *testing.T, dyn *dynamicfake.FakeDynamicClient) []string {
		t.Helper()
		list, err := dyn.Resource(configMapGVR).Namespace("team-ns").List(context.Background(), metav1.ListOptions{})
		require.NoError(t, err)
		var names []string
		for _, item := range list.Items {
			names = append(names, item.GetName())
		}
		return names
	}

	t.Run("creates the default ConfigMap, the gateway ConfigMap, then the server", func(t *testing.T) {
		repo, dyn := newFakeMcpDeploymentRepo(t)

		created, err := repo.Create(context.Background(), nil, "team-ns", request)
		require.NoError(t, err)
		assert.Equal(t, []models.McpDeploymentConfigMapResult{{Name: testServerConfigMapName, Created: true}}, created.ConfigMaps)
		assert.Equal(t, &models.McpDeploymentGateway{Provider: "kuadrant", ConfigRef: gatewayConfigMapName}, created.Gateway)
		assert.Equal(t, []string{
			"create configmaps (dry run)",
			"create configmaps (dry run)",
			"create mcpservers (dry run)",
			"create configmaps",
			"create configmaps",
			"create mcpservers",
			"patch configmaps",
		}, createActions(dyn))
		assert.ElementsMatch(t, []string{testServerConfigMapName, gatewayConfigMapName}, configMapNames(t, dyn))
	})

	failures := []struct {
		name        string
		setup       func(dyn *dynamicfake.FakeDynamicClient)
		wantActions []string
		wantErr     string
	}{
		{
			name: "gateway ConfigMap create fails",
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				failConfigMapCreate(dyn, gatewayConfigMapName, errors.New("quota exceeded"))
			},
			wantActions: []string{
				"create configmaps (dry run)",
				"create configmaps (dry run)",
				"create mcpservers (dry run)",
				"create configmaps",
				"create configmaps",
				"delete configmaps",
			},
			wantErr: `failed to create gateway ConfigMap "ocp-mcp-server-gateway-1a2b": quota exceeded; ConfigMap "openshift-mcp-server-config" was left in namespace "team-ns"`,
		},
		{
			name: "MCPServer create fails",
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				dyn.PrependReactor("create", "mcpservers", func(action k8stesting.Action) (bool, runtime.Object, error) {
					if len(action.(k8stesting.CreateActionImpl).CreateOptions.DryRun) > 0 {
						return false, nil, nil
					}
					return true, nil, errors.New("webhook timeout")
				})
			},
			wantActions: []string{
				"create configmaps (dry run)",
				"create configmaps (dry run)",
				"create mcpservers (dry run)",
				"create configmaps",
				"create configmaps",
				"create mcpservers",
				"delete configmaps",
			},
			wantErr: `failed to create MCPServer: webhook timeout; ConfigMap "openshift-mcp-server-config" was left in namespace "team-ns"`,
		},
		{
			name: "owner of the gateway ConfigMap can't be set",
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				dyn.PrependReactor("patch", "configmaps", func(k8stesting.Action) (bool, runtime.Object, error) {
					return true, nil, errors.New("conflict")
				})
			},
			wantActions: []string{
				"create configmaps (dry run)",
				"create configmaps (dry run)",
				"create mcpservers (dry run)",
				"create configmaps",
				"create configmaps",
				"create mcpservers",
				"patch configmaps",
				"delete mcpservers",
				"delete configmaps",
			},
			wantErr: `failed to set the owner of gateway ConfigMap "ocp-mcp-server-gateway-1a2b": conflict; ConfigMap "openshift-mcp-server-config" was left in namespace "team-ns"`,
		},
	}
	for _, tt := range failures {
		t.Run(tt.name+": the gateway ConfigMap is removed, the default one is kept and named", func(t *testing.T) {
			repo, dyn := newFakeMcpDeploymentRepo(t)
			tt.setup(dyn)

			_, err := repo.Create(context.Background(), nil, "team-ns", request)
			require.Error(t, err)
			assert.Contains(t, err.Error(), tt.wantErr)
			assert.Equal(t, tt.wantActions, createActions(dyn))

			var leftover *McpCreateLeftoverError
			require.ErrorAs(t, err, &leftover)
			assert.Equal(t, []McpLeftoverObject{kept}, leftover.Leftovers)
			assert.Equal(t, []string{testServerConfigMapName}, configMapNames(t, dyn))
			_, serverErr := dyn.Resource(mcpServerGVR).Namespace("team-ns").Get(context.Background(), "ocp-mcp-server", metav1.GetOptions{})
			assert.True(t, apierrors.IsNotFound(serverErr), "no MCPServer is left")
		})
	}
}

// What a rollback could not remove and the ConfigMaps a create keeps come back in one error.
func TestWithLeftoversAddsToARollbackError(t *testing.T) {
	cause := errors.New("failed to create MCPServer: timeout")
	server := McpLeftoverObject{Kind: mcpServerKind, Name: "ocp-mcp-server", Namespace: "team-ns", Unconfirmed: true}
	configMap := McpLeftoverObject{Kind: "ConfigMap", Name: testServerConfigMapName, Namespace: "team-ns"}

	assert.Equal(t, cause, withLeftovers(cause, nil))

	err := withLeftovers(&McpCreateLeftoverError{Cause: cause, Leftovers: []McpLeftoverObject{server}}, []McpLeftoverObject{configMap})
	var leftover *McpCreateLeftoverError
	require.ErrorAs(t, err, &leftover)
	assert.Equal(t, []McpLeftoverObject{server, configMap}, leftover.Leftovers)
	assert.ErrorIs(t, err, cause)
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
	var lookup *McpLookupError
	assert.False(t, errors.As(err, &lookup), "a refused dry run is a refused create")
	assert.NotContains(t, createActions(dyn), "create mcpservers")
}

// A refused lookup is told apart from a refused create, and nothing is tried after it.
func TestMcpDeploymentCreateMarksARefusedConfigMapLookup(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	dyn.PrependReactor("get", "configmaps", func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, apierrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, testServerConfigMapName, errors.New("denied"))
	})

	_, err := repo.Create(context.Background(), nil, "team-ns", ocpCreateRequest(testServerConfigMap))
	var lookup *McpLookupError
	require.ErrorAs(t, err, &lookup)
	assert.True(t, apierrors.IsForbidden(err))
	assert.Empty(t, createActions(dyn))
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
