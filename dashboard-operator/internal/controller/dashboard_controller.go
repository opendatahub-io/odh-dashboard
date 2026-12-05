package controller

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	networkingv1 "k8s.io/api/networking/v1"
	policyv1 "k8s.io/api/policy/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	"k8s.io/apimachinery/pkg/api/equality"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/controller/controllerutil"
	"sigs.k8s.io/controller-runtime/pkg/log"
	gatewayv1 "sigs.k8s.io/gateway-api/apis/v1"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/controller/conditions"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/metadata/labels"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/render"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

const (
	dashboardFinalizer    = "components.platform.opendatahub.io/cleanup"
	dashboardFieldOwner   = "dashboard-operator"
	teardownRetryInterval = 10 * time.Second
	rhaiiDashboardTLSName = "rhaii-dashboard-tls"
)

const conditionObservabilityAvailable = "ObservabilityAvailable"
const conditionNamespacedRBACConsent = "NamespacedRBACConsentEnforced"

var operatorDeploymentName = getOperatorDeploymentName()

func getOperatorDeploymentName() string {
	return envOrDefault("OPERATOR_DEPLOYMENT_NAME", "dashboard-operator")
}

// operatorServiceAccountName and resolveDistributionConfigMapName resolve the names the operator's
// Helm chart rendered for its own ServiceAccount and config ConfigMap. Both derive from user-settable
// chart values (serviceAccount.name, config.name), so the chart plumbs the rendered names in via
// env — the Go side must not re-derive them by convention, or a non-default install would delete
// the operator's own resources during managementState: Removed teardown. Defaults match the chart.
func operatorServiceAccountName() string {
	// Defaults to the deployment name: the chart's default serviceAccount.name renders to exactly
	// that, and unit tests that override the deployment name expect the SA to track it.
	return envOrDefault("OPERATOR_SERVICE_ACCOUNT_NAME", operatorDeploymentName)
}

// operatorSecretRoleName and operatorSecretRoleBindingName identify the
// chart-owned RBAC that keeps the controller's Secret access inside the
// applications namespace and consented target namespaces.
func operatorSecretRoleName(scope string) string {
	return operatorDeploymentName + "-" + scope + "-secret-role"
}

func operatorSecretRoleBindingName(scope string) string {
	return operatorDeploymentName + "-" + scope + "-secret-rolebinding"
}

// resolveDistributionConfigMapName returns the name of the chart-rendered config ConfigMap
// (dashboard.configMapName / .Values.config.name, default odh-dashboard-config). This is the
// ConfigMap the operator reads for distribution identity and which teardown must preserve. Its
// name is user-settable, so the chart plumbs it in via OPERATOR_CONFIGMAP_NAME.
func resolveDistributionConfigMapName() string {
	return envOrDefault("OPERATOR_CONFIGMAP_NAME", distributionConfigMapName)
}

