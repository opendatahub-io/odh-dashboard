package fake

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"sort"
	"sync"

	"github.com/google/uuid"
	kubernetes "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
	v1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
)

type fakeResourceKey struct {
	gvr       schema.GroupVersionResource
	namespace string
	name      string
}

var fakeSecretGVR = schema.GroupVersionResource{Version: "v1", Resource: "secrets"}

// K8sClient is a fake implementation of kubernetes.Client for local development and testing.
// Generic resources are stateful so subscription lifecycle flows can exercise the same
// create/get/patch/delete transitions as a cluster-backed client.
type K8sClient struct {
	mu              sync.Mutex
	resources       map[fakeResourceKey]*unstructured.Unstructured
	resourceVersion int64
}

var _ kubernetes.Client = (*K8sClient)(nil)

var fakeNamespaces = []v1.Namespace{
	{ObjectMeta: metav1.ObjectMeta{Name: "my-project", Annotations: map[string]string{"openshift.io/display-name": "my-project"}}},
	{ObjectMeta: metav1.ObjectMeta{Name: "no-dspa", Annotations: map[string]string{"openshift.io/display-name": "no-dspa"}}},
}

// fakeSecrets maps namespace → secrets. Namespaces with secrets get a DSPA.
var fakeSecrets = map[string][]v1.Secret{
	"my-project": {
		{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "data-connection",
				Namespace: "my-project",
				UID:       "1c4524b6-03e5-483a-96a6-faf37ca8e310",
				Annotations: map[string]string{
					"openshift.io/display-name": "data-connection",
				},
				Labels: map[string]string{
					"opendatahub.io/managed":         "true",
					"opendatahub.io/dashboard":       "true",
					"opendatahub.io/secret-type":     "s3",
					"opendatahub.io/connection-type": "s3",
				},
			},
			Data: map[string][]byte{
				"AWS_ACCESS_KEY_ID":     []byte("fake-access-key"),
				"AWS_SECRET_ACCESS_KEY": []byte("fake-secret-key"),
				"AWS_DEFAULT_REGION":    []byte("us-east-1"),
				"AWS_S3_ENDPOINT":       []byte("https://s3.us-east-1.amazonaws.com"),
				"AWS_S3_BUCKET":         []byte("autorag-data"),
			},
		},
		{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "test-secret",
				Namespace: "my-project",
				UID:       "2d5635c7-14f6-494b-a7b7-0b48ce9b421f",
			},
			Data: map[string][]byte{
				"AWS_ACCESS_KEY_ID":     []byte("fake-access-key"),
				"AWS_SECRET_ACCESS_KEY": []byte("fake-secret-key"),
				"AWS_DEFAULT_REGION":    []byte("us-east-1"),
				"AWS_S3_ENDPOINT":       []byte("https://s3.us-east-1.amazonaws.com"),
			},
		},
		{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "test-secret-with-bucket",
				Namespace: "my-project",
				UID:       "8f7a2b3e-9c1d-4e6f-b5a8-3d2c1e0f9a7b",
			},
			Data: map[string][]byte{
				"AWS_ACCESS_KEY_ID":     []byte("fake-access-key"),
				"AWS_SECRET_ACCESS_KEY": []byte("fake-secret-key"),
				"AWS_DEFAULT_REGION":    []byte("us-east-1"),
				"AWS_S3_ENDPOINT":       []byte("https://s3.us-east-1.amazonaws.com"),
				"AWS_S3_BUCKET":         []byte("autorag-data"),
			},
		},
		{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "ogx",
				Namespace: "my-project",
				UID:       "494aed77-c620-4ab0-8cd4-3fad4d6247c8",
				Annotations: map[string]string{
					"openshift.io/display-name": "ogx",
				},
				Labels: map[string]string{
					"opendatahub.io/managed":         "true",
					"opendatahub.io/dashboard":       "true",
					"opendatahub.io/secret-type":     "ogx",
					"opendatahub.io/connection-type": "ogx",
				},
			},
			Data: map[string][]byte{
				"OGX_CLIENT_API_KEY":  []byte("fake-ogx-api-key"),
				"OGX_CLIENT_BASE_URL": []byte("https://ogx.example.com"),
			},
		},
		{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "maas",
				Namespace: "my-project",
				UID:       "5a1f5c27-3d1c-4a1b-9c7f-7d6e8b9c0a1f",
			},
			Data: map[string][]byte{
				"MAAS_BASE_URL": []byte("https://maas.example.com"),
				"MAAS_API_KEY":  []byte("fake-maas-api-key"),
			},
		},
		{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "vector-db",
				Namespace: "my-project",
				UID:       "6b2f6d38-4e2d-5b2c-ad8f-8e7f9c0b1a2e",
			},
			Data: map[string][]byte{
				"MILVUS_URI":     []byte("https://milvus.example.com:19530"),
				"MILVUS_CA_CERT": []byte("canonical-ca-certificate"),
			},
		},
		{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "legacy-milvus",
				Namespace: "my-project",
				UID:       "8d4h8f5a-6g4h-7d4e-cf0g-0g9h1e2d3c4g",
			},
			Data: map[string][]byte{
				"MILVUS_URI":         []byte("https://milvus.example.com:19530"),
				"MILVUS_SERVER_CERT": []byte("legacy-certificate"),
			},
		},
		{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "neo4j",
				Namespace: "my-project",
				UID:       "7c3g7e49-5f3f-6c3d-be9f-9f8g0d1c2b3f",
			},
			Data: map[string][]byte{
				"NEO4J_URI":      []byte("neo4j://neo4j.example.com:7687"),
				"NEO4J_PASSWORD": []byte("fake-neo4j-password"),
			},
		},
		{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "neo4j-legacy-key",
				Namespace: "my-project",
				UID:       "0f6j0h7c-8i6j-9f6g-eh2i-2i3j4g5f6e7i",
			},
			Data: map[string][]byte{
				"NEO4J_URI":          []byte("neo4j://neo4j.example.com:7687"),
				"NEO4J_PASSWORD":     []byte("fake-neo4j-password"),
				"MILVUS_SERVER_CERT": []byte("legacy-certificate"),
			},
		},
		{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "pgvector-legacy-key",
				Namespace: "my-project",
				UID:       "1g7k1i8d-9j7k-0g7h-fi3j-3j4k5h6g7f8j",
			},
			Data: map[string][]byte{
				"PGVECTOR_HOST":      []byte("pgvector.example.com"),
				"PGVECTOR_PORT":      []byte("5432"),
				"PGVECTOR_DB":        []byte("vector"),
				"PGVECTOR_USER":      []byte("vector"),
				"PGVECTOR_PASSWORD":  []byte("fake-pgvector-password"),
				"MILVUS_SERVER_CERT": []byte("legacy-certificate"),
			},
		},
		{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "neo4j-uri-only",
				Namespace: "my-project",
				UID:       "9e5i9g6b-7h5i-8e5f-dg1h-1h0i2f3e4d5h",
			},
			Data: map[string][]byte{
				"NEO4J_URI": []byte("neo4j://neo4j.example.com:7687"),
			},
		},
		{
			ObjectMeta: metav1.ObjectMeta{Name: "ambiguous-database", Namespace: "my-project"},
			Data: map[string][]byte{
				"MILVUS_URI": []byte("https://milvus.example.com:19530"),
				"NEO4J_URI":  []byte("neo4j://neo4j.example.com:7687"), "NEO4J_PASSWORD": []byte("fake-neo4j-password"),
			},
		},
		{
			ObjectMeta: metav1.ObjectMeta{Name: "milvus-empty-uri", Namespace: "my-project"},
			Data:       map[string][]byte{"MILVUS_URI": []byte{}},
		},
		{
			ObjectMeta: metav1.ObjectMeta{Name: "milvus-whitespace-uri", Namespace: "my-project"},
			Data:       map[string][]byte{"MILVUS_URI": []byte(" \t")},
		},
		{
			ObjectMeta: metav1.ObjectMeta{Name: "pgvector-empty-password", Namespace: "my-project"},
			Data: map[string][]byte{
				"PGVECTOR_HOST": []byte("pgvector.example.com"), "PGVECTOR_PORT": []byte("5432"),
				"PGVECTOR_DB": []byte("vector"), "PGVECTOR_USER": []byte("vector"), "PGVECTOR_PASSWORD": []byte{},
			},
		},
		{
			ObjectMeta: metav1.ObjectMeta{Name: "pgvector-whitespace-host", Namespace: "my-project"},
			Data: map[string][]byte{
				"PGVECTOR_HOST": []byte(" \t"), "PGVECTOR_PORT": []byte("5432"),
				"PGVECTOR_DB": []byte("vector"), "PGVECTOR_USER": []byte("vector"), "PGVECTOR_PASSWORD": []byte("fake-pgvector-password"),
			},
		},
		{
			ObjectMeta: metav1.ObjectMeta{Name: "neo4j-empty-password", Namespace: "my-project"},
			Data: map[string][]byte{
				"NEO4J_URI": []byte("neo4j://neo4j.example.com:7687"), "NEO4J_PASSWORD": []byte{},
			},
		},
		{
			ObjectMeta: metav1.ObjectMeta{Name: "neo4j-whitespace-uri", Namespace: "my-project"},
			Data: map[string][]byte{
				"NEO4J_URI": []byte(" \t"), "NEO4J_PASSWORD": []byte("fake-neo4j-password"),
			},
		},
	},
}

