package repositories

import (
	"errors"

	"github.com/google/uuid"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/dynamic"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	"k8s.io/client-go/metadata"
	metadatafake "k8s.io/client-go/metadata/fake"
	k8stesting "k8s.io/client-go/testing"
)

const (
	MockMcpNamespace      = "kubeflow"
	MockMcpServerName     = "mock-mcp-server"
	MockMcpUnreadableName = "mock-unreadable"

	mockMcpServiceAccountName = "mock-service-account"
	mockMcpConfigMapName      = "mock-config"
	mockMcpSecretName         = "mock-secret"
	mockMcpServerUID          = "00000000-0000-0000-0000-000000000001"
	mockMcpConfigMapUID       = "00000000-0000-0000-0000-000000000002"
	mockMcpCreatedAt          = "2026-01-01T00:00:00Z"
	mockMcpEventAt            = "2026-01-01T00:00:05Z"
)

type MockMcpDeploymentRepository struct {
	*McpDeploymentRepository
}

// The fake cluster holds one MCP server and one ServiceAccount, ConfigMap and Secret.
func NewMockMcpDeploymentRepository() MockMcpDeploymentRepository {
	dyn := newMockMcpDynamicClient()
	meta := newMockMcpMetadataClient(dyn)

	repo := NewMcpDeploymentRepository(nil)
	// The fakes record every call, so drop the record instead of letting it grow.
	repo.dynamicClientFor = func(k8s.KubernetesClientInterface) (dynamic.Interface, error) {
		dyn.ClearActions()
		return dyn, nil
	}
	repo.metadataClientFor = func(k8s.KubernetesClientInterface) (metadata.Interface, error) {
		meta.ClearActions()
		return meta, nil
	}
	return MockMcpDeploymentRepository{McpDeploymentRepository: repo}
}

func newMockMcpDynamicClient() *dynamicfake.FakeDynamicClient {
	objectMeta := func(name, uid string) map[string]interface{} {
		return map[string]interface{}{
			"name":              name,
			"namespace":         MockMcpNamespace,
			"uid":               uid,
			"creationTimestamp": mockMcpCreatedAt,
		}
	}

	serverMeta := objectMeta(MockMcpServerName, mockMcpServerUID)
	serverMeta["annotations"] = map[string]interface{}{
		mcpDisplayNameAnnotation:   "Mock MCP server",
		mcpCatalogServerAnnotation: "mock-catalog-server",
	}
	server := &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": mcpServerAPIVersion,
		"kind":       mcpServerKind,
		"metadata":   serverMeta,
		"spec": map[string]interface{}{
			"source": map[string]interface{}{
				"type":           "ContainerImage",
				"containerImage": map[string]interface{}{"ref": "quay.io/example/openshift-mcp-server:mock"},
			},
			"config": map[string]interface{}{"port": int64(defaultMcpPort), "path": "/mcp"},
		},
		"status": map[string]interface{}{
			"conditions": []interface{}{
				map[string]interface{}{"type": "Accepted", "status": "True", "reason": "Valid", "lastTransitionTime": mockMcpCreatedAt},
				map[string]interface{}{"type": "Available", "status": "True", "reason": "Available", "lastTransitionTime": mockMcpEventAt},
				map[string]interface{}{"type": "Verified", "status": "True", "reason": "Verified", "lastTransitionTime": mockMcpEventAt},
			},
			"address": map[string]interface{}{"url": "http://mock-mcp-server.kubeflow.svc.cluster.local:8080/mcp"},
		},
	}}
	configMap := &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": "v1",
		"kind":       "ConfigMap",
		"metadata":   objectMeta(mockMcpConfigMapName, mockMcpConfigMapUID),
		"data":       map[string]interface{}{"config.toml": "port = \"8080\"\n"},
	}}
	dyn := dynamicfake.NewSimpleDynamicClientWithCustomListKinds(runtime.NewScheme(), map[schema.GroupVersionResource]string{
		mcpServerGVR: "MCPServerList",
		configMapGVR: "ConfigMapList",
	}, server, configMap)
	// The fake sets no UID or creation time.
	dyn.PrependReactor("create", "*", func(action k8stesting.Action) (bool, runtime.Object, error) {
		create, ok := action.(k8stesting.CreateActionImpl)
		if !ok {
			return false, nil, nil
		}
		obj, ok := create.GetObject().(*unstructured.Unstructured)
		if !ok {
			return false, nil, nil
		}
		obj.SetUID(types.UID(uuid.NewString()))
		obj.SetCreationTimestamp(metav1.Now())
		return false, nil, nil
	})
	return dyn
}

// ConfigMaps are answered from dyn, so a status check and a deploy see the same ones.
func newMockMcpMetadataClient(dyn *dynamicfake.FakeDynamicClient) *metadatafake.FakeMetadataClient {
	scheme := runtime.NewScheme()
	// Adding the meta types to a new scheme can't fail.
	_ = metav1.AddMetaToScheme(scheme)
	object := func(kind, name string) *metav1.PartialObjectMetadata {
		return &metav1.PartialObjectMetadata{
			TypeMeta:   metav1.TypeMeta{APIVersion: "v1", Kind: kind},
			ObjectMeta: metav1.ObjectMeta{Namespace: MockMcpNamespace, Name: name},
		}
	}
	meta := metadatafake.NewSimpleMetadataClient(scheme,
		object("ServiceAccount", mockMcpServiceAccountName),
		object("Secret", mockMcpSecretName),
	)
	meta.PrependReactor("get", "*", func(action k8stesting.Action) (bool, runtime.Object, error) {
		get, ok := action.(k8stesting.GetAction)
		if !ok {
			return false, nil, nil
		}
		if get.GetName() == MockMcpUnreadableName {
			return true, nil, apierrors.NewForbidden(action.GetResource().GroupResource(), get.GetName(), errors.New("mock cluster refuses this name"))
		}
		if action.GetResource() != configMapGVR {
			return false, nil, nil
		}
		if _, err := dyn.Tracker().Get(configMapGVR, get.GetNamespace(), get.GetName()); err != nil {
			return true, nil, err
		}
		return true, object("ConfigMap", get.GetName()), nil
	})
	return meta
}