func envOrDefault(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// operatorOwnedResources returns the set of the operator's own resources that teardown must never
// delete, keyed by "<Kind>/<name>". Teardown selects resources by the part-of=dashboard label the
// chart's commonLabels stamp on everything it renders — including operator-owned resources — so
// these must be skipped by name. Keying on kind+name (not name alone) keeps a genuinely
// module-owned resource that happens to share a name (e.g. a module ConfigMap named
// odh-dashboard-config) from silently surviving teardown.
//
// The webhook serving-cert Secret is intentionally absent: cert-manager issues it from the chart's
// Certificate (which has no secretTemplate), so it never carries the part-of label and is never
// selected by teardown's label query — no skip entry is needed.
func operatorOwnedResources() map[string]bool {
	base := operatorDeploymentName
	return map[string]bool{
		"Deployment/" + base:                                             true,
		"ServiceAccount/" + operatorServiceAccountName():                 true,
		"Service/" + base + "-webhook":                                   true, // dashboard.webhookServiceName
		"ConfigMap/" + resolveDistributionConfigMapName():                true, // dashboard.configMapName
		"ClusterRole/" + base + "-role":                                  true,
		"ClusterRoleBinding/" + base + "-rolebinding":                    true,
		"NetworkPolicy/" + base + "-metrics":                             true, // charts/.../networkpolicy.yaml (protects the running controller pod)
		"Certificate/" + base + "-webhook-cert":                          true, // charts/.../webhook-cert-manager.yaml
		"Role/" + base + "-xks-certificate":                              true, // charts/.../rbac.yaml; controller Certificate access in applications namespace
		"RoleBinding/" + base + "-xks-certificate":                       true, // charts/.../rbac.yaml; binds the controller ServiceAccount to the Certificate Role
		"Role/" + operatorSecretRoleName("applications"):                 true, // charts/.../rbac.yaml
		"RoleBinding/" + operatorSecretRoleBindingName("applications"):   true,
		"Role/" + operatorSecretRoleName("notebooks"):                    true,
		"RoleBinding/" + operatorSecretRoleBindingName("notebooks"):      true,
		"Role/" + operatorSecretRoleName("model-registry"):               true,
		"RoleBinding/" + operatorSecretRoleBindingName("model-registry"): true,
	}
}

// isOperatorOwned reports whether a resource of the given kind and name is one of the operator's
// own resources that teardown must preserve.
func isOperatorOwned(resources map[string]bool, kind, name string) bool {
	return resources[kind+"/"+name]
}

var persesdashboardGVK = schema.GroupVersionKind{
	Group:   "perses.dev",
	Version: "v1alpha1",
	Kind:    "PersesDashboardList",
}

var deploymentGVK = schema.GroupVersionKind{
	Group:   "apps",
	Version: "v1",
	Kind:    "Deployment",
}

var consoleLinkGVK = schema.GroupVersionKind{
	Group:   "console.openshift.io",
	Version: "v1",
	Kind:    "ConsoleLink",
}

var consoleLinkListGVK = schema.GroupVersionKind{
	Group:   "console.openshift.io",
	Version: "v1",
	Kind:    "ConsoleLinkList",
}

var serviceAccountListGVK = corev1.SchemeGroupVersion.WithKind("ServiceAccountList")

// newMetadataList returns a metadata-only list for the given list GVK. GVKs that
// the controller watches as metadata-only (ServiceAccount, ConsoleLink) only
// register a metadata informer, so cache-backed reads of those types must request
// PartialObjectMetadata to reuse that informer. A full-object list would otherwise
// fail under the manager cache's ReaderFailOnMissingInformer setting.
func newMetadataList(gvk schema.GroupVersionKind) *metav1.PartialObjectMetadataList {
	list := &metav1.PartialObjectMetadataList{}
	list.SetGroupVersionKind(gvk)
	return list
}

// Version is set at build time via -ldflags.
var Version = "unknown"

// Options configures the dashboard controller.
type Options struct {
	ManifestsBasePath              string
	Platform                       cluster.Platform
	Namespace                      string
	ApplicationsNamespace          string
	NamespacedRBACAdmissionEnabled bool
	NamespacedRBACWebhookEnabled   bool
	reconcileObserver              func(ctrl.Request)
	reconcileObserverOnly          bool
}

// DashboardReconciler reconciles a Dashboard object.
type DashboardReconciler struct {
	client.Client
	APIReader                      client.Reader
	Scheme                         *runtime.Scheme
	ManifestsBasePath              string
	Platform                       cluster.Platform
	Namespace                      string
	ApplicationsNamespace          string
	NamespacedRBACAdmissionEnabled bool
	NamespacedRBACWebhookEnabled   bool
	RouteAPIAvailable              bool
	reconcileObserver              func(ctrl.Request)
	reconcileObserverOnly          bool
}

// apiReader makes direct-read semantics explicit while retaining a fake-client
// fallback for unit tests that construct a reconciler directly. Production
// setup always supplies mgr.GetAPIReader().
func (r *DashboardReconciler) apiReader() client.Reader {
	if r.APIReader != nil {
		return r.APIReader
	}
	return r.Client
}

func (r *DashboardReconciler) Reconcile(ctx context.Context, req ctrl.Request) (ctrl.Result, error) {
	if r.reconcileObserver != nil {
		r.reconcileObserver(req)
	}
	if r.reconcileObserverOnly {
		return ctrl.Result{}, nil
	}
	logger := log.FromContext(ctx)

	dashboard := &v1alpha1.Dashboard{}
	if err := r.Get(ctx, req.NamespacedName, dashboard); err != nil {
		if k8serrors.IsNotFound(err) {
			return ctrl.Result{}, nil
		}

		return ctrl.Result{}, err
	}

	logger.Info("Reconciling Dashboard", "name", dashboard.Name)
	lifecycle := r.dashboardLifecycle()

	// Persist the monotonic consent-enforcement latch before branching into
	// managed, Removed, or deletion handling. A rollout must remain fail-closed
	// even when enforcement is enabled while the Dashboard is not Managed.
	if _, err := r.ensureNamespacedRBACConsentEnforced(ctx, dashboard); err != nil {
		return ctrl.Result{}, fmt.Errorf("failed to persist namespaced RBAC consent state: %w", err)
	}

	if !dashboard.DeletionTimestamp.IsZero() {
		if controllerutil.ContainsFinalizer(dashboard, dashboardFinalizer) {
			// Revoke cross-namespace grants before any unrelated cleanup can fail or
			// wait. The finalizer must not retain access after namespace consent ends.
			if err := r.cleanupNamespacedRBAC(ctx, dashboard); err != nil {
				return ctrl.Result{}, fmt.Errorf("failed to cleanup namespaced RBAC: %w", err)
			}
			if r.supportsLegacyRedirects() && dashboard.Spec.LegacyRedirects != nil {
				if err := r.cleanupLegacyRedirects(ctx); err != nil {
					return ctrl.Result{}, fmt.Errorf("failed to cleanup legacy dashboard redirects: %w", err)
				}
			}
			result, err := lifecycle.Finalize(ctx, dashboard)
			if err != nil {
				return result, err
			}
			if result.RequeueAfter > 0 {
				return result, nil
			}

			controllerutil.RemoveFinalizer(dashboard, dashboardFinalizer)
			if err := r.Update(ctx, dashboard); err != nil {
				return ctrl.Result{}, fmt.Errorf("failed to remove finalizer: %w", err)
			}
		}

		return ctrl.Result{}, nil
	}

	if !controllerutil.ContainsFinalizer(dashboard, dashboardFinalizer) {
		controllerutil.AddFinalizer(dashboard, dashboardFinalizer)
		if err := r.Update(ctx, dashboard); err != nil {
			return ctrl.Result{}, fmt.Errorf("failed to add finalizer: %w", err)
		}

		return ctrl.Result{}, nil
	}

	previousStatus := dashboard.Status.DeepCopy()
	migrateMaaSPortalStatus(dashboard)

	// Ready is a lifecycle-specific rollup condition. The manager is built
	// before the managementState branch because removal also reports lifecycle
	// status through the same readiness contract.
	cm := conditions.NewManager(
		dashboard,
		string(common.ConditionTypeReady),
		lifecycle.readyDependents()...,
	)

	if dashboard.Spec.ManagementState == common.Removed {
		// Revoke grants before lifecycle-specific teardown. Those operations may
		// wait or fail independently and must never delay authorization cleanup.
		if err := r.cleanupNamespacedRBAC(ctx, dashboard); err != nil {
			r.persistRemovedFailureStatus(ctx, dashboard, previousStatus, cm, "NamespacedRBACFailed", err)
			return ctrl.Result{}, fmt.Errorf("failed to cleanup namespaced RBAC: %w", err)
		}
		legacyRedirectErr := r.reconcileLegacyRedirectsForOpenShift(ctx, dashboard)
		removal, err := lifecycle.Remove(ctx, dashboard, previousStatus, cm)
		if legacyRedirectErr == nil {
			if err != nil || !removal.Complete {
				return removal.Result, err
			}
			dashboard.Status.ObservedGeneration = dashboard.Generation
			cm.Sort()
			if statusErr := r.updateStatusIfChanged(ctx, dashboard, previousStatus); statusErr != nil {
				logger.Error(statusErr, "Failed to update status after successful removal")
				return ctrl.Result{}, fmt.Errorf("failed to update status after successful removal: %w", statusErr)
			}
			return removal.Result, nil
		}
		r.recordLegacyRedirectFailure(cm, legacyRedirectErr, "LegacyRedirectCleanupFailed")
		dashboard.Status.Phase = common.PhaseNotReady
		cm.Sort()
		if statusErr := r.updateStatusIfChanged(ctx, dashboard, previousStatus); statusErr != nil {
			logger.Error(statusErr, "Failed to update status after legacy redirect cleanup failure")
			return ctrl.Result{}, fmt.Errorf("failed to update status after legacy redirect cleanup failure: %w", statusErr)
		}
		return removal.Result, errors.Join(err, legacyRedirectErr)
	}

	// Reconcile grants before any lifecycle work. This makes revoking consent
	// independent of rendering, deployment, module, or portal health.
	var rbacErr error
	if lifecycle.managesNamespacedRBAC() {
		rbacErr = r.reconcileNamespacedRBAC(ctx, dashboard)
		if rbacErr != nil {
			logger.Error(rbacErr, "Failed to reconcile namespaced RBAC")
		}
	}

	cfg := readOperatorConfig(ctx, r.apiReader(), r.Namespace)

	distributionConfig, distErr := readDistributionConfig(ctx, r.apiReader(), r.Namespace)
	if distErr != nil {
		logger.Error(distErr, "Failed to read distribution config, preserving last-known-good value and skipping handshake")
	} else {
		dashboard.Status.Distribution = distributionConfig.Distribution
	}
	platformVersion := distributionConfig.PlatformVersion

	lifecycleOutcome, reconcileErr := lifecycle.Reconcile(ctx, dashboard, cm, cfg)
	result := lifecycleOutcome.Result
	if redirectErr := r.reconcileLegacyRedirectsForOpenShift(ctx, dashboard); redirectErr != nil {
		logger.Error(redirectErr, "Failed to reconcile legacy dashboard redirects; continuing Dashboard reconciliation")
		r.recordLegacyRedirectFailure(cm, redirectErr, "LegacyRedirectReconcileFailed")
		reconcileErr = errors.Join(reconcileErr, redirectErr)
	}
	if lifecycle.managesNamespacedRBAC() {
		result, reconcileErr = r.applyNamespacedRBACOutcome(dashboard, cm, result, reconcileErr, rbacErr)
	}
	// A requeue can represent normal asynchronous convergence. A non-nil error
	// uses controller-runtime backoff and must not acknowledge this generation.
	if reconcileErr == nil && lifecycleOutcome.CanAcknowledgeGeneration {
		dashboard.Status.ObservedGeneration = dashboard.Generation
	}

	releases := []common.ComponentRelease{{
		Name:    v1alpha1.DashboardComponentName,
		Version: Version,
		RepoURL: "https://github.com/opendatahub-io/odh-dashboard",
	}}

	if platformVersion != "" {
		releases = append(releases, common.ComponentRelease{
			Name:    "platform",
			Version: platformVersion,
		})
	}

	dashboard.SetReleaseStatus(common.ComponentReleaseStatus{Releases: releases})

	if cm.IsHappy() {
		dashboard.Status.Phase = common.PhaseReady
	} else {
		dashboard.Status.Phase = common.PhaseNotReady
	}

	cm.Sort()

	if statusErr := r.updateStatusIfChanged(ctx, dashboard, previousStatus); statusErr != nil {
		logger.Error(statusErr, "Failed to update status")
	}

	return result, reconcileErr
}

func (r *DashboardReconciler) setNamespacedRBACTransitionCondition(dashboard *v1alpha1.Dashboard) {
	if r.namespacedRBACConsentEnforced(dashboard) ||
		(dashboard.Spec.NotebooksNamespace == "" && dashboard.Spec.ModelRegistryNamespace == "") {
		conditions.RemoveStatusCondition(dashboard, conditionNamespacedRBACConsent)
		return
	}

	// This migration-state condition is informational and independent of
	// workload health, so it must not overwrite Degraded or Ready.
	conditions.SetStatusCondition(dashboard, common.Condition{
		Type:     conditionNamespacedRBACConsent,
		Status:   metav1.ConditionFalse,
		Severity: common.ConditionSeverityInfo,
		Reason:   "NamespacedRBACConsentNotEnforced",
		Message:  "Namespaced RBAC uses legacy grants until the platform enables consent enforcement",
	})
}

// applyNamespacedRBACOutcome records the RBAC result after lifecycle work has
// completed. Keeping this in the top-level reconciler ensures an early return
// from any lifecycle phase cannot hide an authorization failure.
func (r *DashboardReconciler) applyNamespacedRBACOutcome(
	dashboard *v1alpha1.Dashboard,
	cm *conditions.Manager,
	result ctrl.Result,
	lifecycleErr, rbacErr error,
) (ctrl.Result, error) {
	if rbacErr == nil {
		r.setNamespacedRBACTransitionCondition(dashboard)
		return result, lifecycleErr
	}

	cm.MarkTrue(string(common.ConditionTypeDegraded),
		conditions.WithError(rbacErr),
		conditions.WithReason("NamespacedRBACFailed"))
	conditions.SetStatusCondition(dashboard, common.Condition{
		Type:     string(common.ConditionTypeReady),
		Status:   metav1.ConditionFalse,
		Severity: common.ConditionSeverityError,
		Reason:   "NamespacedRBACFailed",
		Message:  rbacErr.Error(),
	})
	result.RequeueAfter = minNonZeroDuration(result.RequeueAfter, observabilityRetryInterval)
	return result, errors.Join(lifecycleErr, rbacErr)
}

// updateStatusIfChanged compares the final conditions with persisted state so
// temporary resets and rollup transitions within a reconcile do not cause churn.
func (r *DashboardReconciler) updateStatusIfChanged(ctx context.Context, dashboard *v1alpha1.Dashboard, previous *v1alpha1.DashboardStatus) error {
	type conditionKey struct {
		Type   string
		Status metav1.ConditionStatus
	}
	previousCount := make(map[conditionKey]int, len(previous.Conditions))
	currentCount := make(map[conditionKey]int, len(dashboard.Status.Conditions))
	previousTimes := make(map[conditionKey]metav1.Time, len(previous.Conditions))
	for _, old := range previous.Conditions {
		key := conditionKey{Type: old.Type, Status: old.Status}
		previousCount[key]++
		previousTimes[key] = old.LastTransitionTime
	}
	for _, condition := range dashboard.Status.Conditions {
		key := conditionKey{Type: condition.Type, Status: condition.Status}
		currentCount[key]++
	}

	for i := range dashboard.Status.Conditions {
		condition := &dashboard.Status.Conditions[i]
		key := conditionKey{Type: condition.Type, Status: condition.Status}
		// Duplicate pairs are ambiguous; retain each entry's own timestamp.
		if previousCount[key] == 1 && currentCount[key] == 1 {
			condition.LastTransitionTime = previousTimes[key]
		}
	}
	if equality.Semantic.DeepEqual(previous, &dashboard.Status) {
		return nil
	}
	return r.Status().Update(ctx, dashboard)
}

// persistRemovedFailureStatus records a retryable failure that occurs before
// the normal Removed-state status update. A status-write failure is logged but
// does not replace the original reconciliation error.
func (r *DashboardReconciler) persistRemovedFailureStatus(
	ctx context.Context,
	dashboard *v1alpha1.Dashboard,
	previousStatus *v1alpha1.DashboardStatus,
	cm *conditions.Manager,
	reason string,
	failure error,
) {
	cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded),
		conditions.WithReason(reason),
		conditions.WithMessage("Dashboard removal reconciliation failed: %s", failure))
	dashboard.Status.Phase = common.PhaseNotReady
	cm.Sort()
	if statusErr := r.updateStatusIfChanged(ctx, dashboard, previousStatus); statusErr != nil {
		log.FromContext(ctx).Error(statusErr, "Failed to update status after removal failure")
	}
}

