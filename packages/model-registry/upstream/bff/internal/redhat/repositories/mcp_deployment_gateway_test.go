package repositories

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/dynamic"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	k8stesting "k8s.io/client-go/testing"
)

const testMcpServerUID = types.UID("0f8e6f3a-1111-2222-3333-444455556666")

var testGatewayRef = &models.McpDeploymentGatewayRef{
	ExtensionName:      "mcp-gateway-extension",
	ExtensionNamespace: "gateway-system",
	Listener:           "mcps",
}

// newFakeMcpDeploymentRepo returns a repository backed by a fake dynamic client. The fake
// tracker ignores dry-run, so dry-run creates are answered without being stored.
func newFakeMcpDeploymentRepo(t *testing.T) (*McpDeploymentRepository, *dynamicfake.FakeDynamicClient) {
	t.Helper()
	dyn := dynamicfake.NewSimpleDynamicClientWithCustomListKinds(runtime.NewScheme(), map[schema.GroupVersionResource]string{
		mcpServerGVR:             "MCPServerList",
		configMapGVR:             "ConfigMapList",
		serviceAccountGVR:        "ServiceAccountList",
		httpRouteGVR:             "HTTPRouteList",
		mcpServerRegistrationGVR: "MCPServerRegistrationList",
		deploymentGVR:            "DeploymentList",
		replicaSetGVR:            "ReplicaSetList",
		podGVR:                   "PodList",
		eventGVR:                 "EventList",
	})
	dyn.PrependReactor("create", "*", func(action k8stesting.Action) (bool, runtime.Object, error) {
		create, ok := action.(k8stesting.CreateActionImpl)
		if ok && len(create.CreateOptions.DryRun) > 0 {
			return true, create.GetObject(), nil
		}
		if ok && action.GetResource() == mcpServerGVR {
			create.GetObject().(*unstructured.Unstructured).SetUID(testMcpServerUID)
		}
		return false, nil, nil
	})

	repo := NewMcpDeploymentRepository(nil)
	repo.dynamicClientFor = func(k8s.KubernetesClientInterface) (dynamic.Interface, error) { return dyn, nil }
	repo.randomSuffix = func() string { return "1a2b" }
	return repo, dyn
}

func createActions(dyn *dynamicfake.FakeDynamicClient) []string {
	var out []string
	for _, a := range dyn.Actions() {
		if a.GetVerb() != "create" && a.GetVerb() != "delete" && a.GetVerb() != "patch" {
			continue
		}
		entry := a.GetVerb() + " " + a.GetResource().Resource
		if create, ok := a.(k8stesting.CreateActionImpl); ok && len(create.CreateOptions.DryRun) > 0 {
			entry += " (dry run)"
		}
		out = append(out, entry)
	}
	return out
}

func TestMcpDeploymentCreateWithGateway(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)

	got, err := repo.Create(context.Background(), nil, "team-ns", models.McpDeploymentCreateRequest{
		Name:       "ocp-mcp-server",
		Image:      "registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.1",
		YAML:       "config:\n  port: 8080\n  path: /mcp\n",
		GatewayRef: testGatewayRef,
	})
	require.NoError(t, err)

	// The ConfigMap exists before the MCPServer, so the operator never sees a dangling configRef.
	assert.Equal(t, []string{
		"create configmaps (dry run)",
		"create mcpservers (dry run)",
		"create configmaps",
		"create mcpservers",
		"patch configmaps",
	}, createActions(dyn))
	assert.Equal(t, &models.McpDeploymentGateway{Provider: "kuadrant", ConfigRef: "ocp-mcp-server-gateway-1a2b"}, got.Gateway)

	server, err := dyn.Resource(mcpServerGVR).Namespace("team-ns").Get(context.Background(), "ocp-mcp-server", metav1.GetOptions{})
	require.NoError(t, err)
	assert.Equal(t, "mcp.x-k8s.io/v1beta1", server.GetAPIVersion())
	gateway, found, err := unstructured.NestedStringMap(server.Object, "spec", "gateway")
	require.NoError(t, err)
	require.True(t, found)
	assert.Equal(t, map[string]string{"provider": "kuadrant", "configRef": "ocp-mcp-server-gateway-1a2b"}, gateway)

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
	assert.Equal(t, []metav1.OwnerReference{{
		APIVersion: "mcp.x-k8s.io/v1beta1",
		Kind:       "MCPServer",
		Name:       "ocp-mcp-server",
		UID:        testMcpServerUID,
	}}, configMap.GetOwnerReferences())
}

