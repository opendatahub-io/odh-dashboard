package controller

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	corev1 "k8s.io/api/core/v1"
	networkingv1 "k8s.io/api/networking/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"sigs.k8s.io/controller-runtime/pkg/client"

	"github.com/opendatahub-io/odh-platform-utilities/pkg/metadata/labels"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/controller/conditions"
	"sigs.k8s.io/controller-runtime/pkg/log"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

const observabilityDetectionRetryInterval = 30 * time.Second
const observabilityRetryInterval = 5 * time.Minute

// resolveObservabilityConfiguration resolves the effective observability
// configuration, using the temporary Perses configuration projection when the
// CR has no explicit configuration. XKS has no observability operand and does
// not call this helper.
func (r *DashboardReconciler) resolveObservabilityConfiguration(ctx context.Context, dashboard *v1alpha1.Dashboard, cm *conditions.Manager) error {
	if err := r.autoDetectObservability(ctx, dashboard); err != nil {
		severity := common.ConditionSeverityInfo
		if dashboard.Spec.ManagementState == common.Removed {
			severity = common.ConditionSeverityError
		}
		cm.MarkUnknown(conditionObservabilityAvailable,
			conditions.WithError(err),
			conditions.WithReason("DetectionFailed"),
			conditions.WithSeverity(severity))
		log.FromContext(ctx).Error(err, "Failed to auto-detect observability, preserving its resources and Perses federation entry")
		return err
	}
	return nil
}

func (r *DashboardReconciler) cleanupManagedObservability(ctx context.Context, dashboard *v1alpha1.Dashboard) error {
	// The service reference may be removed when observability is disabled. Find
	// labeled resources across namespaces without relying on the current spec.
	cleanup := observabilityCleanup{blockedServiceNamespaces: map[string]bool{}}
	r.cleanupObservabilityResources(ctx, &cleanup, false, client.MatchingLabels{
		labels.PlatformPartOf: strings.ToLower(v1alpha1.DashboardKind),
		moduleComponentLabel:  observabilityComponent,
	})
	// In the applications namespace, broad legacy-label cleanup would also
	// remove core resources. Limit it to known observability kinds and names.
	if r.ApplicationsNamespace != "" {
		r.cleanupObservabilityResources(ctx, &cleanup, true, client.InNamespace(r.ApplicationsNamespace), client.MatchingLabels{
			labels.PlatformPartOf: strings.ToLower(v1alpha1.DashboardKind),
		})
	}

	obsNS := ""
	if dashboard.Spec.Observability != nil &&
		dashboard.Spec.Observability.PersesService != nil {
		obsNS = dashboard.Spec.Observability.PersesService.Namespace
	}

	if obsNS == "" {
		obsNS = r.monitoringNamespace()
	}

	if obsNS != "" && obsNS != r.ApplicationsNamespace {
		// In the monitoring namespace, older resources lack the component label.
		legacySelector, err := metav1.LabelSelectorAsSelector(&metav1.LabelSelector{
			MatchLabels: map[string]string{labels.PlatformPartOf: strings.ToLower(v1alpha1.DashboardKind)},
			MatchExpressions: []metav1.LabelSelectorRequirement{{
				Key: moduleComponentLabel, Operator: metav1.LabelSelectorOpDoesNotExist,
			}},
		})
		if err != nil {
			cleanup.errs = append(cleanup.errs, fmt.Errorf("creating legacy observability selector: %w", err))
		} else {
			r.cleanupObservabilityResources(ctx, &cleanup, true, client.InNamespace(obsNS), client.MatchingLabelsSelector{Selector: legacySelector})
		}
	}

	// All sweeps discover and delete Services before removing their ingress
	// protection. The empty namespace represents a failed cluster-wide list.
	for _, policy := range cleanup.persesPolicies {
		key := client.ObjectKeyFromObject(policy)
		if cleanup.blockedServiceNamespaces[""] || cleanup.blockedServiceNamespaces[key.Namespace] {
			continue
		}
		if err := client.IgnoreNotFound(r.Delete(ctx, policy)); err != nil {
			cleanup.errs = append(cleanup.errs, fmt.Errorf("deleting observability NetworkPolicy %s: %w", key, err))
		}
	}
	return errors.Join(cleanup.errs...)
}