func (r *DashboardReconciler) supportsLegacyRedirects() bool {
	return r.Platform != cluster.XKS
}

// reconcileLegacyRedirectsForOpenShift retains the legacy redirect handoff for
// OpenShift-based lifecycles. XKS uses an independent RHAII bundle and must not
// manage OpenShift Route redirect resources.
func (r *DashboardReconciler) reconcileLegacyRedirectsForOpenShift(ctx context.Context, dashboard *v1alpha1.Dashboard) error {
	if !r.supportsLegacyRedirects() {
		return nil
	}
	if err := r.reconcileLegacyRedirects(ctx, dashboard); err != nil {
		return fmt.Errorf("failed to reconcile legacy dashboard redirects: %w", err)
	}
	return nil
}

func (r *DashboardReconciler) recordLegacyRedirectFailure(cm *conditions.Manager, err error, reason string) {
	cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded),
		conditions.WithError(err),
		conditions.WithReason(reason))
	cm.MarkTrue(string(common.ConditionTypeDegraded),
		conditions.WithError(err),
		conditions.WithReason(reason))
}

// cleanupLegacyResources removes resources that are no longer rendered by the
// current manifests. It is kept for upgrade safety and is idempotent.
func (r *DashboardReconciler) cleanupLegacyResources(ctx context.Context) error {
	logger := log.FromContext(ctx)
	ns := r.ApplicationsNamespace
	var errs []error

	type namedResource struct {
		obj  client.Object
		name string
	}
	namespacedResources := []namedResource{
		{&corev1.ServiceAccount{}, "odh-dashboard-modules"},
		{&corev1.Secret{}, "odh-dashboard-modules-token"},
		{&networkingv1.NetworkPolicy{}, "odh-dashboard-allow-ports"},
		{&corev1.ConfigMap{}, "sidecar-params"},
	}
	for _, nr := range namespacedResources {
		nr.obj.SetName(nr.name)
		nr.obj.SetNamespace(ns)
		if err := r.Delete(ctx, nr.obj); client.IgnoreNotFound(err) != nil {
			errs = append(errs, fmt.Errorf("deleting %T %s: %w", nr.obj, nr.name, err))
		}
	}

	err := errors.Join(append(errs, r.cleanupLegacyDashboardClusterRBAC(ctx))...)
	if err == nil {
		logger.Info("Cleaned up legacy resources")
	}
	return err
}

