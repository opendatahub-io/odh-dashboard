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
	"sigs.k8s.io/controller-runtime/pkg/log"

	"github.com/opendatahub-io/odh-platform-utilities/pkg/resources"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

const moduleStorageMigrationAnnotation = "dashboard.opendatahub.io/ephemeral-storage-limit-migrated"

// moduleDeploymentClient lets the deployer reuse the Deployments read during
// migration. It is scoped to one module deployment pass. It relies on
// deployOne doing a single Get per object before the apply — if
// odh-platform-utilities changes that, update this wrapper.
type moduleDeploymentClient struct {
	client.Client
	deployments map[client.ObjectKey]*unstructured.Unstructured
}

func (c moduleDeploymentClient) Get(ctx context.Context, key client.ObjectKey, obj client.Object, opts ...client.GetOption) error {
	if deployment, ok := obj.(*unstructured.Unstructured); ok && deployment.GroupVersionKind() == deploymentGVK {
		if live, found := c.deployments[key]; found {
			*deployment = *live.DeepCopy()
			return nil
		}
	}
	return c.Client.Get(ctx, key, obj, opts...)
}

// migrateModuleEphemeralStorageLimit removes the legacy limit before the deployer
// merges live container resources. It marks the Deployment so later customizations
// can reuse the same value. Fresh Deployments get the marker on creation.
//
// TODO(RHAI-135781): Remove this migration once supported upgrade paths all
// start from releases that include it.
func (r *DashboardReconciler) migrateModuleEphemeralStorageLimit(
	ctx context.Context,
	dashboard *v1alpha1.Dashboard,
	rendered []unstructured.Unstructured,
	containerName string,
) (client.Client, error) {
	deploymentClient := moduleDeploymentClient{
		Client:      r.Client,
		deployments: make(map[client.ObjectKey]*unstructured.Unstructured),
	}
	legacyLimit := resource.NewQuantity(10*1024*1024, resource.BinarySI)
	for i := range rendered {
		desired := &rendered[i]
		if desired.GroupVersionKind() != deploymentGVK || desired.GetAnnotations()[managedAnnotation] == "false" {
			continue
		}

		key := client.ObjectKeyFromObject(desired)
		var manifest appsv1.Deployment
		if err := runtime.DefaultUnstructuredConverter.FromUnstructured(desired.Object, &manifest); err != nil {
			return nil, fmt.Errorf("reading rendered Deployment %s: %w", key, err)
		}
		if !slices.ContainsFunc(manifest.Spec.Template.Spec.Containers, func(container corev1.Container) bool {
			_, limited := container.Resources.Limits[corev1.ResourceEphemeralStorage]
			return container.Name == containerName && !limited
		}) {
			continue
		}

		current := resources.GvkToUnstructured(deploymentGVK)
		if err := r.apiReader().Get(ctx, key, current); err != nil {
			if client.IgnoreNotFound(err) != nil {
				return nil, fmt.Errorf("getting Deployment %s: %w", key, err)
			}
			resources.SetAnnotation(desired, moduleStorageMigrationAnnotation, "true")
			continue
		}
		deploymentClient.deployments[key] = current
		if current.GetAnnotations()[managedAnnotation] == "false" ||
			!current.GetDeletionTimestamp().IsZero() || !metav1.IsControlledBy(current, dashboard) {
			// A Deployment being adopted can be checked after it gains our owner reference.
			continue
		}
		resources.SetAnnotation(desired, moduleStorageMigrationAnnotation, "true")
		if current.GetAnnotations()[moduleStorageMigrationAnnotation] == "true" {
			continue
		}

		var live appsv1.Deployment
		if err := runtime.DefaultUnstructuredConverter.FromUnstructured(current.Object, &live); err != nil {
			return nil, fmt.Errorf("reading live Deployment %s: %w", key, err)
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
			data, err := patch.Data(&live)
			if err != nil {
				return nil, fmt.Errorf("building migration patch for Deployment %s: %w", key, err)
			}
			// Keep the full API response as the deployer's merge input.
			if err := r.Patch(ctx, current, client.RawPatch(patch.Type(), data)); err != nil {
				return nil, fmt.Errorf("removing legacy limit from Deployment %s: %w", key, err)
			}
			log.FromContext(ctx).Info("Removed legacy ephemeral-storage limit", "deployment", key, "container", containerName)
			break
		}
	}

	return deploymentClient, nil
}