// spec.gateway exists from v1beta1 of the MCPServer API. An API server drops the field from an
// object sent at v1alpha1 and still answers with success, so the gateway would be lost silently.
func TestMcpDeploymentCreateSendsGatewayAtAVersionThatKeepsIt(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	dyn.PrependReactor("create", "mcpservers", func(action k8stesting.Action) (bool, runtime.Object, error) {
		if action.GetResource().Version == "v1alpha1" {
			unstructured.RemoveNestedField(action.(k8stesting.CreateActionImpl).GetObject().(*unstructured.Unstructured).Object, "spec", "gateway")
		}
		return false, nil, nil
	})

	got, err := repo.Create(context.Background(), nil, "team-ns", models.McpDeploymentCreateRequest{
		Name:       "ocp-mcp-server",
		Image:      "registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.1",
		GatewayRef: testGatewayRef,
	})
	require.NoError(t, err)
	assert.Equal(t, &models.McpDeploymentGateway{Provider: "kuadrant", ConfigRef: "ocp-mcp-server-gateway-1a2b"}, got.Gateway)

	sent := 0
	for _, action := range dyn.Actions() {
		create, ok := action.(k8stesting.CreateActionImpl)
		if !ok || action.GetResource().Resource != "mcpservers" {
			continue
		}
		sent++
		assert.Equal(t, schema.GroupVersionResource{Group: "mcp.x-k8s.io", Version: "v1beta1", Resource: "mcpservers"}, action.GetResource())
		server := create.GetObject().(*unstructured.Unstructured)
		assert.Equal(t, "mcp.x-k8s.io/v1beta1", server.GetAPIVersion())
		configRef, _, err := unstructured.NestedString(server.Object, "spec", "gateway", "configRef")
		require.NoError(t, err)
		assert.Equal(t, "ocp-mcp-server-gateway-1a2b", configRef)
	}
	// The dry run and the create.
	assert.Equal(t, 2, sent)
}

func TestMcpDeploymentCreateWithoutGatewayCreatesNoConfigMap(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)

	got, err := repo.Create(context.Background(), nil, "team-ns", models.McpDeploymentCreateRequest{
		Name:  "weather",
		Image: "quay.io/example/weather:1.0",
		// The gateway is chosen only through gatewayRef, never through the YAML.
		YAML: "gateway:\n  provider: other\n  configRef: someone-elses\nconfig:\n  port: 9000\n",
	})
	require.NoError(t, err)
	assert.Nil(t, got.Gateway)
	assert.Equal(t, []string{"create mcpservers (dry run)", "create mcpservers"}, createActions(dyn))

	server, err := dyn.Resource(mcpServerGVR).Namespace("team-ns").Get(context.Background(), "weather", metav1.GetOptions{})
	require.NoError(t, err)
	_, found, err := unstructured.NestedMap(server.Object, "spec", "gateway")
	require.NoError(t, err)
	assert.False(t, found)
}