// cleanupLegacyDashboardClusterRBAC runs during both deployment and teardown,
// including when an upgraded Dashboard starts in Removed state.
func (r *DashboardReconciler) cleanupLegacyDashboardClusterRBAC(ctx context.Context) error {
	var errs []error
	for _, obj := range []client.Object{
		&rbacv1.ClusterRoleBinding{ObjectMeta: metav1.ObjectMeta{Name: "odh-dashboard-modules"}},
		&rbacv1.ClusterRoleBinding{ObjectMeta: metav1.ObjectMeta{Name: "odh-dashboard-monitoring"}},
		&rbacv1.ClusterRoleBinding{ObjectMeta: metav1.ObjectMeta{Name: "rhods-dashboard-monitoring"}},
		&rbacv1.ClusterRole{ObjectMeta: metav1.ObjectMeta{Name: "odh-dashboard-modules"}},
	} {
		if err := r.Delete(ctx, obj); client.IgnoreNotFound(err) != nil {
			errs = append(errs, fmt.Errorf("deleting %T %s: %w", obj, obj.GetName(), err))
		}
	}
	return errors.Join(errs...)
}

// cleanupLegacyBuildsAndImagesRBAC retires the old cluster-scoped role after
// the replacement Role and RoleBinding have been applied. The replacement
// has its own name because a RoleBinding's roleRef is immutable.
func (r *DashboardReconciler) cleanupLegacyBuildsAndImagesRBAC(ctx context.Context) error {
	const roleName = "dsg-cluster-roles"
	binding := &rbacv1.RoleBinding{}
	key := client.ObjectKey{Namespace: r.ApplicationsNamespace, Name: "builds-and-images"}
	if err := r.apiReader().Get(ctx, key, binding); client.IgnoreNotFound(err) != nil {
		return fmt.Errorf("getting legacy builds-and-images RoleBinding: %w", err)
	} else if err == nil && binding.RoleRef == (rbacv1.RoleRef{APIGroup: rbacv1.GroupName, Kind: "ClusterRole", Name: roleName}) {
		if err := r.Delete(ctx, binding, client.Preconditions{UID: &binding.UID}); client.IgnoreNotFound(err) != nil {
			return fmt.Errorf("deleting legacy builds-and-images RoleBinding: %w", err)
		}
	}

	role := &rbacv1.ClusterRole{ObjectMeta: metav1.ObjectMeta{Name: roleName}}
	if err := r.Delete(ctx, role); client.IgnoreNotFound(err) != nil {
		return fmt.Errorf("deleting legacy builds-and-images ClusterRole: %w", err)
	}
	return nil
}

// minNonZeroDuration returns the smallest positive duration, or zero if none exist.
func minNonZeroDuration(durations ...time.Duration) time.Duration {
	var minimum time.Duration
	for _, duration := range durations {
		if duration > 0 && (minimum == 0 || duration < minimum) {
			minimum = duration
		}
	}
	return minimum
}

func (r *DashboardReconciler) reconcileObservability(
	ctx context.Context,
	dashboard *v1alpha1.Dashboard,
	cm *conditions.Manager,
	manifest render.ManifestInfo,
) time.Duration {
	logger := log.FromContext(ctx)

	switch obsErr := deployObservabilityManifests(ctx, r.Client, r.apiReader(), dashboard, manifest, r.Platform, r.ApplicationsNamespace); {
	case obsErr == nil:
		cm.MarkTrue(conditionObservabilityAvailable,
			conditions.WithReason("Deployed"),
			conditions.WithMessage("Observability manifests applied successfully"))
	case errors.Is(obsErr, ErrObservabilityDisabled):
		if err := r.cleanupManagedObservability(ctx, dashboard); err != nil {
			severity := common.ConditionSeverityError
			if dashboard.Spec.ManagementState != common.Removed {
				// Disabled observability must not affect core dashboard readiness,
				// even while its stale resources await cleanup.
				severity = common.ConditionSeverityInfo
			}
			cm.MarkFalse(conditionObservabilityAvailable,
				conditions.WithError(err),
				conditions.WithReason("CleanupFailed"),
				conditions.WithSeverity(severity))
			logger.Error(err, "Failed to clean up disabled observability resources")
			return observabilityRetryInterval
		}
		cm.MarkFalse(conditionObservabilityAvailable,
			conditions.WithReason("Disabled"),
			conditions.WithMessage("Observability is not enabled"),
			conditions.WithSeverity(common.ConditionSeverityInfo))
	case errors.Is(obsErr, ErrPersesServiceRequired):
		cm.MarkFalse(conditionObservabilityAvailable,
			conditions.WithReason("InvalidConfig"),
			conditions.WithError(obsErr))
		logger.Error(obsErr, "Observability is enabled but PersesService is not configured")
	case errors.Is(obsErr, ErrPersesCRDNotFound):
		cm.MarkFalse(conditionObservabilityAvailable,
			conditions.WithReason("PersesCRDNotFound"),
			conditions.WithMessage("PersesDashboard CRD is not installed; install Cluster Observability Operator"),
			conditions.WithSeverity(common.ConditionSeverityInfo))
		logger.Info("PersesDashboard CRD not found, skipping observability deployment")
		return observabilityRetryInterval
	default:
		cm.MarkFalse(conditionObservabilityAvailable,
			conditions.WithError(obsErr),
			conditions.WithReason("DeployFailed"))
		logger.Error(obsErr, "Failed to deploy observability manifests")
		return observabilityRetryInterval
	}
	return 0
}