func (c *K8sClient) ListResources(_ context.Context, gvr schema.GroupVersionResource, namespace string) (*unstructured.UnstructuredList, error) {
	// Return a fake DSPA for any namespace that has secrets
	if gvr.Resource == "datasciencepipelinesapplications" {
		if _, ok := fakeSecrets[namespace]; ok {
			dspa := unstructured.Unstructured{}
			dspa.SetName("dspa")
			dspa.SetNamespace(namespace)
			dspa.Object = map[string]any{
				"apiVersion": gvr.Group + "/" + gvr.Version,
				"kind":       "DataSciencePipelinesApplication",
				"metadata": map[string]any{
					"name":      "dspa",
					"namespace": namespace,
				},
				"spec": map[string]any{
					"apiServer": map[string]any{
						"deploy": true,
					},
					"objectStorage": map[string]any{
						"externalStorage": map[string]any{
							"host":   "s3.us-east-1.amazonaws.com",
							"port":   "",
							"scheme": "https",
							"region": "us-east-1",
							"bucket": "autorag-data",
							"s3CredentialsSecret": map[string]any{
								"secretName": "data-connection",
								"accessKey":  "AWS_ACCESS_KEY_ID",
								"secretKey":  "AWS_SECRET_ACCESS_KEY",
							},
						},
					},
				},
				"status": map[string]any{
					"ready": true,
					"conditions": []any{
						map[string]any{
							"type":   "Ready",
							"status": "True",
						},
					},
					"components": map[string]any{
						"apiServer": map[string]any{
							"url": fmt.Sprintf("https://ds-pipeline-dspa.%s.svc.cluster.local:8443", namespace),
						},
					},
				},
			}
			return &unstructured.UnstructuredList{Items: []unstructured.Unstructured{dspa}}, nil
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.ensureResourceStore()
	list := &unstructured.UnstructuredList{}
	for key, resource := range c.resources {
		if key.gvr == gvr && key.namespace == namespace {
			list.Items = append(list.Items, *resource.DeepCopy())
		}
	}
	sort.Slice(list.Items, func(i, j int) bool {
		return list.Items[i].GetName() < list.Items[j].GetName()
	})
	return list, nil
}

func (c *K8sClient) GetResource(
	_ context.Context,
	gvr schema.GroupVersionResource,
	namespace,
	name string,
) (*unstructured.Unstructured, error) {
	if gvr.Resource == "datasciencepipelinesapplications" {
		if _, ok := fakeSecrets[namespace]; ok && name == "dspa" {
			return &unstructured.Unstructured{Object: map[string]interface{}{
				"apiVersion": gvr.Group + "/" + gvr.Version,
				"kind":       "DataSciencePipelinesApplication",
				"metadata": map[string]interface{}{
					"name":      name,
					"namespace": namespace,
				},
				"spec": map[string]interface{}{
					"apiServer": map[string]interface{}{
						"managedPipelines": map[string]interface{}{"enabled": true},
					},
				},
			}}, nil
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.ensureResourceStore()
	resource, found := c.resources[fakeResourceKey{gvr: gvr, namespace: namespace, name: name}]
	if !found {
		return nil, apierrors.NewNotFound(schema.GroupResource{Group: gvr.Group, Resource: gvr.Resource}, name)
	}
	return resource.DeepCopy(), nil
}

func (c *K8sClient) CreateResource(
	_ context.Context,
	gvr schema.GroupVersionResource,
	namespace string,
	obj *unstructured.Unstructured,
) (*unstructured.Unstructured, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.ensureResourceStore()
	name := obj.GetName()
	key := fakeResourceKey{gvr: gvr, namespace: namespace, name: name}
	if _, found := c.resources[key]; found {
		return nil, apierrors.NewAlreadyExists(schema.GroupResource{Group: gvr.Group, Resource: gvr.Resource}, name)
	}
	created := obj.DeepCopy()
	created.SetNamespace(namespace)
	normalizeFakeSecret(gvr, created)
	if gvr == fakeSecretGVR {
		if _, err := fakeUnstructuredToSecret(created); err != nil {
			return nil, fmt.Errorf("invalid fake Secret data: %w", err)
		}
	}
	created.SetResourceVersion(c.nextResourceVersion())
	created.SetUID(types.UID(uuid.New().String()))
	c.resources[key] = created
	return created.DeepCopy(), nil
}

func (c *K8sClient) PatchResource(
	_ context.Context,
	gvr schema.GroupVersionResource,
	namespace,
	name string,
	patchType types.PatchType,
	patchData []byte,
) (*unstructured.Unstructured, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.ensureResourceStore()
	key := fakeResourceKey{gvr: gvr, namespace: namespace, name: name}
	current, found := c.resources[key]
	if !found {
		return nil, apierrors.NewNotFound(schema.GroupResource{Group: gvr.Group, Resource: gvr.Resource}, name)
	}
	if patchType != types.MergePatchType {
		return nil, fmt.Errorf("fake Kubernetes client only supports merge patches")
	}
	var patch map[string]interface{}
	if err := json.Unmarshal(patchData, &patch); err != nil {
		return nil, err
	}
	if metadata, ok := patch["metadata"].(map[string]interface{}); ok {
		if expected, ok := metadata["resourceVersion"].(string); ok && expected != current.GetResourceVersion() {
			return nil, apierrors.NewConflict(
				schema.GroupResource{Group: gvr.Group, Resource: gvr.Resource},
				name,
				fmt.Errorf("resource version changed"),
			)
		}
	}
	updated := current.DeepCopy()
	applyFakeMergePatch(updated.Object, patch)
	updated.SetNamespace(namespace)
	normalizeFakeSecret(gvr, updated)
	if gvr == fakeSecretGVR {
		if _, err := fakeUnstructuredToSecret(updated); err != nil {
			return nil, fmt.Errorf("invalid fake Secret data: %w", err)
		}
	}
	updated.SetResourceVersion(c.nextResourceVersion())
	c.resources[key] = updated
	return updated.DeepCopy(), nil
}

func (c *K8sClient) DeleteResource(
	_ context.Context,
	gvr schema.GroupVersionResource,
	namespace,
	name string,
) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.ensureResourceStore()
	key := fakeResourceKey{gvr: gvr, namespace: namespace, name: name}
	if _, found := c.resources[key]; !found {
		return apierrors.NewNotFound(schema.GroupResource{Group: gvr.Group, Resource: gvr.Resource}, name)
	}
	delete(c.resources, key)
	return nil
}

func (c *K8sClient) DeleteResourceWithResourceVersion(
	ctx context.Context,
	gvr schema.GroupVersionResource,
	namespace,
	name,
	resourceVersion string,
) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.ensureResourceStore()
	key := fakeResourceKey{gvr: gvr, namespace: namespace, name: name}
	current, found := c.resources[key]
	if !found {
		return apierrors.NewNotFound(schema.GroupResource{Group: gvr.Group, Resource: gvr.Resource}, name)
	}
	if current.GetResourceVersion() != resourceVersion {
		return apierrors.NewConflict(
			schema.GroupResource{Group: gvr.Group, Resource: gvr.Resource},
			name,
			fmt.Errorf("resource version changed"),
		)
	}
	delete(c.resources, key)
	return nil
}

func (c *K8sClient) ensureResourceStore() {
	if c.resources == nil {
		c.resources = make(map[fakeResourceKey]*unstructured.Unstructured)
		for namespace, secrets := range fakeSecrets {
			for _, secret := range secrets {
				object, err := fakeSecretToUnstructured(&secret)
				if err != nil {
					continue
				}
				object.SetNamespace(namespace)
				object.SetResourceVersion(c.nextResourceVersion())
				c.resources[fakeResourceKey{
					gvr:       fakeSecretGVR,
					namespace: namespace,
					name:      secret.Name,
				}] = object
			}
		}
	}
}

func (c *K8sClient) nextResourceVersion() string {
	c.resourceVersion++
	return fmt.Sprintf("%d", c.resourceVersion)
}

func applyFakeMergePatch(target, patch map[string]interface{}) {
	for key, value := range patch {
		if key == "metadata" {
			metadata, ok := value.(map[string]interface{})
			if ok {
				if resourceVersion, found := metadata["resourceVersion"]; found {
					metadata = cloneFakeMap(metadata)
					delete(metadata, "resourceVersion")
					value = metadata
					_ = resourceVersion
				}
			}
		}
		if value == nil {
			delete(target, key)
			continue
		}
		patchMap, isMap := value.(map[string]interface{})
		if !isMap {
			target[key] = value
			continue
		}
		targetMap, _ := target[key].(map[string]interface{})
		if targetMap == nil {
			targetMap = make(map[string]interface{})
		}
		applyFakeMergePatch(targetMap, patchMap)
		target[key] = targetMap
	}
}

func cloneFakeMap(input map[string]interface{}) map[string]interface{} {
	output := make(map[string]interface{}, len(input))
	for key, value := range input {
		output[key] = value
	}
	return output
}

func (c *K8sClient) PatchDeployment(_ context.Context, _, _ string, _ types.PatchType, _ []byte) error {
	return nil
}

func (c *K8sClient) GetNamespaces(_ context.Context) ([]v1.Namespace, error) {
	return fakeNamespaces, nil
}

func (c *K8sClient) GetPods(_ context.Context, _ string) (*v1.PodList, error) {
	return &v1.PodList{}, nil
}

func (c *K8sClient) GetSecrets(_ context.Context, namespace string) ([]v1.Secret, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.ensureResourceStore()

	byName := make(map[string]v1.Secret)
	order := make([]string, 0)
	if secrets, ok := fakeSecrets[namespace]; ok {
		for _, secret := range secrets {
			key := fakeResourceKey{gvr: fakeSecretGVR, namespace: namespace, name: secret.Name}
			resource, exists := c.resources[key]
			if !exists {
				continue
			}
			typedSecret, err := fakeUnstructuredToSecret(resource)
			if err != nil {
				return nil, err
			}
			order = append(order, secret.Name)
			byName[secret.Name] = *typedSecret
		}
	}
	dynamicNames := make([]string, 0)
	dynamicSecrets := make(map[string]*unstructured.Unstructured)
	for key, resource := range c.resources {
		if key.gvr != fakeSecretGVR || key.namespace != namespace {
			continue
		}
		dynamicNames = append(dynamicNames, key.name)
		dynamicSecrets[key.name] = resource.DeepCopy()
	}
	sort.Strings(dynamicNames)
	for _, name := range dynamicNames {
		secret, err := fakeUnstructuredToSecret(dynamicSecrets[name])
		if err != nil {
			return nil, err
		}
		if _, exists := byName[name]; !exists {
			order = append(order, name)
		}
		byName[name] = *secret
	}

	result := make([]v1.Secret, 0, len(order))
	for _, name := range order {
		secret := byName[name]
		result = append(result, *secret.DeepCopy())
	}
	return result, nil
}

func (c *K8sClient) GetSecret(_ context.Context, namespace, secretName string) (*v1.Secret, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.ensureResourceStore()

	if resource, ok := c.resources[fakeResourceKey{
		gvr:       fakeSecretGVR,
		namespace: namespace,
		name:      secretName,
	}]; ok {
		return fakeUnstructuredToSecret(resource)
	}
	return nil, apierrors.NewNotFound(
		schema.GroupResource{Group: "", Resource: "secrets"},
		secretName,
	)
}

func fakeSecretToUnstructured(secret *v1.Secret) (*unstructured.Unstructured, error) {
	payload, err := json.Marshal(secret)
	if err != nil {
		return nil, err
	}
	var object map[string]interface{}
	if err := json.Unmarshal(payload, &object); err != nil {
		return nil, err
	}
	result := &unstructured.Unstructured{Object: object}
	normalizeFakeSecret(fakeSecretGVR, result)
	return result, nil
}

func normalizeFakeSecret(gvr schema.GroupVersionResource, object *unstructured.Unstructured) {
	if gvr != fakeSecretGVR || object == nil {
		return
	}
	stringData, found, err := unstructured.NestedStringMap(object.Object, "stringData")
	if err != nil || !found {
		return
	}
	data, _, dataErr := unstructured.NestedStringMap(object.Object, "data")
	if dataErr != nil {
		return
	}
	if data == nil {
		data = make(map[string]string, len(stringData))
	}
	for key, value := range stringData {
		data[key] = base64.StdEncoding.EncodeToString([]byte(value))
	}
	_ = unstructured.SetNestedStringMap(object.Object, data, "data")
	unstructured.RemoveNestedField(object.Object, "stringData")
}

func fakeUnstructuredToSecret(resource *unstructured.Unstructured) (*v1.Secret, error) {
	payload, err := json.Marshal(resource.Object)
	if err != nil {
		return nil, err
	}
	var secret v1.Secret
	if err := json.Unmarshal(payload, &secret); err != nil {
		return nil, err
	}
	if len(secret.StringData) > 0 {
		if secret.Data == nil {
			secret.Data = make(map[string][]byte, len(secret.StringData))
		}
		for key, value := range secret.StringData {
			secret.Data[key] = []byte(value)
		}
		secret.StringData = nil
	}
	if secret.Data == nil {
		secret.Data = map[string][]byte{}
	}
	return &secret, nil
}

func (c *K8sClient) GetUser(_ context.Context) (string, error) {
	return "fake-user@example.com", nil
}

func (c *K8sClient) IsClusterAdmin(_ context.Context) (bool, error) {
	return true, nil
}

func (c *K8sClient) CanAccessResource(_ context.Context, _, _, _, _, _ string) (bool, error) {
	return true, nil
}

func (c *K8sClient) DiscoverResourceGVR(_ context.Context, group, resource, _ string, knownVersions []string) (schema.GroupVersionResource, error) {
	if len(knownVersions) > 0 {
		return schema.GroupVersionResource{
			Group:    group,
			Version:  knownVersions[0],
			Resource: resource,
		}, nil
	}
	return schema.GroupVersionResource{}, nil
}
