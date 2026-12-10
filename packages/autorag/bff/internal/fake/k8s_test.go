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

func TestK8sClientPersistsGenericResources(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()
	gvr := schema.GroupVersionResource{Version: "v1", Resource: "configmaps"}
	object := &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{
			"name":      "autorag-maas-resource",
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
		[]byte(`{"metadata":{"resourceVersion":"`+resourceVersion+`","annotations":{"marker":"present"}}}`),
	)
	if err != nil {
		t.Fatal(err)
	}
	if patched.GetAnnotations()["marker"] != "present" {
		t.Fatalf("patch did not persist annotation: %+v", patched.GetAnnotations())
	}
	stored, err := client.GetResource(ctx, gvr, "ns", object.GetName())
	if err != nil {
		t.Fatal(err)
	}
	if stored.GetAnnotations()["marker"] != "present" {
		t.Fatalf("stored patch annotation = %+v, want present", stored.GetAnnotations())
	}
}

func TestK8sClientRejectsStaleResourceVersionPatches(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()
	gvr := schema.GroupVersionResource{Version: "v1", Resource: "configmaps"}
	object := &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{"name": "config", "namespace": "ns"},
		"data":     map[string]interface{}{"value": "initial"},
	}}

	created, err := client.CreateResource(ctx, gvr, "ns", object)
	if err != nil {
		t.Fatal(err)
	}
	updated, err := client.PatchResource(
		ctx,
		gvr,
		"ns",
		"config",
		types.MergePatchType,
		[]byte(`{"metadata":{"resourceVersion":"`+created.GetResourceVersion()+`"},"data":{"value":"updated"}}`),
	)
	if err != nil {
		t.Fatal(err)
	}

	_, err = client.PatchResource(
		ctx,
		gvr,
		"ns",
		"config",
		types.MergePatchType,
		[]byte(`{"metadata":{"resourceVersion":"`+created.GetResourceVersion()+`"},"data":{"value":"stale"}}`),
	)
	if !apierrors.IsConflict(err) {
		t.Fatalf("stale patch error = %v, want Conflict", err)
	}
	stored, err := client.GetResource(ctx, gvr, "ns", "config")
	if err != nil {
		t.Fatal(err)
	}
	if value, _, _ := unstructured.NestedString(stored.Object, "data", "value"); value != "updated" {
		t.Fatalf("stored value = %q, want successful patch value", value)
	}
	if stored.GetResourceVersion() != updated.GetResourceVersion() {
		t.Fatalf("stored resourceVersion = %q, want %q", stored.GetResourceVersion(), updated.GetResourceVersion())
	}
}

func TestK8sClientRejectsNumericResourceVersionPreconditions(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()
	gvr := schema.GroupVersionResource{Version: "v1", Resource: "configmaps"}
	object := &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{"name": "config", "namespace": "ns"},
		"data":     map[string]interface{}{"value": "initial"},
	}}

	_, err := client.CreateResource(ctx, gvr, "ns", object)
	if err != nil {
		t.Fatal(err)
	}

	_, err = client.PatchResource(
		ctx,
		gvr,
		"ns",
		"config",
		types.MergePatchType,
		[]byte(`{"metadata":{"resourceVersion":12},"data":{"value":"unsafe"}}`),
	)
	if err == nil {
		t.Fatal("numeric resourceVersion precondition unexpectedly succeeded")
	}

	stored, err := client.GetResource(ctx, gvr, "ns", "config")
	if err != nil {
		t.Fatal(err)
	}
	if value, _, _ := unstructured.NestedString(stored.Object, "data", "value"); value != "initial" {
		t.Fatalf("stored value = %q, want initial", value)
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
}

func TestK8sClientFixtureSecretsShareIdentity(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()

	fixture := &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{"name": "maas", "namespace": "my-project"},
	}}
	if _, err := client.CreateResource(ctx, fakeSecretGVR, "my-project", fixture); !apierrors.IsAlreadyExists(err) {
		t.Fatalf("fixture Secret create error = %v, want AlreadyExists", err)
	}
	if _, err := client.GetSecret(ctx, "my-project", "maas"); err != nil {
		t.Fatalf("fixture Secret error = %v, want success", err)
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

func TestK8sClientRejectsInvalidBase64BeforeStringDataOverride(t *testing.T) {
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
		[]byte(`{"metadata":{"resourceVersion":"`+created.GetResourceVersion()+`"},"data":{"key":"not-base64"},"stringData":{"key":"replacement"}}`),
	)
	if err == nil {
		t.Fatal("invalid base64 patch unexpectedly succeeded")
	}

	secret, err := client.GetSecret(ctx, "ns", "secret")
	if err != nil {
		t.Fatal(err)
	}
	if string(secret.Data["key"]) != "valid" {
		t.Fatalf("stored Secret data = %q, want original readable value", secret.Data["key"])
	}
}

