package controller

import (
	"context"
	"fmt"
	"time"

	corev1 "k8s.io/api/core/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/fields"
	"k8s.io/apimachinery/pkg/types"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/builder"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/event"
	"sigs.k8s.io/controller-runtime/pkg/handler"
	"sigs.k8s.io/controller-runtime/pkg/log"
	"sigs.k8s.io/controller-runtime/pkg/predicate"
	"sigs.k8s.io/controller-runtime/pkg/reconcile"
	"sigs.k8s.io/controller-runtime/pkg/source"

	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

const (
	// brandConfigMapName is the ConfigMap in the applications namespace that
	// holds the cluster's one brand. core-bff reads it in the dashboard and the
	// MaaS Portal pods; admins write it. See docs/branding.md.
	brandConfigMapName = "dashboard-brand-default"
	// maasPortalBrandRBACName is the name of the portal Role and RoleBinding that
	// grant get on the brand ConfigMap (from manifests/distributions/maas-portal).
	maasPortalBrandRBACName = "maas-portal-dashboard-brand"

	brandConfigMapRetryInterval = time.Minute
)

// ensureBrandConfigMap provisions an empty brand ConfigMap when the cluster has none.
// When the object is already present, administrators own branding data; the operator
// does not change data, labels, or annotations. It has no owner reference, and
// teardown and portal cleanup skip its name, so Dashboard uninstall, cleanup, or
// upgrade does not delete it even when an admin adds a part-of label; release
// manifests do not ship it.
func (r *DashboardReconciler) ensureBrandConfigMap(ctx context.Context) error {
	key := types.NamespacedName{Name: brandConfigMapName, Namespace: r.ApplicationsNamespace}
	// Metadata fetch only: persisted brand content may approach the 1 MiB ConfigMap cap;
	// this code path only needs to detect presence.
	err := r.apiReader().Get(ctx, key, newConfigMapMetadata())
	if err == nil {
		return nil
	}
	if !k8serrors.IsNotFound(err) {
		return fmt.Errorf("getting brand ConfigMap %s: %w", key, err)
	}
	configMap := &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: key.Name, Namespace: key.Namespace}}
	if err := r.Create(ctx, configMap); err != nil && !k8serrors.IsAlreadyExists(err) {
		return fmt.Errorf("creating brand ConfigMap %s: %w", key, err)
	}
	return nil
}

// reconcileBrandConfigMap moves the brand ConfigMap toward the desired shape without
// blocking the remainder of reconcile. Failures are logged and picked up on retry.
func (r *DashboardReconciler) reconcileBrandConfigMap(ctx context.Context) time.Duration {
	if err := r.ensureBrandConfigMap(ctx); err != nil {
		log.FromContext(ctx).Error(err, "Failed to ensure the default brand ConfigMap",
			"namespace", r.ApplicationsNamespace, "name", brandConfigMapName)
		return brandConfigMapRetryInterval
	}
	return 0
}

// addBrandConfigMapWatch queues Dashboard reconcile after the brand ConfigMap
// disappears so recreation happens soon instead of waiting for resync. A narrowed
// cache limits API load to that one named ConfigMap.
// XKS lacks branding and never provisions the ConfigMap, so registration is omitted.
func addBrandConfigMapWatch(mgr ctrl.Manager, controllerBuilder *builder.Builder, r *DashboardReconciler) error {
	if r.Platform == cluster.XKS {
		return nil
	}
	// Only the delete event is needed, so the cache holds metadata, not the brand data.
	brandCache, err := newSelectedResourceCache(mgr, newConfigMapMetadata(), r.ApplicationsNamespace, nil, fields.OneTermEqualSelector("metadata.name", brandConfigMapName))
	if err != nil {
		return fmt.Errorf("creating ConfigMap metadata cache for %q: %w", brandConfigMapName, err)
	}
	controllerBuilder.WatchesRawSource(source.Kind(
		brandCache,
		newConfigMapMetadata(),
		handler.TypedEnqueueRequestsFromMapFunc(func(_ context.Context, cm *metav1.PartialObjectMetadata) []reconcile.Request {
			return r.mapBrandConfigMapToDashboard(cm)
		}),
		brandConfigMapDeletedPredicate(),
	))
	return nil
}

// newConfigMapMetadata returns an empty metadata-only ConfigMap for reads and
// watches that never need the data.
func newConfigMapMetadata() *metav1.PartialObjectMetadata {
	configMap := &metav1.PartialObjectMetadata{}
	configMap.SetGroupVersionKind(corev1.SchemeGroupVersion.WithKind("ConfigMap"))
	return configMap
}

func (r *DashboardReconciler) mapBrandConfigMapToDashboard(cm client.Object) []reconcile.Request {
	if cm == nil || cm.GetNamespace() != r.ApplicationsNamespace || cm.GetName() != brandConfigMapName {
		return nil
	}
	return []reconcile.Request{{NamespacedName: types.NamespacedName{Name: v1alpha1.DashboardInstanceName}}}
}

// brandConfigMapDeletedPredicate allows delete events only. Brand payload is outside
// operator control, so create and update must not trigger reconcile.
func brandConfigMapDeletedPredicate() predicate.TypedPredicate[*metav1.PartialObjectMetadata] {
	return predicate.TypedFuncs[*metav1.PartialObjectMetadata]{
		CreateFunc:  func(event.TypedCreateEvent[*metav1.PartialObjectMetadata]) bool { return false },
		UpdateFunc:  func(event.TypedUpdateEvent[*metav1.PartialObjectMetadata]) bool { return false },
		DeleteFunc:  func(event.TypedDeleteEvent[*metav1.PartialObjectMetadata]) bool { return true },
		GenericFunc: func(event.TypedGenericEvent[*metav1.PartialObjectMetadata]) bool { return false },
	}
}