// isLegacyObservabilityResource recognizes resources that predate the component
// label without treating other dashboard-owned resources as observability.
func isLegacyObservabilityResource(resource client.Object) bool {
	if resource.GetLabels()[labels.PlatformPartOf] != strings.ToLower(v1alpha1.DashboardKind) {
		return false
	}
	if _, labeled := resource.GetLabels()[moduleComponentLabel]; labeled {
		return false
	}
	switch obj := resource.(type) {
	case *corev1.Service:
		return obj.Name == persesServiceName
	case *corev1.ConfigMap:
		return obj.Name == "perses-dashboard-config"
	case *networkingv1.NetworkPolicy:
		return obj.Name == persesAccessPolicyName
	case *unstructured.Unstructured:
		if obj.GroupVersionKind() != persesdashboardGVK.GroupVersion().WithKind("PersesDashboard") {
			return false
		}
		return obj.GetName() == "dashboard-0-cluster-admin" || obj.GetName() == "dashboard-1-model" || obj.GetName() == "dashboard-1-model-admin"
	default:
		return false
	}
}

const persesAccessPolicyName = "dashboard-perses-access"

type observabilityCleanup struct {
	errs                     []error
	blockedServiceNamespaces map[string]bool
	persesPolicies           []client.Object
}

func (r *DashboardReconciler) cleanupObservabilityResources(ctx context.Context, cleanup *observabilityCleanup, legacyOnly bool, opts ...client.ListOption) {
	logger := log.FromContext(ctx)
	operatorResources := operatorOwnedResources()
	persesList := &unstructured.UnstructuredList{}
	persesList.SetGroupVersionKind(persesdashboardGVK)

	for _, resource := range []struct {
		kind        string
		list        client.ObjectList
		optionalAPI bool
	}{
		{kind: "Service", list: &corev1.ServiceList{}},
		{kind: "ConfigMap", list: &corev1.ConfigMapList{}},
		{kind: "NetworkPolicy", list: &networkingv1.NetworkPolicyList{}},
		{kind: "Role", list: &rbacv1.RoleList{}},
		{kind: "RoleBinding", list: &rbacv1.RoleBindingList{}},
		{kind: "PersesDashboard", list: persesList, optionalAPI: true},
	} {
		if err := r.apiReader().List(ctx, resource.list, opts...); err != nil {
			if !resource.optionalAPI || (!k8serrors.IsNotFound(err) && !meta.IsNoMatchError(err)) {
				cleanup.errs = append(cleanup.errs, fmt.Errorf("listing observability %s objects: %w", resource.kind, err))
				if resource.kind == "Service" {
					cleanup.blockedServiceNamespaces[(&client.ListOptions{}).ApplyOptions(opts).Namespace] = true
				}
			}
			continue
		}
		for _, obj := range extractItems(resource.list) {
			// Chart resource names can overlap observability names.
			if obj.GetNamespace() == r.Namespace && isOperatorOwned(operatorResources, resource.kind, obj.GetName()) {
				continue
			}
			if legacyOnly && !isLegacyObservabilityResource(obj) {
				continue
			}
			key := client.ObjectKeyFromObject(obj)
			if resource.kind == "NetworkPolicy" && key.Name == persesAccessPolicyName {
				cleanup.persesPolicies = append(cleanup.persesPolicies, obj)
				continue
			}
			logger.Info("Deleting observability resource", "kind", resource.kind, "name", key.Name, "namespace", key.Namespace)
			err := r.Delete(ctx, obj)
			if client.IgnoreNotFound(err) != nil {
				cleanup.errs = append(cleanup.errs, fmt.Errorf("deleting observability %s %s: %w", resource.kind, key, err))
				if resource.kind == "Service" {
					cleanup.blockedServiceNamespaces[key.Namespace] = true
				}
			} else if err == nil && resource.kind == "Service" {
				// An accepted Delete can leave a Service with finalizers behind.
				if err := r.apiReader().Get(ctx, key, &corev1.Service{}); !k8serrors.IsNotFound(err) {
					cleanup.blockedServiceNamespaces[key.Namespace] = true
					if err == nil {
						err = fmt.Errorf("waiting for Service %s deletion", key)
					}
					cleanup.errs = append(cleanup.errs, fmt.Errorf("confirming observability cleanup: %w", err))
				}
			}
		}
	}

}
