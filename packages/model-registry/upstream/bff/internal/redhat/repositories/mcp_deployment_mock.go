package repositories

import (
	"context"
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
	// MockMcpNamespace is the only namespace the mock cluster holds objects in.
	MockMcpNamespace = "kubeflow"
	// MockMcpServerName is the MCP server deployed in the mock cluster.
	MockMcpServerName = "mock-mcp-server"
	// MockMcpUnreadableName is an object name the mock cluster refuses to read.
	MockMcpUnreadableName = "mock-unreadable"

	mockMcpServiceAccountName = "mock-service-account"
	mockMcpConfigMapName      = "mock-config"
	mockMcpSecretName         = "mock-secret"
	mockMcpServerUID          = "00000000-0000-0000-0000-000000000001"
	mockMcpWorkloadUID        = "00000000-0000-0000-0000-000000000002"
	mockMcpCreatedAt          = "2026-01-01T00:00:00Z"
	mockMcpEventAt            = "2026-01-01T00:00:05Z"
)

// MockMcpDeploymentRepository is a McpDeploymentRepository that reads and writes an
// in-memory fake cluster. Used in mock mode.
type MockMcpDeploymentRepository struct {
	*McpDeploymentRepository
}

// NewMockMcpDeploymentRepository returns a repository over a fake cluster that holds one MCP
// server deployed with a gateway, its workload, and one ServiceAccount, ConfigMap and Secret.
func NewMockMcpDeploymentRepository() MockMcpDeploymentRepository {
	dyn := newMockMcpDynamicClient()
	meta := newMockMcpMetadataClient()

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

// CanCreateConfigMaps allows every caller. The real check builds a client from the
// kubeconfig, which would reach a real cluster.
func (MockMcpDeploymentRepository) CanCreateConfigMaps(context.Context, k8s.KubernetesClientInterface, *k8s.RequestIdentity, string) (bool, error) {
	return true, nil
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
	bindingName := MockMcpServerName + mcpGatewayBindingSuffix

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
			"gateway": map[string]interface{}{
				"provider":  mcpGatewayProvider,
				"configRef": MockMcpServerName + mcpGatewayConfigMapInfix + "0000",
			},
		},
		"status": map[string]interface{}{
			"conditions": []interface{}{
				map[string]interface{}{"type": "Accepted", "status": "True", "reason": "Valid", "lastTransitionTime": mockMcpCreatedAt},
				map[string]interface{}{"type": "Available", "status": "True", "reason": "Available", "lastTransitionTime": mockMcpEventAt},
			},
			"address": map[string]interface{}{"url": "http://mock-mcp-server.kubeflow.svc.cluster.local:8080/mcp"},
		},
	}}
	route := &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": httpRouteGVR.GroupVersion().String(),
		"kind":       "HTTPRoute",
		"metadata":   objectMeta(bindingName, "00000000-0000-0000-0000-000000000003"),
		"status": map[string]interface{}{
			"parents": []interface{}{map[string]interface{}{
				"conditions": []interface{}{map[string]interface{}{"type": "Accepted", "status": "True", "reason": "Accepted"}},
			}},
		},
	}}
	registration := &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": mcpServerRegistrationGVR.GroupVersion().String(),
		"kind":       "MCPServerRegistration",
		"metadata":   objectMeta(bindingName, "00000000-0000-0000-0000-000000000004"),
		"status": map[string]interface{}{
			"conditions": []interface{}{map[string]interface{}{
				"type": "Ready", "status": "False", "reason": "NotReady", "message": "mock registration is pending",
			}},
		},
	}}
	workload := &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": deploymentGVR.GroupVersion().String(),
		"kind":       "Deployment",
		"metadata":   objectMeta(MockMcpServerName, mockMcpWorkloadUID),
		"spec": map[string]interface{}{
			"selector": map[string]interface{}{"matchLabels": map[string]interface{}{"app": MockMcpServerName}},
		},
	}}
	event := &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": eventGVR.GroupVersion().String(),
		"kind":       "Event",
		"metadata":   objectMeta(MockMcpServerName+".0001", "00000000-0000-0000-0000-000000000005"),
		"involvedObject": map[string]interface{}{
			"kind": "Deployment", "name": MockMcpServerName, "uid": mockMcpWorkloadUID,
		},
		"type":           "Normal",
		"reason":         "ScalingReplicaSet",
		"message":        "Scaled up replica set mock-mcp-server-0000 from 0 to 1",
		"firstTimestamp": mockMcpEventAt,
		"lastTimestamp":  mockMcpEventAt,
	}}

	dyn := dynamicfake.NewSimpleDynamicClientWithCustomListKinds(runtime.NewScheme(), map[schema.GroupVersionResource]string{
		mcpServerGVR:             "MCPServerList",
		configMapGVR:             "ConfigMapList",
		httpRouteGVR:             "HTTPRouteList",
		mcpServerRegistrationGVR: "MCPServerRegistrationList",
		deploymentGVR:            "DeploymentList",
		replicaSetGVR:            "ReplicaSetList",
		podGVR:                   "PodList",
		eventGVR:                 "EventList",
	}, server, route, registration, workload, event)
	// The fake stores dry-run creates and sets no UID or creation time.
	dyn.PrependReactor("create", "*", func(action k8stesting.Action) (bool, runtime.Object, error) {
		create, ok := action.(k8stesting.CreateActionImpl)
		if !ok {
			return false, nil, nil
		}
		obj, ok := create.GetObject().(*unstructured.Unstructured)
		if !ok {
			return false, nil, nil
		}
		if len(create.CreateOptions.DryRun) > 0 {
			if _, err := dyn.Tracker().Get(create.GetResource(), create.GetNamespace(), obj.GetName()); err == nil {
				return true, nil, apierrors.NewAlreadyExists(create.GetResource().GroupResource(), obj.GetName())
			}
			return true, obj, nil
		}
		obj.SetUID(types.UID(uuid.NewString()))
		obj.SetCreationTimestamp(metav1.Now())
		return false, nil, nil
	})
	return dyn
}

func newMockMcpMetadataClient() *metadatafake.FakeMetadataClient {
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
		object("ConfigMap", mockMcpConfigMapName),
		object("Secret", mockMcpSecretName),
	)
	meta.PrependReactor("get", "*", func(action k8stesting.Action) (bool, runtime.Object, error) {
		if get, ok := action.(k8stesting.GetAction); ok && get.GetName() == MockMcpUnreadableName {
			return true, nil, apierrors.NewForbidden(action.GetResource().GroupResource(), get.GetName(), errors.New("mock cluster refuses this name"))
		}
		return false, nil, nil
	})
	return meta
}
