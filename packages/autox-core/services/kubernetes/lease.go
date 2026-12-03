package kubernetes

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
)

var (
	// ErrLeaseHeld means another holder currently owns a namespaced Lease.
	ErrLeaseHeld = errors.New("lease is held by another owner")
)

var leaseGVR = schema.GroupVersionResource{
	Group:    "coordination.k8s.io",
	Version:  "v1",
	Resource: "leases",
}

const (
	defaultLeaseDuration  = 2 * time.Minute
	minimumLeaseDuration  = 3 * time.Second
	leaseOperationTimeout = 10 * time.Second
)

// LeaseCoordinator is an optional capability implemented by the concrete
// Kubernetes service. It is intentionally not part of Service so existing
// downstream test doubles and consumers do not need to implement distributed
// coordination when they do not use it.
type LeaseCoordinator interface {
	AcquireLease(
		context.Context,
		string,
		string,
		string,
		time.Duration,
	) (*LeaseHandle, error)
}

// LeaseHandle owns a namespaced Kubernetes Lease until Release is called.
// Renewals are performed in the background so a pipeline submission that takes
// longer than one lease period cannot silently lose its coordination lock.
type LeaseHandle struct {
	service        *service
	namespace      string
	name           string
	holder         string
	duration       time.Duration
	renewalContext context.Context
	stopRenewal    chan struct{}
	renewalStopped chan struct{}
	releaseOnce    sync.Once
	releaseErr     error
	statusMu       sync.RWMutex
	lastRenewal    time.Time
	lost           chan struct{}
	lostOnce       sync.Once
}

// AcquireLease acquires a Kubernetes Lease through the concrete service.
func (s *service) AcquireLease(
	ctx context.Context,
	namespace,
	name,
	holder string,
	duration time.Duration,
) (*LeaseHandle, error) {
	if err := ValidateNamespaceName(namespace); err != nil {
		return nil, err
	}
	if err := ValidateResourceName("lease", name); err != nil {
		return nil, err
	}
	if holder == "" {
		return nil, fmt.Errorf("%w: lease holder must not be empty", ErrInvalid)
	}
	if duration <= 0 {
		duration = defaultLeaseDuration
	}
	if duration < minimumLeaseDuration {
		duration = minimumLeaseDuration
	}
	duration = normalizeLeaseDuration(duration)

	renewalContext := context.WithoutCancel(ctx)
	acquireContext, cancel := context.WithTimeout(ctx, leaseOperationTimeout)
	defer cancel()
	acquiredAt, err := s.acquireLeaseResource(acquireContext, namespace, name, holder, duration)
	if err != nil {
		return nil, err
	}

	handle := &LeaseHandle{
		service:        s,
		namespace:      namespace,
		name:           name,
		holder:         holder,
		duration:       duration,
		renewalContext: renewalContext,
		stopRenewal:    make(chan struct{}),
		renewalStopped: make(chan struct{}),
		lastRenewal:    acquiredAt,
		lost:           make(chan struct{}),
	}
	go handle.renew()
	return handle, nil
}

func (s *service) acquireLeaseResource(
	ctx context.Context,
	namespace,
	name,
	holder string,
	duration time.Duration,
) (time.Time, error) {
	var (
		lastErr  error
		lastTime time.Time
	)
	for attempt := 0; attempt < 3; attempt++ {
		lastTime, lastErr = s.acquireLeaseResourceOnce(ctx, namespace, name, holder, duration)
		if !errors.Is(lastErr, ErrConflict) || attempt == 2 {
			return lastTime, lastErr
		}
		select {
		case <-ctx.Done():
			return time.Time{}, ctx.Err()
		case <-time.After(10 * time.Millisecond):
		}
	}
	return lastTime, lastErr
}

