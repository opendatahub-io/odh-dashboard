package kubernetes

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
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
	t.Cleanup(func() {
		_ = first.Release(ctx)
	})
	if !first.Healthy() {
		t.Fatal("newly acquired Lease should be healthy")
	}
	unexpectedSecond, err := service.AcquireLease(ctx, "my-ns", "test-lease", "second", 90*time.Millisecond)
	if unexpectedSecond != nil {
		t.Cleanup(func() {
			_ = unexpectedSecond.Release(ctx)
		})
	}
	if !errors.Is(err, ErrLeaseHeld) {
		t.Fatalf("second owner error = %v, want ErrLeaseHeld", err)
	}
	if err := first.Release(ctx); err != nil {
		t.Fatal(err)
	}
	if first.Healthy() {
		t.Fatal("released Lease handle should be unhealthy")
	}
	second, err := service.AcquireLease(ctx, "my-ns", "test-lease", "second", 90*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	if err := second.Release(ctx); err != nil {
		t.Fatal(err)
	}
}

func TestServiceAcquireLeaseRetriesWhenCompetingLeaseDisappears(t *testing.T) {
	var (
		mu          sync.Mutex
		getCalls    int
		createCalls int
	)
	lease := &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{"name": "test-lease", "namespace": "my-ns"},
		"spec":     map[string]interface{}{"holderIdentity": "new-owner"},
	}}
	client := &mockClient{
		getResourceFn: func(_ context.Context, gvr schema.GroupVersionResource, _, name string) (*unstructured.Unstructured, error) {
			mu.Lock()
			defer mu.Unlock()
			getCalls++
			if getCalls <= 3 {
				return nil, apierrors.NewNotFound(schema.GroupResource{Group: gvr.Group, Resource: gvr.Resource}, name)
			}
			return lease.DeepCopy(), nil
		},
		createResourceFn: func(_ context.Context, gvr schema.GroupVersionResource, namespace string, object *unstructured.Unstructured) (*unstructured.Unstructured, error) {
			mu.Lock()
			defer mu.Unlock()
			createCalls++
			if createCalls == 1 {
				return nil, apierrors.NewAlreadyExists(schema.GroupResource{Group: gvr.Group, Resource: gvr.Resource}, object.GetName())
			}
			created := object.DeepCopy()
			created.SetNamespace(namespace)
			created.SetResourceVersion("1")
			return created, nil
		},
	}

	handle, err := newTestService(client).AcquireLease(
		ctxWithUser("alice"),
		"my-ns",
		"test-lease",
		"owner",
		time.Second,
	)
	if err != nil {
		t.Fatalf("AcquireLease() error = %v, want retry after disappearance", err)
	}
	if err := handle.Release(context.Background()); err != nil {
		t.Fatal(err)
	}
}

func TestServiceAcquireLeaseUsesOwnershipMetadata(t *testing.T) {
	var mu sync.Mutex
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
			mu.Lock()
			defer mu.Unlock()
			return lease.DeepCopy(), nil
		},
		patchResourceFn: func(_ context.Context, _ schema.GroupVersionResource, _, _ string, _ types.PatchType, patchData []byte) (*unstructured.Unstructured, error) {
			mu.Lock()
			defer mu.Unlock()
			var patch map[string]interface{}
			if err := json.Unmarshal(patchData, &patch); err != nil {
				return nil, err
			}
			applyTestMergePatch(lease.Object, patch)
			lease.SetResourceVersion("2")
			return &unstructured.Unstructured{Object: map[string]interface{}{
				"metadata": map[string]interface{}{"resourceVersion": "2"},
			}}, nil
		},
	}
	service := newTestService(client)
	service.leaseObservations = map[string]leaseObservation{
		"my-ns/test-lease": {
			resourceVersion: "1",
			holder:          "expired-owner",
			observedAt:      time.Now().Add(-time.Minute),
		},
	}
	handle, err := service.AcquireLease(
		ctxWithUser("alice"),
		"my-ns",
		"test-lease",
		"new-owner",
		time.Second,
	)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = handle.Release(context.Background())
	})
	mu.Lock()
	currentHolder, _, _ := unstructured.NestedString(lease.Object, "spec", "holderIdentity")
	mu.Unlock()
	if currentHolder != handle.holder {
		t.Fatalf("stored holder = %q, want %q", currentHolder, handle.holder)
	}
	if err := handle.Release(context.Background()); err != nil {
		t.Fatal(err)
	}
}

