package fake

import (
	"context"
	"testing"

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