func (r *DashboardReconciler) reconcileURL(
	ctx context.Context,
	dashboard *v1alpha1.Dashboard,
	cm *conditions.Manager,
) string {
	logger := log.FromContext(ctx)

	url, err := extractDashboardURL(ctx, r.apiReader(), dashboard, r.ApplicationsNamespace, r.Platform)

	switch {
	case errors.Is(err, ErrDashboardRouteNotReady):
		cm.MarkFalse(string(common.ConditionTypeDegraded),
			conditions.WithReason("RouteNotReady"),
			conditions.WithMessage("Legacy Dashboard Route is not admitted"),
			conditions.WithSeverity(common.ConditionSeverityInfo))
		logger.Info("Legacy Dashboard Route is not available; Dashboard availability is reported through Deployment and HTTPRoute")
		return dashboard.Status.URL
	case err != nil:
		cm.MarkFalse(string(common.ConditionTypeDegraded),
			conditions.WithReason("URLExtractionFailed"),
			conditions.WithError(err),
			conditions.WithSeverity(common.ConditionSeverityInfo))
		logger.Error(err, "Failed to extract legacy Dashboard Route URL; Dashboard availability is reported through Deployment and HTTPRoute")
		return dashboard.Status.URL
	default:
		cm.MarkFalse(string(common.ConditionTypeDegraded),
			conditions.WithReason("NoDegradation"),
			conditions.WithMessage("All sub-modules healthy"),
			conditions.WithSeverity(common.ConditionSeverityInfo))
		dashboard.Status.URL = url
		return url
	}
}

func (r *DashboardReconciler) reconcileDegradedCondition(
	cm *conditions.Manager,
	statuses map[string]v1alpha1.ModuleStatus,
) {
	degradedModules := 0
	for _, ns := range statuses {
		if ns.Phase == v1alpha1.ModulePhaseDegraded {
			degradedModules++
		}
	}
	if degradedModules > 0 {
		cm.MarkTrue(string(common.ConditionTypeDegraded),
			conditions.WithReason("ModulesDegraded"),
			conditions.WithMessage("%d module(s) degraded", degradedModules),
			conditions.WithSeverity(common.ConditionSeverityError))
		// Degraded is a negative-polarity condition. The condition manager only
		// rolls up false/unknown dependents, so explicitly make Ready unhappy when
		// Degraded=True.
		cm.MarkFalse(string(common.ConditionTypeReady),
			conditions.WithReason("ModulesDegraded"),
			conditions.WithMessage("%d module(s) degraded", degradedModules))
	}
}

// cleanupRayDashboardGatewayRBAC deletes the Gateway Role/RoleBinding remapped
// into openshift-ingress. OwnerReference GC does not run across namespaces, so
// these must be removed explicitly on Dashboard teardown.
func (r *DashboardReconciler) cleanupRayDashboardGatewayRBAC(ctx context.Context) error {
	logger := log.FromContext(ctx)

	role := &rbacv1.Role{}
	role.SetName(rayDataScienceGatewayRBACName)
	role.SetNamespace(dataScienceGatewayNamespace)
	logger.Info("Deleting remapped Ray Gateway Role", "name", role.GetName(), "namespace", role.GetNamespace())
	if err := r.Delete(ctx, role); client.IgnoreNotFound(err) != nil {
		return fmt.Errorf("deleting Role %s/%s: %w", dataScienceGatewayNamespace, rayDataScienceGatewayRBACName, err)
	}

	rb := &rbacv1.RoleBinding{}
	rb.SetName(rayDataScienceGatewayRBACName)
	rb.SetNamespace(dataScienceGatewayNamespace)
	logger.Info("Deleting remapped Ray Gateway RoleBinding", "name", rb.GetName(), "namespace", rb.GetNamespace())
	if err := r.Delete(ctx, rb); client.IgnoreNotFound(err) != nil {
		return fmt.Errorf("deleting RoleBinding %s/%s: %w", dataScienceGatewayNamespace, rayDataScienceGatewayRBACName, err)
	}

	return nil
}

// cleanupCrossNamespaceResources explicitly removes resources on soft removal
// as well as CR deletion. Observability remains shared while the portal needs it.
func (r *DashboardReconciler) cleanupCrossNamespaceResources(ctx context.Context, dashboard *v1alpha1.Dashboard, preserveObservability bool) error {
	if err := r.cleanupNamespacedRBAC(ctx, dashboard); err != nil {
		return fmt.Errorf("namespaced RBAC cleanup: %w", err)
	}

	if err := r.cleanupRayDashboardGatewayRBAC(ctx); err != nil {
		return err
	}
	if err := r.cleanupDataConnectHubGatewayRBAC(ctx, ""); err != nil {
		return fmt.Errorf("DCH gateway RBAC cleanup: %w", err)
	}
	if preserveObservability {
		return nil
	}
	return r.cleanupManagedObservability(ctx, dashboard)
}

func (r *DashboardReconciler) cleanupManagedObservability(ctx context.Context, dashboard *v1alpha1.Dashboard) error {
	// The service reference may be removed when observability is disabled. Find
	// labeled resources across namespaces without relying on the current spec.
	if err := r.cleanupObservabilityResources(ctx, false, client.MatchingLabels{
		labels.PlatformPartOf: strings.ToLower(v1alpha1.DashboardKind),
		moduleComponentLabel:  observabilityComponent,
	}); err != nil {
		return err
	}
	// In the applications namespace, broad legacy-label cleanup would also
	// remove core resources. Limit it to known observability kinds and names.
	if r.ApplicationsNamespace != "" {
		if err := r.cleanupObservabilityResources(ctx, true, client.InNamespace(r.ApplicationsNamespace), client.MatchingLabels{
			labels.PlatformPartOf: strings.ToLower(v1alpha1.DashboardKind),
		}); err != nil {
			return err
		}
	}

	obsNS := ""
	if dashboard.Spec.Observability != nil &&
		dashboard.Spec.Observability.PersesService != nil {
		obsNS = dashboard.Spec.Observability.PersesService.Namespace
	}

	if obsNS == "" {
		obsNS = r.monitoringNamespace()
	}

	if obsNS == "" || obsNS == r.ApplicationsNamespace {
		return nil
	}

	// Older observability resources have no component label. The namespace may
	// also contain the operator or other dashboard resources, so recognize legacy
	// resources by kind and name just as in the applications namespace.
	legacySelector, err := metav1.LabelSelectorAsSelector(&metav1.LabelSelector{
		MatchLabels: map[string]string{
			labels.PlatformPartOf: strings.ToLower(v1alpha1.DashboardKind),
		},
		MatchExpressions: []metav1.LabelSelectorRequirement{{
			Key:      moduleComponentLabel,
			Operator: metav1.LabelSelectorOpDoesNotExist,
		}},
	})
	if err != nil {
		return fmt.Errorf("creating legacy observability selector: %w", err)
	}
	return r.cleanupObservabilityResources(ctx, true, client.InNamespace(obsNS), client.MatchingLabelsSelector{Selector: legacySelector})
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
		return obj.Name == "dashboard-perses-access"
	case *unstructured.Unstructured:
		if obj.GroupVersionKind() != persesdashboardGVK.GroupVersion().WithKind("PersesDashboard") {
			return false
		}
		return obj.GetName() == "dashboard-0-cluster-admin" || obj.GetName() == "dashboard-1-model" || obj.GetName() == "dashboard-1-model-admin"
	default:
		return false
	}
}

