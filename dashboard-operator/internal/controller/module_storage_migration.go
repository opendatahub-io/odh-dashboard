package controller

import (
	"context"
	"fmt"
	"slices"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/api/resource"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"

	"github.com/opendatahub-io/odh-platform-utilities/pkg/resources"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

const moduleStorageMigrationAnnotation = "dashboard.opendatahub.io/ephemeral-storage-limit-migrated"

// The deployer's merge strategy preserves live container resources. Remove the
// old default before that merge and mark the Deployment so later customizations
// can reuse the same value. Fresh Deployments get the marker on creation.
func (r *DashboardReconciler) migrateModuleEphemeralStorageLimit(
	ctx context.Context,
	dashboard *v1alpha1.Dashboard,
	rendered []unstructured.Unstructured,
	containerName string,
) error {
	legacyLimit := resource.NewQuantity(10*1024*1024, resource.BinarySI)
	for i := range rendered {
		desired := &rendered[i]
		if desired.GroupVersionKind() != deploymentGVK || desired.GetAnnotations()[managedAnnotation] == "false" {
			continue
		}

		key := client.ObjectKeyFromObject(desired)
		var manifest appsv1.Deployment
		if err := runtime.DefaultUnstructuredConverter.FromUnstructured(desired.Object, &manifest); err != nil {
			return fmt.Errorf("reading rendered Deployment %s: %w", key, err)
		}
		if !slices.ContainsFunc(manifest.Spec.Template.Spec.Containers, func(container corev1.Container) bool {
			_, limited := container.Resources.Limits[corev1.ResourceEphemeralStorage]
			return container.Name == containerName && !limited
		}) {
			continue
		}

		var live appsv1.Deployment
		err := r.apiReader().Get(ctx, key, &live)
		if client.IgnoreNotFound(err) != nil {
			return fmt.Errorf("getting Deployment %s: %w", key, err)
		}
		if err == nil && (live.Annotations[managedAnnotation] == "false" ||
			!live.DeletionTimestamp.IsZero() || !metav1.IsControlledBy(&live, dashboard)) {
			// A Deployment being adopted can be checked after it gains our owner reference.
			continue
		}
		resources.SetAnnotation(desired, moduleStorageMigrationAnnotation, "true")
		if err != nil || live.Annotations[moduleStorageMigrationAnnotation] == "true" {
			continue
		}

		for j := range live.Spec.Template.Spec.Containers {
			container := &live.Spec.Template.Spec.Containers[j]
			limit := container.Resources.Limits[corev1.ResourceEphemeralStorage]
			if container.Name != containerName || !limit.Equal(*legacyLimit) {
				continue
			}

			// An explicit 10Mi limit is indistinguishable from the old default.
			patch := client.StrategicMergeFrom(live.DeepCopy(), client.MergeFromWithOptimisticLock{})
			delete(container.Resources.Limits, corev1.ResourceEphemeralStorage)
			resources.SetAnnotation(&live, moduleStorageMigrationAnnotation, "true")
			if err := r.Patch(ctx, &live, patch); err != nil {
				return fmt.Errorf("removing legacy limit from Deployment %s: %w", key, err)
			}
			break
		}
	}

	return nil
}