func (s *service) acquireLeaseResourceOnce(
	ctx context.Context,
	namespace,
	name,
	holder string,
	duration time.Duration,
) (time.Time, error) {
	current, err := s.GetResource(ctx, leaseGVR, namespace, name)
	if err != nil && !errors.Is(err, ErrNotFound) {
		return time.Time{}, err
	}
	now := time.Now().UTC()
	if current == nil || errors.Is(err, ErrNotFound) {
		_, createErr := s.CreateResource(ctx, leaseGVR, namespace, leaseObject(name, namespace, holder, duration, now))
		if createErr == nil {
			return now, nil
		}
		if !errors.Is(createErr, ErrConflict) && !apierrors.IsAlreadyExists(createErr) {
			return time.Time{}, createErr
		}
		current, err = s.GetResource(ctx, leaseGVR, namespace, name)
		if err != nil {
			return time.Time{}, err
		}
	}

	if current == nil {
		return time.Time{}, fmt.Errorf("%w: Lease %q could not be read after creation conflict", ErrConflict, name)
	}
	if leaseIsHeldByAnother(current, holder, now) {
		return time.Time{}, ErrLeaseHeld
	}
	if err := s.patchLease(ctx, current, holder, duration, now); err != nil {
		return time.Time{}, err
	}
	return now, nil
}

func normalizeLeaseDuration(duration time.Duration) time.Duration {
	seconds := duration / time.Second
	if seconds < 1 {
		seconds = 1
	}
	return time.Duration(seconds) * time.Second
}

func leaseObject(
	name,
	namespace,
	holder string,
	duration time.Duration,
	now time.Time,
) *unstructured.Unstructured {
	seconds := int64(normalizeLeaseDuration(duration) / time.Second)
	return &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": "coordination.k8s.io/v1",
		"kind":       "Lease",
		"metadata": map[string]interface{}{
			"name":      name,
			"namespace": namespace,
		},
		"spec": map[string]interface{}{
			"holderIdentity":       holder,
			"leaseDurationSeconds": seconds,
			"acquireTime":          now.UTC().Format(metav1.RFC3339Micro),
			"renewTime":            now.UTC().Format(metav1.RFC3339Micro),
		},
	}}
}

func leaseIsHeldByAnother(lease *unstructured.Unstructured, holder string, now time.Time) bool {
	currentHolder, _, _ := unstructured.NestedString(lease.Object, "spec", "holderIdentity")
	if currentHolder == "" || currentHolder == holder {
		return false
	}
	durationSeconds, found, _ := unstructured.NestedInt64(lease.Object, "spec", "leaseDurationSeconds")
	if !found {
		rawDuration, rawFound, _ := unstructured.NestedFloat64(lease.Object, "spec", "leaseDurationSeconds")
		if rawFound {
			durationSeconds = int64(rawDuration)
			found = true
		}
	}
	if !found || durationSeconds <= 0 {
		durationSeconds = int64(defaultLeaseDuration / time.Second)
	}
	renewTime := leaseTime(lease, "renewTime")
	if renewTime.IsZero() {
		renewTime = leaseTime(lease, "acquireTime")
	}
	return !renewTime.IsZero() && now.Before(renewTime.Add(time.Duration(durationSeconds)*time.Second))
}

func leaseTime(lease *unstructured.Unstructured, field string) time.Time {
	value, found, _ := unstructured.NestedString(lease.Object, "spec", field)
	if !found || value == "" {
		return time.Time{}
	}
	parsed, err := time.Parse(time.RFC3339Nano, value)
	if err != nil {
		return time.Time{}
	}
	return parsed
}

func (s *service) patchLease(
	ctx context.Context,
	lease *unstructured.Unstructured,
	holder string,
	duration time.Duration,
	now time.Time,
) error {
	seconds := int64(normalizeLeaseDuration(duration) / time.Second)
	patch, err := json.Marshal(map[string]interface{}{
		"spec": map[string]interface{}{
			"holderIdentity":       holder,
			"leaseDurationSeconds": seconds,
			"acquireTime":          now.UTC().Format(metav1.RFC3339Micro),
			"renewTime":            now.UTC().Format(metav1.RFC3339Micro),
		},
		"metadata": map[string]interface{}{
			"resourceVersion": lease.GetResourceVersion(),
		},
	})
	if err != nil {
		return err
	}
	_, err = s.PatchResource(
		ctx,
		leaseGVR,
		lease.GetNamespace(),
		lease.GetName(),
		types.MergePatchType,
		patch,
	)
	return err
}

