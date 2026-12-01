package kubernetes

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"testing"
	"time"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
)

func TestServiceAcquireLeaseCoordinatesOwners(t *testing.T) {
	var (
		mu     sync.Mutex
		lease  *unstructured.Unstructured
		nextRV = 1
	)
	client := &mockClient{
		getResourceFn: func(_ context.Context, gvr schema.GroupVersionResource, namespace, name string) (*unstructured.Unstructured, error) {
			mu.Lock()
			defer mu.Unlock()
			if gvr != leaseGVR || lease == nil {
				return nil, apierrors.NewNotFound(schema.GroupResource{Group: gvr.Group, Resource: gvr.Resource}, name)
			}
			return lease.DeepCopy(), nil
		},
		createResourceFn: func(_ context.Context, gvr schema.GroupVersionResource, namespace string, object *unstructured.Unstructured) (*unstructured.Unstructured, error) {
			mu.Lock()
			defer mu.Unlock()
			if lease != nil {
				return nil, apierrors.NewAlreadyExists(schema.GroupResource{Group: gvr.Group, Resource: gvr.Resource}, object.GetName())
			}
			lease = object.DeepCopy()
			lease.SetNamespace(namespace)
			lease.SetResourceVersion("1")
			return lease.DeepCopy(), nil
		},
		patchResourceFn: func(_ context.Context, gvr schema.GroupVersionResource, _ string, _ string, _ types.PatchType, patchData []byte) (*unstructured.Unstructured, error) {
			mu.Lock()
			defer mu.Unlock()
			var patch map[string]interface{}
			if err := json.Unmarshal(patchData, &patch); err != nil {
				return nil, err
			}
			metadata, _, _ := unstructured.NestedString(patch, "metadata", "resourceVersion")
			if lease == nil || metadata != lease.GetResourceVersion() {
				return nil, apierrors.NewConflict(schema.GroupResource{Group: gvr.Group, Resource: gvr.Resource}, "test-lease", errors.New("stale"))
			}
			spec, _, _ := unstructured.NestedMap(patch, "spec")
			currentSpec, _, _ := unstructured.NestedMap(lease.Object, "spec")
			for key, value := range spec {
				if value == nil {
					delete(currentSpec, key)
					continue
				}
				currentSpec[key] = value
			}
			lease.Object["spec"] = currentSpec
			nextRV++
			lease.SetResourceVersion(string(rune('0' + nextRV)))
			return lease.DeepCopy(), nil
		},
	}
	service := newTestService(client)
	ctx := ctxWithUser("alice")

	first, err := service.AcquireLease(ctx, "my-ns", "test-lease", "first", 90*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	if !first.Healthy() {
		t.Fatal("newly acquired Lease should be healthy")
	}
	_, err = service.AcquireLease(ctx, "my-ns", "test-lease", "second", 90*time.Millisecond)
	if !errors.Is(err, ErrLeaseHeld) {
		t.Fatalf("second owner error = %v, want ErrLeaseHeld", err)
	}
	if err := first.Release(ctx); err != nil {
		t.Fatal(err)
	}
	second, err := service.AcquireLease(ctx, "my-ns", "test-lease", "second", 90*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	if err := second.Release(ctx); err != nil {
		t.Fatal(err)
	}
}

func TestServiceAcquireLeaseUsesOwnershipMetadata(t *testing.T) {
	lease := &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{
			"name":            "test-lease",
			"namespace":       "my-ns",
			"resourceVersion": "1",
		},
		"spec": map[string]interface{}{
			"holderIdentity":       "expired-owner",
			"leaseDurationSeconds": int64(1),
			"renewTime":            metav1.NewTime(time.Now().Add(-time.Minute)).Format(time.RFC3339Nano),
		},
	}}
	client := &mockClient{
		getResourceFn: func(context.Context, schema.GroupVersionResource, string, string) (*unstructured.Unstructured, error) {
			return lease.DeepCopy(), nil
		},
		patchResourceFn: func(context.Context, schema.GroupVersionResource, string, string, types.PatchType, []byte) (*unstructured.Unstructured, error) {
			return &unstructured.Unstructured{Object: map[string]interface{}{
				"metadata": map[string]interface{}{"resourceVersion": "2"},
			}}, nil
		},
	}
	handle, err := newTestService(client).AcquireLease(
		ctxWithUser("alice"),
		"my-ns",
		"test-lease",
		"new-owner",
		time.Second,
	)
	if err != nil {
		t.Fatal(err)
	}
	if err := handle.Release(context.Background()); err != nil {
		t.Fatal(err)
	}
}

func TestLeaseHandleReportsExpiredRenewalAsUnhealthy(t *testing.T) {
	handle := &LeaseHandle{
		duration:    time.Second,
		lastRenewal: time.Now().Add(-2 * time.Second),
		lost:        make(chan struct{}),
	}
	if handle.Healthy() {
		t.Fatal("expected an expired Lease renewal to be unhealthy")
	}
}