func TestMcpDeploymentCreateWithGatewayFailures(t *testing.T) {
	forbidden := apierrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, "", errors.New("denied"))

	tests := []struct {
		name         string
		setup        func(dyn *dynamicfake.FakeDynamicClient)
		wantActions  []string
		wantErr      string
		wantForbid   bool
		wantConflict bool
		wantServer   bool
		// The gateway ConfigMap is kept only while a server that uses it may still be there.
		wantConfigMap bool
		wantLeftovers []McpLeftoverObject
	}{
		{
			name: "dry run refused: nothing is created",
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				dyn.PrependReactor("create", "configmaps", func(k8stesting.Action) (bool, runtime.Object, error) {
					return true, nil, forbidden
				})
			},
			wantActions: []string{"create configmaps (dry run)"},
			wantForbid:  true,
		},
		{
			name: "name taken: nothing is created",
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				dyn.PrependReactor("create", "mcpservers", func(k8stesting.Action) (bool, runtime.Object, error) {
					return true, nil, apierrors.NewAlreadyExists(schema.GroupResource{Resource: "mcpservers"}, "ocp-mcp-server")
				})
			},
			wantActions:  []string{"create configmaps (dry run)", "create mcpservers (dry run)"},
			wantConflict: true,
		},
		{
			name: "ConfigMap create fails: no MCPServer is created",
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				dyn.PrependReactor("create", "configmaps", func(action k8stesting.Action) (bool, runtime.Object, error) {
					if len(action.(k8stesting.CreateActionImpl).CreateOptions.DryRun) > 0 {
						return true, action.(k8stesting.CreateActionImpl).GetObject(), nil
					}
					return true, nil, errors.New("quota exceeded")
				})
			},
			wantActions: []string{"create configmaps (dry run)", "create mcpservers (dry run)", "create configmaps", "delete configmaps"},
			wantErr:     `failed to create gateway ConfigMap "ocp-mcp-server-gateway-1a2b": quota exceeded`,
		},
		{
			name: "ConfigMap create times out after going through: the ConfigMap is removed",
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				dyn.PrependReactor("create", "configmaps", func(action k8stesting.Action) (bool, runtime.Object, error) {
					create := action.(k8stesting.CreateActionImpl)
					if len(create.CreateOptions.DryRun) > 0 {
						return true, create.GetObject(), nil
					}
					if err := dyn.Tracker().Create(configMapGVR, create.GetObject(), "team-ns"); err != nil {
						return true, nil, err
					}
					return true, nil, context.DeadlineExceeded
				})
			},
			wantActions: []string{"create configmaps (dry run)", "create mcpservers (dry run)", "create configmaps", "delete configmaps"},
			wantErr:     `failed to create gateway ConfigMap "ocp-mcp-server-gateway-1a2b": context deadline exceeded`,
		},
		{
			name: "someone else's ConfigMap took the name after the dry run: theirs is left alone",
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				others := buildMcpGatewayConfigMap("team-ns", "ocp-mcp-server-gateway-1a2b", *testGatewayRef)
				if err := dyn.Tracker().Create(configMapGVR, others, "team-ns"); err != nil {
					panic(err)
				}
			},
			wantActions:   []string{"create configmaps (dry run)", "create mcpservers (dry run)", "create configmaps"},
			wantErr:       `failed to create gateway ConfigMap "ocp-mcp-server-gateway-1a2b"`,
			wantConfigMap: true,
		},
		{
			name: "ConfigMap create fails and it can't be removed: the error names it",
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				dyn.PrependReactor("create", "configmaps", func(action k8stesting.Action) (bool, runtime.Object, error) {
					create := action.(k8stesting.CreateActionImpl)
					if len(create.CreateOptions.DryRun) > 0 {
						return true, create.GetObject(), nil
					}
					if err := dyn.Tracker().Create(configMapGVR, create.GetObject(), "team-ns"); err != nil {
						return true, nil, err
					}
					return true, nil, context.DeadlineExceeded
				})
				dyn.PrependReactor("delete", "configmaps", func(k8stesting.Action) (bool, runtime.Object, error) {
					return true, nil, errors.New("connection reset")
				})
			},
			wantActions:   []string{"create configmaps (dry run)", "create mcpservers (dry run)", "create configmaps", "delete configmaps"},
			wantErr:       `failed to create gateway ConfigMap "ocp-mcp-server-gateway-1a2b": context deadline exceeded; ConfigMap "ocp-mcp-server-gateway-1a2b" was left in namespace "team-ns"`,
			wantConfigMap: true,
			wantLeftovers: []McpLeftoverObject{{Kind: "ConfigMap", Name: "ocp-mcp-server-gateway-1a2b", Namespace: "team-ns"}},
		},
		{
			name: "MCPServer create fails: the gateway ConfigMap is removed",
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
				"create mcpservers (dry run)",
				"create configmaps",
				"create mcpservers",
				"delete configmaps",
			},
			wantErr: "failed to create MCPServer: webhook timeout",
		},
		{
			name: "owner can't be set: everything is rolled back",
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				dyn.PrependReactor("patch", "configmaps", func(k8stesting.Action) (bool, runtime.Object, error) {
					return true, nil, errors.New("conflict")
				})
			},
			wantActions: []string{
				"create configmaps (dry run)",
				"create mcpservers (dry run)",
				"create configmaps",
				"create mcpservers",
				"patch configmaps",
				"delete mcpservers",
				"delete configmaps",
			},
			wantErr: `failed to set the owner of gateway ConfigMap "ocp-mcp-server-gateway-1a2b": conflict`,
		},
		{
			name: "MCPServer create times out after going through: the server is removed too",
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				dyn.PrependReactor("create", "mcpservers", func(action k8stesting.Action) (bool, runtime.Object, error) {
					create := action.(k8stesting.CreateActionImpl)
					if len(create.CreateOptions.DryRun) > 0 {
						return false, nil, nil
					}
					// The API server stored it, but the client gave up waiting for the answer.
					if err := dyn.Tracker().Create(mcpServerGVR, create.GetObject(), "team-ns"); err != nil {
						return true, nil, err
					}
					return true, nil, context.DeadlineExceeded
				})
			},
			wantActions: []string{
				"create configmaps (dry run)",
				"create mcpservers (dry run)",
				"create configmaps",
				"create mcpservers",
				"delete mcpservers",
				"delete configmaps",
			},
			wantErr: "failed to create MCPServer: context deadline exceeded",
		},
		{
			name: "MCPServer create fails while someone else's server has the name: theirs is left alone",
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				others := &unstructured.Unstructured{Object: map[string]interface{}{
					"apiVersion": mcpServerAPIVersion,
					"kind":       mcpServerKind,
					"metadata":   map[string]interface{}{"name": "ocp-mcp-server", "namespace": "team-ns"},
					"spec":       map[string]interface{}{"gateway": map[string]interface{}{"provider": "kuadrant", "configRef": "ocp-mcp-server-gateway-ffff"}},
				}}
				if err := dyn.Tracker().Create(mcpServerGVR, others, "team-ns"); err != nil {
					panic(err)
				}
				dyn.PrependReactor("create", "mcpservers", func(action k8stesting.Action) (bool, runtime.Object, error) {
					if len(action.(k8stesting.CreateActionImpl).CreateOptions.DryRun) > 0 {
						return false, nil, nil
					}
					return true, nil, errors.New("connection reset")
				})
			},
			wantActions: []string{
				"create configmaps (dry run)",
				"create mcpservers (dry run)",
				"create configmaps",
				"create mcpservers",
				"delete configmaps",
			},
			wantErr:    "failed to create MCPServer: connection reset",
			wantServer: true,
		},
		{
			name: "rollback fails: the error names the MCPServer left behind",
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				dyn.PrependReactor("patch", "configmaps", func(k8stesting.Action) (bool, runtime.Object, error) {
					return true, nil, errors.New("conflict")
				})
				dyn.PrependReactor("delete", "mcpservers", func(k8stesting.Action) (bool, runtime.Object, error) {
					return true, nil, errors.New("connection reset")
				})
			},
			wantActions: []string{
				"create configmaps (dry run)",
				"create mcpservers (dry run)",
				"create configmaps",
				"create mcpservers",
				"patch configmaps",
				"delete mcpservers",
			},
			wantErr:       `conflict; MCPServer "ocp-mcp-server" was left in namespace "team-ns"; ConfigMap "ocp-mcp-server-gateway-1a2b" was left in namespace "team-ns"`,
			wantServer:    true,
			wantConfigMap: true,
			wantLeftovers: []McpLeftoverObject{
				{Kind: "MCPServer", Name: "ocp-mcp-server", Namespace: "team-ns"},
				{Kind: "ConfigMap", Name: "ocp-mcp-server-gateway-1a2b", Namespace: "team-ns"},
			},
		},
		{
			name: "MCPServer create times out and the check for it fails: the ConfigMap is kept",
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				dyn.PrependReactor("create", "mcpservers", func(action k8stesting.Action) (bool, runtime.Object, error) {
					create := action.(k8stesting.CreateActionImpl)
					if len(create.CreateOptions.DryRun) > 0 {
						return false, nil, nil
					}
					if err := dyn.Tracker().Create(mcpServerGVR, create.GetObject(), "team-ns"); err != nil {
						return true, nil, err
					}
					return true, nil, context.DeadlineExceeded
				})
				dyn.PrependReactor("get", "mcpservers", func(k8stesting.Action) (bool, runtime.Object, error) {
					return true, nil, errors.New("connection reset")
				})
			},
			wantActions: []string{
				"create configmaps (dry run)",
				"create mcpservers (dry run)",
				"create configmaps",
				"create mcpservers",
			},
			wantErr:       `context deadline exceeded; ConfigMap "ocp-mcp-server-gateway-1a2b" was left in namespace "team-ns"; MCPServer "ocp-mcp-server" may have been created in namespace "team-ns"`,
			wantConfigMap: true,
			wantLeftovers: []McpLeftoverObject{
				{Kind: "ConfigMap", Name: "ocp-mcp-server-gateway-1a2b", Namespace: "team-ns"},
				{Kind: "MCPServer", Name: "ocp-mcp-server", Namespace: "team-ns", Unconfirmed: true},
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo, dyn := newFakeMcpDeploymentRepo(t)
			tt.setup(dyn)

			_, err := repo.Create(context.Background(), nil, "team-ns", models.McpDeploymentCreateRequest{
				Name:       "ocp-mcp-server",
				Image:      "registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.1",
				GatewayRef: testGatewayRef,
			})
			require.Error(t, err)
			if tt.wantForbid {
				assert.True(t, apierrors.IsForbidden(err), "a refused dry run keeps the Kubernetes status: %v", err)
			}
			if tt.wantConflict {
				assert.ErrorIs(t, err, ErrMcpDeploymentConflict)
			}
			if tt.wantErr != "" {
				assert.Contains(t, err.Error(), tt.wantErr)
			}
			assert.Equal(t, tt.wantActions, createActions(dyn))

			var leftover *McpCreateLeftoverError
			if tt.wantLeftovers == nil {
				assert.False(t, errors.As(err, &leftover), "nothing is reported as left behind: %v", err)
			} else if assert.ErrorAs(t, err, &leftover) {
				assert.Equal(t, tt.wantLeftovers, leftover.Leftovers)
			}

			_, cmErr := dyn.Resource(configMapGVR).Namespace("team-ns").Get(context.Background(), "ocp-mcp-server-gateway-1a2b", metav1.GetOptions{})
			if tt.wantConfigMap {
				assert.NoError(t, cmErr, "the gateway ConfigMap stays while a server may still use it")
			} else {
				assert.True(t, apierrors.IsNotFound(cmErr), "no gateway ConfigMap is left behind")
			}

			if tt.wantServer {
				_, getErr := dyn.Tracker().Get(mcpServerGVR, "team-ns", "ocp-mcp-server")
				assert.NoError(t, getErr)
			}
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
	assert.Empty(t, createActions(dyn))
}