func (r *DashboardReconciler) cleanupObservabilityResources(ctx context.Context, legacyOnly bool, opts ...client.ListOption) error {
	logger := log.FromContext(ctx)
	operatorResources := operatorOwnedResources()
	shouldDelete := func(resource client.Object, kind string) bool {
		// Chart resource names are configurable and may overlap observability
		// names. Never remove the operator's own resources, even if mislabeled.
		if resource.GetNamespace() == r.Namespace && isOperatorOwned(operatorResources, kind, resource.GetName()) {
			return false
		}
		return !legacyOnly || isLegacyObservabilityResource(resource)
	}

	var svcs corev1.ServiceList
	if err := r.apiReader().List(ctx, &svcs, opts...); err != nil {
		return fmt.Errorf("listing observability services: %w", err)
	}
	for i := range svcs.Items {
		if !shouldDelete(&svcs.Items[i], "Service") {
			continue
		}
		obsNS := svcs.Items[i].Namespace
		logger.Info("Deleting cross-namespace service", "name", svcs.Items[i].Name, "namespace", obsNS)
		if err := r.Delete(ctx, &svcs.Items[i]); client.IgnoreNotFound(err) != nil {
			return fmt.Errorf("deleting service %s/%s: %w", obsNS, svcs.Items[i].Name, err)
		}
	}

	var cms corev1.ConfigMapList
	if err := r.apiReader().List(ctx, &cms, opts...); err != nil {
		return fmt.Errorf("listing observability configmaps: %w", err)
	}
	for i := range cms.Items {
		if !shouldDelete(&cms.Items[i], "ConfigMap") {
			continue
		}
		obsNS := cms.Items[i].Namespace
		logger.Info("Deleting cross-namespace configmap", "name", cms.Items[i].Name, "namespace", obsNS)
		if err := r.Delete(ctx, &cms.Items[i]); client.IgnoreNotFound(err) != nil {
			return fmt.Errorf("deleting configmap %s/%s: %w", obsNS, cms.Items[i].Name, err)
		}
	}

	var netpols networkingv1.NetworkPolicyList
	if err := r.apiReader().List(ctx, &netpols, opts...); err != nil {
		return fmt.Errorf("listing observability networkpolicies: %w", err)
	}
	for i := range netpols.Items {
		if !shouldDelete(&netpols.Items[i], "NetworkPolicy") {
			continue
		}
		obsNS := netpols.Items[i].Namespace
		logger.Info("Deleting cross-namespace networkpolicy", "name", netpols.Items[i].Name, "namespace", obsNS)
		if err := r.Delete(ctx, &netpols.Items[i]); client.IgnoreNotFound(err) != nil {
			return fmt.Errorf("deleting networkpolicy %s/%s: %w", obsNS, netpols.Items[i].Name, err)
		}
	}

	var roles rbacv1.RoleList
	if err := r.apiReader().List(ctx, &roles, opts...); err != nil {
		return fmt.Errorf("listing observability roles: %w", err)
	}
	for i := range roles.Items {
		if !shouldDelete(&roles.Items[i], "Role") {
			continue
		}
		if err := r.Delete(ctx, &roles.Items[i]); client.IgnoreNotFound(err) != nil {
			return fmt.Errorf("deleting observability Role %s/%s: %w", roles.Items[i].Namespace, roles.Items[i].Name, err)
		}
	}

	var bindings rbacv1.RoleBindingList
	if err := r.apiReader().List(ctx, &bindings, opts...); err != nil {
		return fmt.Errorf("listing observability rolebindings: %w", err)
	}
	for i := range bindings.Items {
		if !shouldDelete(&bindings.Items[i], "RoleBinding") {
			continue
		}
		if err := r.Delete(ctx, &bindings.Items[i]); client.IgnoreNotFound(err) != nil {
			return fmt.Errorf("deleting observability RoleBinding %s/%s: %w", bindings.Items[i].Namespace, bindings.Items[i].Name, err)
		}
	}

	persesList := &unstructured.UnstructuredList{}
	persesList.SetGroupVersionKind(persesdashboardGVK)
	if err := r.apiReader().List(ctx, persesList, opts...); err != nil {
		if !k8serrors.IsNotFound(err) && !meta.IsNoMatchError(err) {
			return fmt.Errorf("listing observability PersesDashboards: %w", err)
		}
	} else {
		for i := range persesList.Items {
			if !shouldDelete(&persesList.Items[i], "PersesDashboard") {
				continue
			}
			obsNS := persesList.Items[i].GetNamespace()
			logger.Info("Deleting cross-namespace PersesDashboard", "name", persesList.Items[i].GetName(), "namespace", obsNS)
			if err := r.Delete(ctx, &persesList.Items[i]); client.IgnoreNotFound(err) != nil {
				return fmt.Errorf("deleting PersesDashboard %s/%s: %w", obsNS, persesList.Items[i].GetName(), err)
			}
		}
	}

	return nil
}

// dashboardClusterRBACName matches the exact names rendered by the core and
// module bundles. Bootstrap RBAC and independently managed operands have
// different names and lifecycles.
func dashboardClusterRBACName(kind, name string) bool {
	switch name {
	case "odh-dashboard", "rhods-dashboard", "fetch-ray-dashboard-gatewayconfig":
		return true // Both kinds.
	case "aggregate-agent-sandbox-permissions", "aggregate-hardware-profiles-permissions":
		return kind == "ClusterRole"
	case "odh-dashboard-auth-delegator", "rhods-dashboard-auth-delegator":
		return kind == "ClusterRoleBinding"
	}
	for _, mod := range moduleRegistry {
		if name == mod.clusterRBACName() {
			return true
		}
	}
	return false
}

// teardownManagedResources deletes all resources labeled with
// platform.opendatahub.io/part-of=dashboard in the applications namespace,
// and cleans up cross-namespace resources.
// teardownResult distinguishes expected asynchronous cleanup from API failures.
// A pending workload keeps its NetworkPolicies so that isolation remains in
// force until all of its Pods have terminated.
type teardownResult struct {
	Pending bool
}

type workloadTerminationState int

