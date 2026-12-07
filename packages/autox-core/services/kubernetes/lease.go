package kubernetes

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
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
	leaseRetryInterval    = 50 * time.Millisecond
	maxLeaseObservations  = 1024
)

type leaseObservation struct {
	resourceVersion string
	holder          string
	observedAt      time.Time
}

var leaseSequence uint64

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
	cancelRenewal  context.CancelFunc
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

	leaseHolder := uniqueLeaseHolder(holder)
	acquireContext, cancel := context.WithTimeout(ctx, leaseOperationTimeout)
	defer cancel()
	acquiredAt, err := s.acquireLeaseResource(acquireContext, namespace, name, leaseHolder, duration)
	if err != nil {
		return nil, err
	}
	renewalContext, cancelRenewal := context.WithCancel(context.WithoutCancel(ctx))

	handle := &LeaseHandle{
		service:        s,
		namespace:      namespace,
		name:           name,
		holder:         leaseHolder,
		duration:       duration,
		renewalContext: renewalContext,
		cancelRenewal:  cancelRenewal,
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
		if (!errors.Is(lastErr, ErrConflict) && !errors.Is(lastErr, ErrNotFound)) || attempt == 2 {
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
	now := time.Now()
	if current == nil || errors.Is(err, ErrNotFound) {
		_, createErr := s.CreateResource(ctx, leaseGVR, namespace, leaseObject(name, namespace, holder, duration, now))
		if createErr == nil {
			if !time.Now().Before(now.Add(duration)) {
				return time.Time{}, fmt.Errorf("%w: Lease %q expired before acquisition completed", ErrConflict, name)
			}
			return now, nil
		}
		if !errors.Is(createErr, ErrConflict) && !apierrors.IsAlreadyExists(createErr) {
			return time.Time{}, createErr
		}
		current, err = s.GetResource(ctx, leaseGVR, namespace, name)
		if err != nil {
			return time.Time{}, err
		}
		// The competing Lease may have been created after the initial read.
		// Start its local observation interval when this conflict reread completes.
		now = time.Now()
	}

	if current == nil {
		return time.Time{}, fmt.Errorf("%w: Lease %q could not be read after creation conflict", ErrConflict, name)
	}
	if s.leaseIsHeldByAnother(namespace, name, current, holder, now) {
		return time.Time{}, ErrLeaseHeld
	}
	if err := s.patchLease(ctx, current, holder, duration, now, false); err != nil {
		return time.Time{}, err
	}
	if !time.Now().Before(now.Add(duration)) {
		return time.Time{}, fmt.Errorf("%w: Lease %q expired before acquisition completed", ErrConflict, name)
	}
	s.clearLeaseObservation(namespace, name, current.GetResourceVersion(), currentHolder(current))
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

func (s *service) leaseIsHeldByAnother(
	namespace,
	name string,
	lease *unstructured.Unstructured,
	holder string,
	now time.Time,
) bool {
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
	observedAt := now
	observationKey := namespace + "/" + name
	resourceVersion := lease.GetResourceVersion()
	s.leaseObservationMu.Lock()
	defer s.leaseObservationMu.Unlock()
	if s.leaseObservations == nil {
		s.leaseObservations = make(map[string]leaseObservation)
	}
	observation, found := s.leaseObservations[observationKey]
	if !found ||
		observation.resourceVersion != resourceVersion ||
		observation.holder != currentHolder {
		if !found && len(s.leaseObservations) >= maxLeaseObservations {
			oldestKey := ""
			var oldestAt time.Time
			for key, candidate := range s.leaseObservations {
				if oldestKey == "" || candidate.observedAt.Before(oldestAt) {
					oldestKey = key
					oldestAt = candidate.observedAt
				}
			}
			delete(s.leaseObservations, oldestKey)
		}
		s.leaseObservations[observationKey] = leaseObservation{
			resourceVersion: resourceVersion,
			holder:          currentHolder,
			observedAt:      observedAt,
		}
		return true
	}
	if now.Sub(observation.observedAt) < time.Duration(durationSeconds)*time.Second {
		return true
	}
	return false
}

func currentHolder(lease *unstructured.Unstructured) string {
	holder, _, _ := unstructured.NestedString(lease.Object, "spec", "holderIdentity")
	return holder
}

func (s *service) clearLeaseObservation(
	namespace,
	name,
	resourceVersion,
	holder string,
) {
	observationKey := namespace + "/" + name
	s.leaseObservationMu.Lock()
	defer s.leaseObservationMu.Unlock()
	observation, found := s.leaseObservations[observationKey]
	if found &&
		observation.resourceVersion == resourceVersion &&
		observation.holder == holder {
		delete(s.leaseObservations, observationKey)
	}
}

func uniqueLeaseHolder(holder string) string {
	return fmt.Sprintf(
		"%s/%d-%d",
		holder,
		time.Now().UnixNano(),
		atomic.AddUint64(&leaseSequence, 1),
	)
}

func (s *service) patchLease(
	ctx context.Context,
	lease *unstructured.Unstructured,
	holder string,
	duration time.Duration,
	now time.Time,
	preserveAcquireTime bool,
) error {
	seconds := int64(normalizeLeaseDuration(duration) / time.Second)
	acquireTime := now.UTC().Format(metav1.RFC3339Micro)
	if preserveAcquireTime {
		if existingAcquireTime, found, _ := unstructured.NestedString(
			lease.Object,
			"spec",
			"acquireTime",
		); found && existingAcquireTime != "" {
			acquireTime = existingAcquireTime
		}
	}
	patch, err := json.Marshal(map[string]interface{}{
		"spec": map[string]interface{}{
			"holderIdentity":       holder,
			"leaseDurationSeconds": seconds,
			"acquireTime":          acquireTime,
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
	defer close(h.renewalStopped)
	for {
		h.statusMu.RLock()
		nextRenewal := h.lastRenewal.Add(h.duration / 3)
		h.statusMu.RUnlock()
		if !waitForLeaseRenewal(h.stopRenewal, time.Until(nextRenewal)) {
			return
		}

		h.statusMu.RLock()
		select {
		case <-h.lost:
			h.statusMu.RUnlock()
			return
		default:
		}
		lastRenewal := h.lastRenewal
		duration := h.duration
		h.statusMu.RUnlock()
		deadline := lastRenewal.Add(duration)
		if !time.Now().Before(deadline) {
			h.markLost()
			return
		}

		renewed := false
		for !renewed {
			var lost bool
			renewed, lost = h.tryRenewal(lastRenewal, deadline)
			if renewed {
				break
			}
			if lost || !time.Now().Before(deadline) {
				h.markLost()
				return
			}
			retryDelay := leaseRetryInterval
			if remaining := time.Until(deadline); remaining < retryDelay {
				retryDelay = remaining
			}
			if retryDelay <= 0 {
				h.markLost()
				return
			}
			if !waitForLeaseRenewal(h.stopRenewal, retryDelay) {
				return
			}
		}
	}
}

func waitForLeaseRenewal(stop <-chan struct{}, delay time.Duration) bool {
	if delay < 0 {
		delay = 0
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-timer.C:
		return true
	case <-stop:
		return false
	}
}

func (h *LeaseHandle) tryRenewal(lastRenewal, deadline time.Time) (renewed, lost bool) {
	callContext, cancel := leaseRenewContext(h.renewalContext, deadline)
	current, err := h.service.GetResource(callContext, leaseGVR, h.namespace, h.name)
	cancel()
	if err != nil {
		if errors.Is(err, ErrNotFound) || apierrors.IsNotFound(err) {
			return false, true
		}
		return false, false
	}
	if current == nil {
		return false, true
	}
	holder, _, _ := unstructured.NestedString(current.Object, "spec", "holderIdentity")
	if holder != h.holder || !time.Now().Before(deadline) {
		return false, true
	}
	renewalTime := time.Now()
	callContext, cancel = leaseRenewContext(h.renewalContext, deadline)
	err = h.service.patchLease(
		callContext,
		current,
		h.holder,
		h.duration,
		renewalTime,
		true,
	)
	cancel()
	if err != nil {
		if errors.Is(err, ErrNotFound) || apierrors.IsNotFound(err) {
			return false, true
		}
		return false, false
	}
	if !time.Now().Before(deadline) {
		return false, true
	}
	h.statusMu.Lock()
	defer h.statusMu.Unlock()
	select {
	case <-h.lost:
		return false, true
	default:
	}
	if !time.Now().Before(deadline) {
		h.markLost()
		return false, true
	}
	if !h.lastRenewal.Equal(lastRenewal) {
		return true, false
	}
	h.lastRenewal = renewalTime
	return true, false
}

func leaseRenewContext(parent context.Context, deadline time.Time) (context.Context, context.CancelFunc) {
	operationDeadline := time.Now().Add(leaseOperationTimeout)
	if deadline.Before(operationDeadline) {
		return context.WithDeadline(parent, deadline)
	}
	return context.WithDeadline(parent, operationDeadline)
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
		if h.cancelRenewal != nil {
			h.cancelRenewal()
		}
		close(h.stopRenewal)
		<-h.renewalStopped
		releaseContext, cancel := context.WithTimeout(
			context.WithoutCancel(ctx),
			leaseOperationTimeout,
		)
		defer cancel()
		for {
			current, err := h.service.GetResource(releaseContext, leaseGVR, h.namespace, h.name)
			if err != nil {
				if errors.Is(err, ErrNotFound) || apierrors.IsNotFound(err) {
					h.releaseErr = nil
					return
				}
				h.releaseErr = err
				if !waitForLeaseRetry(releaseContext) {
					return
				}
				continue
			}
			if current == nil {
				h.releaseErr = nil
				return
			}
			holder, _, _ := unstructured.NestedString(current.Object, "spec", "holderIdentity")
			if holder != h.holder {
				h.releaseErr = nil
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
			if h.releaseErr == nil {
				return
			}
			if !waitForLeaseRetry(releaseContext) {
				return
			}
		}
	})
	return h.releaseErr
}

func waitForLeaseRetry(ctx context.Context) bool {
	timer := time.NewTimer(leaseRetryInterval)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}