func TestLeaseObservationCacheIsBounded(t *testing.T) {
	service := newTestService(&mockClient{})
	baseTime := time.Now()
	for index := 0; index <= maxLeaseObservations; index++ {
		lease := &unstructured.Unstructured{Object: map[string]interface{}{
			"metadata": map[string]interface{}{
				"resourceVersion": fmt.Sprintf("%d", index),
			},
			"spec": map[string]interface{}{
				"holderIdentity":       "other-owner",
				"leaseDurationSeconds": int64(60),
			},
		}}
		if !service.leaseIsHeldByAnother(
			"my-ns",
			fmt.Sprintf("lease-%d", index),
			lease,
			"current-owner",
			baseTime.Add(time.Duration(index)*time.Millisecond),
		) {
			t.Fatalf("first observation for lease-%d should remain held", index)
		}
	}
	if len(service.leaseObservations) != maxLeaseObservations {
		t.Fatalf("observation cache size = %d, want %d", len(service.leaseObservations), maxLeaseObservations)
	}
	if _, found := service.leaseObservations["my-ns/lease-0"]; found {
		t.Fatal("oldest observation was not evicted")
	}
}

func TestLeaseObservationWaitsForLocalIntervalInsteadOfServerClock(t *testing.T) {
	service := newTestService(&mockClient{})
	lease := &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{
			"name":            "test-lease",
			"namespace":       "my-ns",
			"resourceVersion": "1",
		},
		"spec": map[string]interface{}{
			"holderIdentity":       "remote-owner",
			"leaseDurationSeconds": int64(3),
			"renewTime":            time.Now().Add(-time.Hour).UTC().Format(time.RFC3339Nano),
		},
	}}
	now := time.Now()
	if !service.leaseIsHeldByAnother("my-ns", "test-lease", lease, "new-owner", now) {
		t.Fatal("first observation must conservatively treat the Lease as held")
	}
	if service.leaseIsHeldByAnother("my-ns", "test-lease", lease, "new-owner", now.Add(2*time.Second)) == false {
		t.Fatal("Lease should remain held before the local observation interval expires")
	}
	if service.leaseIsHeldByAnother("my-ns", "test-lease", lease, "new-owner", now.Add(4*time.Second)) {
		t.Fatal("Lease should become acquirable after the unchanged local observation interval")
	}
	if service.leaseIsHeldByAnother("my-ns", "test-lease", lease, "new-owner", now.Add(5*time.Second)) {
		t.Fatal("failed takeover must not restart the local observation interval")
	}
}

func TestLeaseRenewRetriesTransientReadFailure(t *testing.T) {
	var (
		mu       sync.Mutex
		getCalls int
		patched  = make(chan struct{}, 1)
	)
	lease := &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{
			"name":            "test-lease",
			"namespace":       "my-ns",
			"resourceVersion": "1",
		},
		"spec": map[string]interface{}{
			"holderIdentity":       "holder",
			"leaseDurationSeconds": int64(3),
			"acquireTime":          "2026-12-04T16:00:00.000000Z",
		},
	}}
	var notifyOnce sync.Once
	client := &mockClient{
		getResourceFn: func(context.Context, schema.GroupVersionResource, string, string) (*unstructured.Unstructured, error) {
			mu.Lock()
			getCalls++
			call := getCalls
			mu.Unlock()
			if call == 1 {
				return nil, errors.New("transient read failure")
			}
			return lease.DeepCopy(), nil
		},
		patchResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_,
			_ string,
			_ types.PatchType,
			patchData []byte,
		) (*unstructured.Unstructured, error) {
			var patch map[string]interface{}
			if err := json.Unmarshal(patchData, &patch); err != nil {
				return nil, err
			}
			acquireTime, _, _ := unstructured.NestedString(patch, "spec", "acquireTime")
			if acquireTime != "2026-12-04T16:00:00.000000Z" {
				t.Errorf("renewal acquireTime = %q, want original timestamp", acquireTime)
			}
			notifyOnce.Do(func() {
				select {
				case patched <- struct{}{}:
				default:
				}
			})
			return lease.DeepCopy(), nil
		},
	}
	service := newTestService(client)
	handle := &LeaseHandle{
		service:        service,
		namespace:      "my-ns",
		name:           "test-lease",
		holder:         "holder",
		duration:       3 * time.Second,
		renewalContext: context.Background(),
		stopRenewal:    make(chan struct{}),
		renewalStopped: make(chan struct{}),
		lastRenewal:    time.Now().Add(-2400 * time.Millisecond),
		lost:           make(chan struct{}),
	}
	var stopOnce sync.Once
	stopRenewal := func() {
		stopOnce.Do(func() {
			close(handle.stopRenewal)
		})
		<-handle.renewalStopped
	}
	t.Cleanup(stopRenewal)
	go handle.renew()
	select {
	case <-patched:
	case <-time.After(1500 * time.Millisecond):
		t.Fatal("Lease renewal did not retry after a transient read failure")
	}
	select {
	case <-handle.lost:
		t.Fatal("Lease should remain healthy after a transient read failure")
	default:
	}
	stopRenewal()
}