const (
	workloadTerminationSafe workloadTerminationState = iota
	workloadTerminationPending
)

// confirmDeletableWorkloadsTerminated determines whether it is safe to remove
// NetworkPolicies for the dashboard resources selected for teardown. It uses a
// direct API reader: a stale cache must never turn an unknown workload state
// into permission to remove an isolation policy.
func (r *DashboardReconciler) confirmDeletableWorkloadsTerminated(
	ctx context.Context,
	matchLabels client.MatchingLabels,
	inNamespace client.InNamespace,
	operatorResources map[string]bool,
	shouldPreserve func(client.Object) bool,
) (workloadTerminationState, error) {
	reader := r.apiReader()
	var deployments appsv1.DeploymentList
	if err := reader.List(ctx, &deployments, matchLabels, inNamespace); err != nil {
		return workloadTerminationPending, fmt.Errorf("confirming Deployment removal before deleting NetworkPolicies: %w", err)
	}
	for i := range deployments.Items {
		deployment := &deployments.Items[i]
		if !isOperatorOwned(operatorResources, "Deployment", deployment.Name) && !shouldPreserve(deployment) {
			return workloadTerminationPending, nil
		}
	}

	var pods corev1.PodList
	if err := reader.List(ctx, &pods, matchLabels, inNamespace); err != nil {
		return workloadTerminationPending, fmt.Errorf("confirming Pod removal before deleting NetworkPolicies: %w", err)
	}
	for i := range pods.Items {
		if !shouldPreserve(&pods.Items[i]) {
			return workloadTerminationPending, nil
		}
	}

	return workloadTerminationSafe, nil
}

func (r *DashboardReconciler) teardownManagedResources(ctx context.Context, dashboard *v1alpha1.Dashboard, statuses map[string]v1alpha1.ModuleStatus, preserveObservability, cleanupCrossNamespace bool) (teardownResult, error) {
	logger := log.FromContext(ctx)
	maasPortalRequiredModules := maasPortalRequiredModuleSlugs(&dashboard.Spec, statuses)
	shouldPreserve := func(resource client.Object) bool {
		component := resource.GetLabels()[moduleComponentLabel]
		return maasPortalRequiredModules[component] || (preserveObservability &&
			(component == observabilityComponent || isLegacyObservabilityResource(resource)))
	}

	matchLabels := client.MatchingLabels{
		labels.PlatformPartOf: strings.ToLower(v1alpha1.DashboardKind),
	}
	inNamespace := client.InNamespace(r.ApplicationsNamespace)

	// The operator's own Helm chart stamps platform.opendatahub.io/part-of=dashboard
	// (commonLabels) onto every resource it renders — including the webhook Service and
	// the operator ConfigMap, both of which land in the applications namespace. Teardown
	// must skip these by kind+name so it never deletes operator-owned resources (e.g. deleting
	// the webhook Service breaks the failurePolicy: Fail ValidatingWebhookConfiguration).
	operatorResources := operatorOwnedResources()

	deleteTyped := func(reader client.Reader, list client.ObjectList, kind string, opts ...client.ListOption) error {
		if err := reader.List(ctx, list, opts...); err != nil {
			return fmt.Errorf("listing %s: %w", kind, err)
		}

		var deleteErr error
		items := extractItems(list)
		for i := range items {
			if isOperatorOwned(operatorResources, kind, items[i].GetName()) || shouldPreserve(items[i]) {
				continue
			}
			logger.Info("Deleting managed resource", "kind", kind, "name", items[i].GetName())
			if err := r.Delete(ctx, items[i]); client.IgnoreNotFound(err) != nil {
				deleteErr = errors.Join(deleteErr, fmt.Errorf("deleting %s %s: %w", kind, items[i].GetName(), err))
			}
		}

		return deleteErr
	}
	deleteDeployments := func() error {
		var deployments appsv1.DeploymentList
		if err := r.List(ctx, &deployments, matchLabels, inNamespace); err != nil {
			return fmt.Errorf("listing Deployments: %w", err)
		}

		var deleteErr error
		for i := range deployments.Items {
			deployment := &deployments.Items[i]
			if isOperatorOwned(operatorResources, "Deployment", deployment.Name) || shouldPreserve(deployment) {
				continue
			}
			logger.Info("Deleting managed resource", "kind", "Deployment", "name", deployment.Name)
			if err := r.Delete(ctx, deployment, client.PropagationPolicy(metav1.DeletePropagationForeground)); client.IgnoreNotFound(err) != nil {
				deleteErr = errors.Join(deleteErr, fmt.Errorf("deleting Deployment %s: %w", deployment.Name, err))
			}
		}

		return deleteErr
	}
	var teardownErr error
	record := func(err error) {
		if err != nil {
			teardownErr = errors.Join(teardownErr, err)
		}
	}

	// Remove ingress before its backend workloads. Gateway API is optional on
	// supported platforms, so a missing HTTPRoute mapping must not block teardown.
	httpRoutes := &unstructured.UnstructuredList{}
	httpRoutes.SetGroupVersionKind(gatewayv1.SchemeGroupVersion.WithKind("HTTPRouteList"))
	if err := deleteTyped(r.apiReader(), httpRoutes, "HTTPRoute", matchLabels, inNamespace); err != nil && !meta.IsNoMatchError(err) {
		record(err)
	}

	// XKS owns exactly one cert-manager Certificate. Delete it directly rather
	// than sweeping labelled Certificates so the controller's RBAC can remain
	// restricted to that fixed serving-certificate identity.
	if r.Platform == cluster.XKS {
		xksCertificate := &unstructured.Unstructured{}
		xksCertificate.SetGroupVersionKind(certificateGVK)
		xksCertificate.SetNamespace(r.ApplicationsNamespace)
		xksCertificate.SetName(rhaiiDashboardTLSName)
		if err := r.Delete(ctx, xksCertificate); client.IgnoreNotFound(err) != nil && !meta.IsNoMatchError(err) {
			record(fmt.Errorf("deleting XKS Certificate %s: %w", rhaiiDashboardTLSName, err))
		}
	}

	var pdbs policyv1.PodDisruptionBudgetList
	record(deleteTyped(r, &pdbs, "PodDisruptionBudget", matchLabels, inNamespace))

	deploymentCleanupErr := deleteDeployments()
	record(deploymentCleanupErr)

	var services corev1.ServiceList
	record(deleteTyped(r, &services, "Service", matchLabels, inNamespace))

	var configmaps corev1.ConfigMapList
	record(deleteTyped(r.apiReader(), &configmaps, "ConfigMap", matchLabels, inNamespace))

	// ServiceAccounts are cached as metadata-only, so sweep them through the
	// metadata informer rather than a full-object list.
	record(deleteTyped(r, newMetadataList(serviceAccountListGVK), "ServiceAccount", matchLabels, inNamespace))

	var secrets corev1.SecretList
	record(deleteTyped(r.apiReader(), &secrets, "Secret", matchLabels, inNamespace))
	if r.Platform == cluster.XKS {
		// cert-manager does not label a Certificate's output Secret by default,
		// so the label sweep above cannot select the XKS serving credential.
		xksTLSSecret := &corev1.Secret{ObjectMeta: metav1.ObjectMeta{
			Name:      rhaiiDashboardTLSName,
			Namespace: r.ApplicationsNamespace,
		}}
		if err := r.Delete(ctx, xksTLSSecret); client.IgnoreNotFound(err) != nil {
			record(fmt.Errorf("deleting XKS dashboard TLS Secret: %w", err))
		}
	}

	// NetworkPolicies are protective controls. Retain them until an
	// authoritative read confirms that every workload selected for deletion has
	// terminated. A Deployment can disappear before Kubernetes garbage-collects
	// its ReplicaSets and Pods.
	workloadsPending := false
	if deploymentCleanupErr == nil {
		termination, err := r.confirmDeletableWorkloadsTerminated(ctx, matchLabels, inNamespace, operatorResources, shouldPreserve)
		if err != nil {
			record(err)
		} else if termination == workloadTerminationPending {
			workloadsPending = true
		} else {
			var networkPolicies networkingv1.NetworkPolicyList
			record(deleteTyped(r, &networkPolicies, "NetworkPolicy", matchLabels, inNamespace))
		}
	}

	var roles rbacv1.RoleList
	record(deleteTyped(r, &roles, "Role", matchLabels, inNamespace))

	var roleBindings rbacv1.RoleBindingList
	record(deleteTyped(r, &roleBindings, "RoleBinding", matchLabels, inNamespace))

	var clusterRoles rbacv1.ClusterRoleList
	if err := r.List(ctx, &clusterRoles, matchLabels); err != nil {
		return teardownResult{}, fmt.Errorf("listing ClusterRoles: %w", err)
	}
	for i := range clusterRoles.Items {
		cr := &clusterRoles.Items[i]
		if !dashboardClusterRBACName("ClusterRole", cr.Name) || shouldPreserve(cr) {
			continue
		}
		logger.Info("Deleting managed resource", "kind", "ClusterRole", "name", cr.Name)
		if err := r.Delete(ctx, cr); client.IgnoreNotFound(err) != nil {
			return teardownResult{}, fmt.Errorf("deleting ClusterRole %s: %w", cr.Name, err)
		}
	}

	var clusterRoleBindings rbacv1.ClusterRoleBindingList
	if err := r.List(ctx, &clusterRoleBindings, matchLabels); err != nil {
		return teardownResult{}, fmt.Errorf("listing ClusterRoleBindings: %w", err)
	}
	for i := range clusterRoleBindings.Items {
		crb := &clusterRoleBindings.Items[i]
		if !dashboardClusterRBACName("ClusterRoleBinding", crb.Name) || shouldPreserve(crb) {
			continue
		}
		logger.Info("Deleting managed resource", "kind", "ClusterRoleBinding", "name", crb.Name)
		if err := r.Delete(ctx, crb); client.IgnoreNotFound(err) != nil {
			return teardownResult{}, fmt.Errorf("deleting ClusterRoleBinding %s: %w", crb.Name, err)
		}
	}

	if err := r.cleanupLegacyDashboardClusterRBAC(ctx); err != nil {
		return teardownResult{}, err
	}

	if err := r.cleanupLegacyBuildsAndImagesRBAC(ctx); err != nil {
		return teardownResult{}, err
	}

	// ConsoleLinks are cluster-scoped and have no Go type, so they are listed
	// as unstructured. Only the core dashboard link (rhodslink/odhlink) carries
	// part-of=dashboard and is matched here. Guard against clusters where the
	// ConsoleLink CRD is not installed (non-OpenShift).
	consoleLinks := &unstructured.UnstructuredList{}
	consoleLinks.SetGroupVersionKind(consoleLinkListGVK)
	if err := deleteTyped(r.apiReader(), consoleLinks, "ConsoleLink", matchLabels); err != nil && !meta.IsNoMatchError(err) {
		record(err)
	}

	if cleanupCrossNamespace {
		if err := r.cleanupCrossNamespaceResources(ctx, dashboard, preserveObservability); err != nil {
			record(fmt.Errorf("cross-namespace cleanup: %w", err))
		}
	}

	return teardownResult{Pending: workloadsPending}, teardownErr
}