func TestMcpDeploymentGatewayRef(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	stored := buildMcpGatewayConfigMap("team-ns", "ocp-mcp-server-gateway-1a2b", *testGatewayRef)
	require.NoError(t, dyn.Tracker().Create(configMapGVR, stored, "team-ns"))
	incomplete := buildMcpGatewayConfigMap("team-ns", "incomplete", models.McpDeploymentGatewayRef{ExtensionName: "mcp-gateway-extension"})
	require.NoError(t, dyn.Tracker().Create(configMapGVR, incomplete, "team-ns"))

	got, err := repo.GatewayRef(context.Background(), nil, "team-ns", "ocp-mcp-server-gateway-1a2b")
	require.NoError(t, err)
	assert.Equal(t, *testGatewayRef, got)

	_, err = repo.GatewayRef(context.Background(), nil, "team-ns", "gone")
	assert.ErrorIs(t, err, ErrMcpGatewayConfigNotFound)

	_, err = repo.GatewayRef(context.Background(), nil, "team-ns", "incomplete")
	assert.ErrorIs(t, err, ErrMcpGatewayConfigNotFound)

	dyn.PrependReactor("get", "configmaps", func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, apierrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, "x", errors.New("denied"))
	})
	_, err = repo.GatewayRef(context.Background(), nil, "team-ns", "ocp-mcp-server-gateway-1a2b")
	assert.True(t, apierrors.IsForbidden(err), "a refused read keeps the Kubernetes status: %v", err)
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
		"apiVersion": "mcp.x-k8s.io/v1beta1",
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

func TestCreateWorkContextSurvivesRequestCancellation(t *testing.T) {
	request, cancelRequest := context.WithCancel(context.Background())
	work, cancel := createWorkContext(request)
	defer cancel()

	cancelRequest()
	require.Error(t, request.Err())
	assert.NoError(t, work.Err(), "finishing or undoing a create must outlive the request")

	deadline, ok := work.Deadline()
	require.True(t, ok, "the work still has its own time limit")
	assert.LessOrEqual(t, time.Until(deadline), mcpCreateTimeout)
}
