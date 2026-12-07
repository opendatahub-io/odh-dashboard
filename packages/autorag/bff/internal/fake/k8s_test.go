package fake

import (
	"context"
	"testing"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
)

func TestK8sClientPersistsLifecycleResources(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()
	gvr := schema.GroupVersionResource{Version: "v1", Resource: "configmaps"}
	object := &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{
			"name":      "autorag-maas-lifecycle",
			"namespace": "ns",
			"annotations": map[string]interface{}{
				"owner": "autorag",
			},
		},
	}}

	_, err := client.GetResource(ctx, gvr, "ns", object.GetName())
	if !apierrors.IsNotFound(err) {
		t.Fatalf("missing resource error = %v, want NotFound", err)
	}
	created, err := client.CreateResource(ctx, gvr, "ns", object)
	if err != nil {
		t.Fatal(err)
	}
	resourceVersion := created.GetResourceVersion()
	patched, err := client.PatchResource(
		ctx,
		gvr,
		"ns",
		object.GetName(),
		types.MergePatchType,
		[]byte(`{"metadata":{"resourceVersion":"`+resourceVersion+`","annotations":{"journal":"present"}}}`),
	)
	if err != nil {
		t.Fatal(err)
	}
	if patched.GetAnnotations()["journal"] != "present" {
		t.Fatalf("patch did not persist annotation: %+v", patched.GetAnnotations())
	}

	if err := client.DeleteResourceWithResourceVersion(
		ctx,
		gvr,
		"ns",
		object.GetName(),
		patched.GetResourceVersion(),
	); err != nil {
		t.Fatal(err)
	}
	if _, err := client.GetResource(ctx, gvr, "ns", object.GetName()); !apierrors.IsNotFound(err) {
		t.Fatalf("deleted resource error = %v, want NotFound", err)
	}
}

func TestK8sClientListsStoredResourcesAndAssignsFreshVersions(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()
	gvr := schema.GroupVersionResource{Version: "v1", Resource: "configmaps"}
	object := &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{
			"name":            "stored",
			"resourceVersion": "provided-by-fixture",
		},
	}}

	created, err := client.CreateResource(ctx, gvr, "ns", object)
	if err != nil {
		t.Fatal(err)
	}
	if created.GetResourceVersion() == "provided-by-fixture" || created.GetResourceVersion() == "" {
		t.Fatalf("create preserved invalid resourceVersion %q", created.GetResourceVersion())
	}
	if created.GetUID() == "" {
		t.Fatal("created resource has no UID")
	}
	createdUID := created.GetUID()
	list, err := client.ListResources(ctx, gvr, "ns")
	if err != nil {
		t.Fatal(err)
	}
	if len(list.Items) != 1 || list.Items[0].GetName() != "stored" {
		t.Fatalf("stored resource list = %#v, want stored ConfigMap", list.Items)
	}
	if list.Items[0].GetUID() != createdUID {
		t.Fatalf("listed resource UID = %q, want %q", list.Items[0].GetUID(), createdUID)
	}
	if err := client.DeleteResourceWithResourceVersion(
		ctx,
		gvr,
		"ns",
		"stored",
		created.GetResourceVersion(),
	); err != nil {
		t.Fatal(err)
	}
	recreated, err := client.CreateResource(ctx, gvr, "ns", object)
	if err != nil {
		t.Fatal(err)
	}
	if recreated.GetUID() == createdUID {
		t.Fatalf("recreated resource reused UID %q", createdUID)
	}
}

func TestK8sClientFixtureAndGeneratedSecretsShareIdentity(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()

	fixture := &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{"name": "maas", "namespace": "my-project"},
	}}
	if _, err := client.CreateResource(ctx, fakeSecretGVR, "my-project", fixture); !apierrors.IsAlreadyExists(err) {
		t.Fatalf("fixture Secret create error = %v, want AlreadyExists", err)
	}
	if err := client.DeleteResource(ctx, fakeSecretGVR, "my-project", "maas"); err != nil {
		t.Fatal(err)
	}
	if _, err := client.GetSecret(ctx, "my-project", "maas"); !apierrors.IsNotFound(err) {
		t.Fatalf("deleted fixture Secret error = %v, want NotFound", err)
	}
}

func TestK8sClientCanDeleteSeededSecretBeforeOtherAccess(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()

	if err := client.DeleteResource(ctx, fakeSecretGVR, "my-project", "maas"); err != nil {
		t.Fatal(err)
	}
	if _, err := client.GetSecret(ctx, "my-project", "maas"); !apierrors.IsNotFound(err) {
		t.Fatalf("deleted seeded Secret error = %v, want NotFound", err)
	}
}