func TestLeaseReleaseRetriesTransientReadFailure(t *testing.T) {
	var (
		mu       sync.Mutex
		getCalls int
		patch    []byte
	)
	lease := &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{
			"name":            "test-lease",
			"namespace":       "my-ns",
			"resourceVersion": "1",
		},
		"spec": map[string]interface{}{
			"holderIdentity": "holder",
		},
	}}
	client := &mockClient{
		getResourceFn: func(context.Context, schema.GroupVersionResource, string, string) (*unstructured.Unstructured, error) {
			mu.Lock()
			getCalls++
			call := getCalls
			mu.Unlock()
			if call == 1 {
				return nil, errors.New("transient read failure")
			}
			return lease.DeepCopy(), nil
		},
		patchResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_,
			_ string,
			_ types.PatchType,
			patchData []byte,
		) (*unstructured.Unstructured, error) {
			patch = append([]byte(nil), patchData...)
			return lease.DeepCopy(), nil
		},
	}
	service := newTestService(client)
	handle := &LeaseHandle{
		service:        service,
		namespace:      "my-ns",
		name:           "test-lease",
		holder:         "holder",
		stopRenewal:    make(chan struct{}),
		renewalStopped: make(chan struct{}),
		lost:           make(chan struct{}),
	}
	close(handle.renewalStopped)

	if err := handle.Release(context.Background()); err != nil {
		t.Fatalf("Release() error = %v", err)
	}
	mu.Lock()
	defer mu.Unlock()
	if getCalls != 2 {
		t.Fatalf("Lease reads = %d, want 2 after transient failure", getCalls)
	}
	var patchObject map[string]interface{}
	if err := json.Unmarshal(patch, &patchObject); err != nil {
		t.Fatal(err)
	}
	metadata, ok := patchObject["metadata"].(map[string]interface{})
	if !ok || metadata["resourceVersion"] != "1" {
		t.Fatalf("release resourceVersion = %v, want 1", patchObject["metadata"])
	}
	spec, ok := patchObject["spec"].(map[string]interface{})
	if !ok {
		t.Fatalf("release patch spec = %v, want map", patchObject["spec"])
	}
	for _, field := range []string{"holderIdentity", "acquireTime", "renewTime"} {
		if value, found := spec[field]; !found || value != nil {
			t.Fatalf("release patch %s = %v, want explicit null", field, value)
		}
	}
}

func TestLeaseReleaseTreatsMissingOrSuccessorLeaseAsReleased(t *testing.T) {
	tests := []struct {
		name string
		get  func(context.Context, schema.GroupVersionResource, string, string) (*unstructured.Unstructured, error)
	}{
		{
			name: "missing",
			get: func(context.Context, schema.GroupVersionResource, string, string) (*unstructured.Unstructured, error) {
				return nil, ErrNotFound
			},
		},
		{
			name: "successor",
			get: func(context.Context, schema.GroupVersionResource, string, string) (*unstructured.Unstructured, error) {
				return &unstructured.Unstructured{Object: map[string]interface{}{
					"metadata": map[string]interface{}{"resourceVersion": "2"},
					"spec":     map[string]interface{}{"holderIdentity": "successor"},
				}}, nil
			},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			service := newTestService(&mockClient{
				getResourceFn: test.get,
				patchResourceFn: func(context.Context, schema.GroupVersionResource, string, string, types.PatchType, []byte) (*unstructured.Unstructured, error) {
					t.Fatal("Release unexpectedly patched a missing or successor Lease")
					return nil, nil
				},
			})
			handle := &LeaseHandle{
				service:        service,
				namespace:      "my-ns",
				name:           "test-lease",
				holder:         "holder",
				stopRenewal:    make(chan struct{}),
				renewalStopped: make(chan struct{}),
				lost:           make(chan struct{}),
			}
			close(handle.renewalStopped)

			if err := handle.Release(context.Background()); err != nil {
				t.Fatalf("Release() error = %v, want nil", err)
			}
		})
	}
}