func (h *LeaseHandle) renew() {
	ticker := time.NewTicker(h.duration / 3)
	defer ticker.Stop()
	defer close(h.renewalStopped)
	for {
		select {
		case <-ticker.C:
			h.statusMu.Lock()
			select {
			case <-h.lost:
				h.statusMu.Unlock()
				return
			default:
			}
			if time.Since(h.lastRenewal) >= h.duration {
				h.statusMu.Unlock()
				h.markLost()
				return
			}
			callContext, cancel := context.WithTimeout(h.renewalContext, leaseOperationTimeout)
			current, err := h.service.GetResource(callContext, leaseGVR, h.namespace, h.name)
			cancel()
			if err != nil {
				h.statusMu.Unlock()
				h.markLost()
				return
			}
			if current == nil {
				h.statusMu.Unlock()
				h.markLost()
				return
			}
			holder, _, _ := unstructured.NestedString(current.Object, "spec", "holderIdentity")
			if holder != h.holder {
				h.statusMu.Unlock()
				h.markLost()
				return
			}
			renewalTime := time.Now().UTC()
			callContext, cancel = context.WithTimeout(h.renewalContext, leaseOperationTimeout)
			err = h.service.patchLease(
				callContext,
				current,
				h.holder,
				h.duration,
				renewalTime,
			)
			cancel()
			if err != nil {
				h.statusMu.Unlock()
				h.markLost()
				return
			}
			h.lastRenewal = renewalTime
			h.statusMu.Unlock()
		case <-h.stopRenewal:
			return
		}
	}
}

func (h *LeaseHandle) markLostIfExpired() {
	h.statusMu.Lock()
	defer h.statusMu.Unlock()
	expired := time.Since(h.lastRenewal) >= h.duration
	if expired {
		h.markLost()
	}
}

func (h *LeaseHandle) markLost() {
	h.lostOnce.Do(func() {
		close(h.lost)
	})
}

// Healthy reports whether this holder has been able to maintain ownership.
// Callers must stop mutating protected resources after it becomes false.
func (h *LeaseHandle) Healthy() bool {
	select {
	case <-h.lost:
		return false
	default:
	}
	h.markLostIfExpired()
	select {
	case <-h.lost:
		return false
	default:
		return true
	}
}

// Release relinquishes the Lease only if it is still owned by this holder.
// A resource-version precondition prevents an old request from clearing a
// Lease that a later request acquired after the original holder expired.
func (h *LeaseHandle) Release(ctx context.Context) error {
	h.releaseOnce.Do(func() {
		h.markLost()
		close(h.stopRenewal)
		<-h.renewalStopped
		releaseContext, cancel := context.WithTimeout(
			context.WithoutCancel(ctx),
			leaseOperationTimeout,
		)
		defer cancel()
		current, err := h.service.GetResource(releaseContext, leaseGVR, h.namespace, h.name)
		if err != nil {
			h.releaseErr = err
			return
		}
		if current == nil {
			return
		}
		holder, _, _ := unstructured.NestedString(current.Object, "spec", "holderIdentity")
		if holder != h.holder {
			return
		}
		patch, patchErr := json.Marshal(map[string]interface{}{
			"metadata": map[string]interface{}{
				"resourceVersion": current.GetResourceVersion(),
			},
			"spec": map[string]interface{}{
				"holderIdentity": nil,
				"acquireTime":    nil,
				"renewTime":      nil,
			},
		})
		if patchErr != nil {
			h.releaseErr = patchErr
			return
		}
		_, h.releaseErr = h.service.PatchResource(
			releaseContext,
			leaseGVR,
			h.namespace,
			h.name,
			types.MergePatchType,
			patch,
		)
	})
	return h.releaseErr
}