func TestK8sClientSecretPatchPreservesNormalizedStringData(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()
	object := &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{"name": "string-data", "namespace": "ns"},
		"stringData": map[string]interface{}{
			"MAAS_API_KEY": "plain-text-key",
		},
	}}
	created, err := client.CreateResource(ctx, fakeSecretGVR, "ns", object)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.PatchResource(
		ctx,
		fakeSecretGVR,
		"ns",
		"string-data",
		types.MergePatchType,
		[]byte(`{"metadata":{"resourceVersion":"`+created.GetResourceVersion()+`"},"stringData":null}`),
	); err != nil {
		t.Fatal(err)
	}
	secret, err := client.GetSecret(ctx, "ns", "string-data")
	if err != nil {
		t.Fatal(err)
	}
	if string(secret.Data["MAAS_API_KEY"]) != "plain-text-key" {
		t.Fatalf("normalized Secret data = %q, want original key", secret.Data["MAAS_API_KEY"])
	}
}

func TestK8sClientRejectsInvalidSecretDataWithoutReplacingReadableState(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()
	created, err := client.CreateResource(ctx, fakeSecretGVR, "ns", &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{"name": "secret"},
		"data":     map[string]interface{}{"key": "dmFsaWQ="},
	}})
	if err != nil {
		t.Fatal(err)
	}

	_, err = client.PatchResource(
		ctx,
		fakeSecretGVR,
		"ns",
		"secret",
		types.MergePatchType,
		[]byte(`{"metadata":{"resourceVersion":"`+created.GetResourceVersion()+`"},"data":{"key":"not-base64"}}`),
	)
	if err == nil {
		t.Fatal("invalid Secret data patch unexpectedly succeeded")
	}

	secret, err := client.GetSecret(ctx, "ns", "secret")
	if err != nil {
		t.Fatal(err)
	}
	if string(secret.Data["key"]) != "valid" {
		t.Fatalf("stored Secret data = %q, want original readable value", secret.Data["key"])
	}
}

func TestK8sClientRejectsMalformedSecretDataBeforeStringDataNormalization(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()
	created, err := client.CreateResource(ctx, fakeSecretGVR, "ns", &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{"name": "secret"},
		"data":     map[string]interface{}{"existing": "dmFsaWQ="},
	}})
	if err != nil {
		t.Fatal(err)
	}

	_, err = client.PatchResource(
		ctx,
		fakeSecretGVR,
		"ns",
		"secret",
		types.MergePatchType,
		[]byte(`{"metadata":{"resourceVersion":"`+created.GetResourceVersion()+`"},"data":{"malformed":42},"stringData":{"other":"value"}}`),
	)
	if err == nil {
		t.Fatal("malformed Secret data patch unexpectedly succeeded")
	}

	secret, err := client.GetSecret(ctx, "ns", "secret")
	if err != nil {
		t.Fatal(err)
	}
	if string(secret.Data["existing"]) != "valid" || len(secret.Data) != 1 {
		t.Fatalf("stored Secret data = %#v, want unchanged existing data", secret.Data)
	}
}

func TestK8sClientTypedSecretReadsShareGenericResourceStore(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()
	object := &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": "v1",
		"kind":       "Secret",
		"metadata": map[string]interface{}{
			"name":      "generated-secret",
			"namespace": "ns",
		},
		"type": "Opaque",
		"stringData": map[string]interface{}{
			"MAAS_API_KEY": "plain-text-key",
		},
	}}

	if _, err := client.CreateResource(ctx, fakeSecretGVR, "ns", object); err != nil {
		t.Fatal(err)
	}
	secret, err := client.GetSecret(ctx, "ns", "generated-secret")
	if err != nil {
		t.Fatal(err)
	}
	if string(secret.Data["MAAS_API_KEY"]) != "plain-text-key" {
		t.Fatalf("typed Secret data = %q, want stringData value", secret.Data["MAAS_API_KEY"])
	}

	secrets, err := client.GetSecrets(ctx, "ns")
	if err != nil {
		t.Fatal(err)
	}
	if len(secrets) != 1 || secrets[0].Name != "generated-secret" {
		t.Fatalf("typed Secret list = %#v, want generated Secret", secrets)
	}
	if secrets[0].Type != corev1.SecretTypeOpaque {
		t.Fatalf("typed Secret type = %q, want %q", secrets[0].Type, corev1.SecretTypeOpaque)
	}
}