// extractItems returns the slice of client.Object from a supported list.
func extractItems(list client.ObjectList) []client.Object {
	switch l := list.(type) {
	case *metav1.PartialObjectMetadataList:
		items := make([]client.Object, len(l.Items))
		for i := range l.Items {
			items[i] = &l.Items[i]
		}
		return items
	case *unstructured.UnstructuredList:
		items := make([]client.Object, len(l.Items))
		for i := range l.Items {
			items[i] = &l.Items[i]
		}
		return items
	case *gatewayv1.HTTPRouteList:
		items := make([]client.Object, len(l.Items))
		for i := range l.Items {
			items[i] = &l.Items[i]
		}
		return items
	case *policyv1.PodDisruptionBudgetList:
		items := make([]client.Object, len(l.Items))
		for i := range l.Items {
			items[i] = &l.Items[i]
		}
		return items
	case *appsv1.DeploymentList:
		items := make([]client.Object, len(l.Items))
		for i := range l.Items {
			items[i] = &l.Items[i]
		}
		return items
	case *corev1.ServiceList:
		items := make([]client.Object, len(l.Items))
		for i := range l.Items {
			items[i] = &l.Items[i]
		}
		return items
	case *corev1.ConfigMapList:
		items := make([]client.Object, len(l.Items))
		for i := range l.Items {
			items[i] = &l.Items[i]
		}
		return items
	case *corev1.ServiceAccountList:
		items := make([]client.Object, len(l.Items))
		for i := range l.Items {
			items[i] = &l.Items[i]
		}
		return items
	case *corev1.SecretList:
		items := make([]client.Object, len(l.Items))
		for i := range l.Items {
			items[i] = &l.Items[i]
		}
		return items
	case *networkingv1.NetworkPolicyList:
		items := make([]client.Object, len(l.Items))
		for i := range l.Items {
			items[i] = &l.Items[i]
		}
		return items
	case *rbacv1.RoleList:
		items := make([]client.Object, len(l.Items))
		for i := range l.Items {
			items[i] = &l.Items[i]
		}
		return items
	case *rbacv1.RoleBindingList:
		items := make([]client.Object, len(l.Items))
		for i := range l.Items {
			items[i] = &l.Items[i]
		}
		return items
	case *rbacv1.ClusterRoleList:
		items := make([]client.Object, len(l.Items))
		for i := range l.Items {
			items[i] = &l.Items[i]
		}
		return items
	case *rbacv1.ClusterRoleBindingList:
		items := make([]client.Object, len(l.Items))
		for i := range l.Items {
			items[i] = &l.Items[i]
		}
		return items
	default:
		return nil
	}
}