func TestLeaseReleaseCancelsInFlightRenewal(t *testing.T) {
	var (
		mu       sync.Mutex
		getCalls int
	)
	renewalStarted := make(chan struct{})
	renewalCanceled := make(chan struct{})
	renewalContext, cancelRenewal := context.WithCancel(context.Background())
	client := &mockClient{
		getResourceFn: func(ctx context.Context, _ schema.GroupVersionResource, _, _ string) (*unstructured.Unstructured, error) {
			mu.Lock()
			getCalls++
			call := getCalls
			mu.Unlock()
			if call == 1 {
				close(renewalStarted)
				<-ctx.Done()
				close(renewalCanceled)
				return nil, ctx.Err()
			}
			return nil, ErrNotFound
		},
	}
	service := newTestService(client)
	handle := &LeaseHandle{
		service:        service,
		namespace:      "my-ns",
		name:           "test-lease",
		holder:         "holder",
		duration:       time.Second,
		renewalContext: renewalContext,
		cancelRenewal:  cancelRenewal,
		stopRenewal:    make(chan struct{}),
		renewalStopped: make(chan struct{}),
		lost:           make(chan struct{}),
	}
	go func() {
		_, _ = handle.tryRenewal(time.Now(), time.Now().Add(time.Minute))
		close(handle.renewalStopped)
	}()
	<-renewalStarted

	releaseErr := make(chan error, 1)
	go func() {
		releaseErr <- handle.Release(context.Background())
	}()
	select {
	case <-renewalCanceled:
	case <-time.After(time.Second):
		t.Fatal("Release did not cancel the in-flight renewal")
	}
	if err := <-releaseErr; err != nil {
		t.Fatalf("Release() error = %v", err)
	}
}

func applyTestMergePatch(target, patch map[string]interface{}) {
	for key, value := range patch {
		if value == nil {
			delete(target, key)
			continue
		}
		patchMap, ok := value.(map[string]interface{})
		if !ok {
			target[key] = value
			continue
		}
		targetMap, _ := target[key].(map[string]interface{})
		if targetMap == nil {
			targetMap = make(map[string]interface{})
		}
		applyTestMergePatch(targetMap, patchMap)
		target[key] = targetMap
	}
}

func TestLeaseObjectUsesKubernetesMicroTime(t *testing.T) {
	now := time.Date(2026, time.December, 3, 12, 0, 0, 123456789, time.UTC)
	object := leaseObject("test-lease", "my-ns", "holder", time.Minute, now)

	for _, field := range []string{"acquireTime", "renewTime"} {
		value, found, err := unstructured.NestedString(object.Object, "spec", field)
		if err != nil || !found {
			t.Fatalf("%s not found: value=%q found=%v err=%v", field, value, found, err)
		}
		if _, err := time.Parse(metav1.RFC3339Micro, value); err != nil {
			t.Fatalf("%s = %q is not Kubernetes MicroTime: %v", field, value, err)
		}
	}
}

func TestLeaseDurationIsNormalizedBeforePersistence(t *testing.T) {
	object := leaseObject(
		"test-lease",
		"my-ns",
		"holder",
		3900*time.Millisecond,
		time.Now(),
	)
	seconds, found, err := unstructured.NestedInt64(object.Object, "spec", "leaseDurationSeconds")
	if err != nil || !found {
		t.Fatalf("lease duration not found: value=%d found=%v err=%v", seconds, found, err)
	}
	if seconds != 3 {
		t.Fatalf("lease duration = %d, want 3 seconds", seconds)
	}
}

func TestServiceAcquireLeaseHonorsCanceledContext(t *testing.T) {
	ctx, cancel := context.WithCancel(ctxWithUser("alice"))
	cancel()
	client := &mockClient{
		getResourceFn: func(ctx context.Context, _ schema.GroupVersionResource, _, _ string) (*unstructured.Unstructured, error) {
			return nil, ctx.Err()
		},
	}

	_, err := newTestService(client).AcquireLease(ctx, "my-ns", "test-lease", "holder", time.Minute)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("AcquireLease() error = %v, want context.Canceled", err)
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