func TestK8sClientPreservesNestedResourceVersionAndRejectsIdentityChanges(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()
	gvr := schema.GroupVersionResource{Version: "v1", Resource: "configmaps"}
	object := &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{"name": "config", "namespace": "ns"},
		"spec": map[string]interface{}{
			"metadata": map[string]interface{}{"resourceVersion": "application-value"},
		},
	}}
	created, err := client.CreateResource(ctx, gvr, "ns", object)
	if err != nil {
		t.Fatal(err)
	}

	patched, err := client.PatchResource(
		ctx,
		gvr,
		"ns",
		"config",
		types.MergePatchType,
		[]byte(`{"metadata":{"resourceVersion":"`+created.GetResourceVersion()+`"},"spec":{"metadata":{"resourceVersion":"updated-value"}}}`),
	)
	if err != nil {
		t.Fatal(err)
	}
	nested, found, err := unstructured.NestedString(
		patched.Object,
		"spec",
		"metadata",
		"resourceVersion",
	)
	if err != nil || !found || nested != "updated-value" {
		t.Fatalf("nested resourceVersion = %q, found=%v, err=%v", nested, found, err)
	}

	_, err = client.PatchResource(
		ctx,
		gvr,
		"ns",
		"config",
		types.MergePatchType,
		[]byte(`{"metadata":{"resourceVersion":"`+patched.GetResourceVersion()+`","name":"renamed"}}`),
	)
	if err == nil {
		t.Fatal("identity-changing patch unexpectedly succeeded")
	}
}

func TestK8sClientPreservesIntegerTypesInMergePatches(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()
	gvr := schema.GroupVersionResource{Version: "v1", Resource: "configmaps"}
	created, err := client.CreateResource(ctx, gvr, "ns", &unstructured.Unstructured{
		Object: map[string]interface{}{
			"metadata": map[string]interface{}{"name": "config"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	patched, err := client.PatchResource(
		ctx,
		gvr,
		"ns",
		"config",
		types.MergePatchType,
		[]byte(`{"metadata":{"resourceVersion":"`+created.GetResourceVersion()+`"},"spec":{"count":9007199254740993}}`),
	)
	if err != nil {
		t.Fatal(err)
	}
	count, found, err := unstructured.NestedInt64(patched.Object, "spec", "count")
	if err != nil || !found || count != 9007199254740993 {
		t.Fatalf("patched integer = %d, found=%v, err=%v", count, found, err)
	}
}

func TestK8sClientUsesOneBackingStoreForDSPA(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()
	gvr := schema.GroupVersionResource{
		Group: "opendatahub.io", Version: "v1alpha1", Resource: "datasciencepipelinesapplications",
	}

	list, err := client.ListResources(ctx, gvr, "my-project")
	if err != nil {
		t.Fatal(err)
	}
	if len(list.Items) != 1 || list.Items[0].GetName() != "dspa" {
		t.Fatalf("DSPA list = %#v, want dspa", list.Items)
	}
	if _, err := client.CreateResource(ctx, gvr, "my-project", &unstructured.Unstructured{
		Object: map[string]interface{}{"metadata": map[string]interface{}{"name": "dspa"}},
	}); !apierrors.IsAlreadyExists(err) {
		t.Fatalf("DSPA create error = %v, want AlreadyExists", err)
	}
}

func TestK8sClientPatchesFixtureDSPAWithoutPriorLookup(t *testing.T) {
	client := &K8sClient{}
	ctx := context.Background()
	gvr := schema.GroupVersionResource{
		Group: "opendatahub.io", Version: "v1alpha1", Resource: "datasciencepipelinesapplications",
	}

	patched, err := client.PatchResource(
		ctx,
		gvr,
		"my-project",
		"dspa",
		types.MergePatchType,
		[]byte(`{"spec":{"apiServer":{"managedPipelines":{"enabled":false}}}}`),
	)
	if err != nil {
		t.Fatal(err)
	}
	enabled, found, err := unstructured.NestedBool(
		patched.Object,
		"spec",
		"apiServer",
		"managedPipelines",
		"enabled",
	)
	if err != nil || !found || enabled {
		t.Fatalf("patched DSPA managedPipelines.enabled = %v, found=%v, err=%v; want false", enabled, found, err)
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
