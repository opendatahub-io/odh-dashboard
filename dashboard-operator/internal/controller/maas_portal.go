package controller

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"path/filepath"
	"slices"
	"time"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	networkingv1 "k8s.io/api/networking/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/log"
	gatewayv1 "sigs.k8s.io/gateway-api/apis/v1"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/controller/conditions"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/deploy"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/metadata/labels"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/render"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/render/kustomize"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

const conditionMaaSPortalAvailable = "MaaSPortalAvailable"

const maasPortalRetryInterval = time.Minute

// Reasons reported by the MaaS Portal availability condition.
const (
	reasonMaaSPortalMigrationPending          = "MigrationPending"
	reasonMaaSPortalCleanupPending            = "CleanupPending"
	reasonMaaSPortalMigrationCleanupFailed    = "MaaSPortalMigrationCleanupFailed"
	reasonMaaSPortalDeployed                  = "Deployed"
	reasonMaaSPortalDisabled                  = "Disabled"
	reasonMaaSPortalCleanupFailed             = "MaaSPortalCleanupFailed"
	reasonMaaSPortalDeployFailed              = "MaaSPortalDeployFailed"
	reasonMaaSPortalDeploymentUnavailable     = "MaaSPortalDeploymentUnavailable"
	reasonMaaSPortalDomainRequired            = "MaaSPortalDomainRequired"
	reasonMaaSPortalFederationConfigMapFailed = "MaaSPortalFederationConfigMapFailed"
	reasonMaaSPortalRouteNotReady             = "MaaSPortalRouteNotReady"
	reasonMaaSPortalRouteUnavailable          = "MaaSPortalRouteUnavailable"
	reasonMaaSPortalRequiredModuleUnavailable = "MaaSPortalRequiredModuleUnavailable"
	reasonMaaSPortalUnsupportedPlatform       = "UnsupportedPlatform"
)

const (
	maasPortalDeploymentName      = "maas-portal"
	maasPortalSourceDirectory     = "maas-portal"
	maasPortalParamsConfigMapName = "maas-portal-params"
	maasPortalPartOf              = maasPortalDeploymentName
	maasPortalGatewayName         = "data-science-gateway"
	maasPortalBasePath            = "/maas-portal/"
	// maasPortalBrandRBACName names the portal Role and RoleBinding that grant
	// get on the brand ConfigMap (manifests/distributions/maas-portal).
	maasPortalBrandRBACName = "maas-portal-dashboard-brand"
	// brandConfigMapName is the brand ConfigMap in the applications namespace.
	// The operator never creates or changes it.
	brandConfigMapName = "dashboard-brand-default"
)

var ErrMaaSPortalUnsupportedPlatform = errors.New("MaaS Portal is supported only on RHOAI")

func maasPortalManifestInfo(basePath string) render.ManifestInfo {
	return render.ManifestInfo{
		Path:       basePath,
		ContextDir: "distributions",
		SourcePath: maasPortalSourceDirectory,
	}
}

func maasPortalURL(domain string) (string, bool) {
	if domain == "" {
		return "", false
	}
	return fmt.Sprintf("https://%s%s", domain, maasPortalBasePath), true
}

// reconcileMaaSPortalOperandWithError applies federation configuration before
// reconciling the portal bundle and availability in either core management state.
// If observability detection failed, preserve only the existing Perses entry.
func (r *DashboardReconciler) reconcileMaaSPortalOperandWithError(
	ctx context.Context,
	dashboard *v1alpha1.Dashboard,
	cm *conditions.Manager,
	statuses map[string]v1alpha1.ModuleStatus,
	observabilityKnown bool,
) (time.Duration, error) {
	var operationErr error
	if err := r.deployMaaSPortalFederationConfigMap(ctx, dashboard, statuses, observabilityKnown); err != nil {
		r.markMaaSPortalFederationConfigMapFailed(cm, err)
		log.FromContext(ctx).Error(err, "Failed to deploy MaaS Portal federation ConfigMap")
		operationErr = errors.Join(operationErr, fmt.Errorf("deploy MaaS Portal federation ConfigMap: %w", err))
	}
	retryAfter, portalErr := r.reconcileMaaSPortalWithError(ctx, dashboard, cm, statuses)
	operationErr = errors.Join(operationErr, portalErr)
	if operationErr != nil && retryAfter == 0 {
		retryAfter = maasPortalRetryInterval
	}
	return retryAfter, operationErr
}

// reconcileMaaSPortalWithError independently manages the portal bundle. Its
// resources are deliberately labeled separately from the dashboard so core
// teardown cannot prune a portal that remains desired.
func (r *DashboardReconciler) reconcileMaaSPortalWithError(ctx context.Context, dashboard *v1alpha1.Dashboard, cm *conditions.Manager, statuses map[string]v1alpha1.ModuleStatus) (time.Duration, error) {
	portal := effectiveMaaSPortal(dashboard.Spec)
	backfillMaaSPortalURL(&dashboard.Status)
	if portal == nil || portal.ManagementState != "Managed" {
		return r.reconcileRemovedMaaSPortalWithError(ctx, dashboard, cm)
	}
	if !maasPortalSupportedPlatform(r.Platform) {
		return r.reconcileUnsupportedMaaSPortalWithError(ctx, dashboard, cm)
	}
	gatewayDomain := portalGatewayDomain(dashboard)
	url, ok := maasPortalURL(gatewayDomain)
	if !ok {
		cm.MarkFalse(conditionMaaSPortalAvailable, conditions.WithReason(reasonMaaSPortalDomainRequired), conditions.WithMessage("MaaS Portal is enabled but gateway domain is not set"))
		return maasPortalRetryInterval, nil
	}
	migration, err := r.deployMaaSPortalBundle(ctx, dashboard)
	if err != nil {
		// The module and federation steps run before the bundle. Preserve their
		// specific failure conditions instead of replacing them with a generic
		// bundle-apply failure, while still applying the portal's desired bundle.
		if maasPortalUnavailable(cm) {
			log.FromContext(ctx).Error(err, "MaaS Portal bundle deploy failed (prior condition takes precedence)")
			return maasPortalRetryInterval, fmt.Errorf("deploy MaaS Portal bundle: %w", err)
		}
		cm.MarkFalse(conditionMaaSPortalAvailable,
			conditions.WithReason(reasonMaaSPortalDeployFailed),
			conditions.WithMessage("MaaS Portal deployment failed: %s", err))
		return maasPortalRetryInterval, fmt.Errorf("deploy MaaS Portal bundle: %w", err)
	}
	if migration.Pending {
		if !maasPortalUnavailable(cm) {
			cm.MarkFalse(conditionMaaSPortalAvailable, conditions.WithReason(reasonMaaSPortalMigrationPending),
				conditions.WithMessage("Waiting for the updated MaaS Portal rollout or legacy HTTPRoute deletion"))
		}
		return maasPortalRetryInterval, nil
	}
	// Do not publish a newly derived URL until all portal readiness checks pass.
	// This preserves the previous endpoint while an update is still unavailable.
	retryAfter := r.reconcileMaaSPortalAvailability(ctx, dashboard, cm, statuses)
	if retryAfter == 0 {
		// Capture pre-cleanup existence so deleting the legacy Deployment still
		// triggers another reconciliation to remove temporary network-policy peers.
		legacyDeployment, err := legacyMaaSPortalDeploymentExists(ctx, r.apiReader(), r.ApplicationsNamespace)
		if err == nil {
			migration, err = r.deleteLegacyMaaSPortalResources(ctx)
		}
		if err != nil {
			cm.MarkFalse(conditionMaaSPortalAvailable,
				conditions.WithReason(reasonMaaSPortalMigrationCleanupFailed),
				conditions.WithMessage("Legacy MaaS Portal cleanup failed: %s", err))
			return maasPortalRetryInterval, fmt.Errorf("cleanup legacy MaaS Portal resources: %w", err)
		}
		// Serving readiness has passed. Asynchronous legacy deletion must not
		// hide the available portal or delay publishing its current URL.
		setMaaSPortalURL(&dashboard.Status, url)
		if migration.Pending || legacyDeployment {
			// Re-render shared policies without temporary legacy peers even if
			// the old Deployment had no owner reference to trigger a watch.
			return maasPortalRetryInterval, nil
		}
	}
	return retryAfter, nil
}

func (r *DashboardReconciler) reconcileRemovedMaaSPortal(ctx context.Context, dashboard *v1alpha1.Dashboard, cm *conditions.Manager) time.Duration {
	retryAfter, _ := r.reconcileRemovedMaaSPortalWithError(ctx, dashboard, cm)
	return retryAfter
}

func (r *DashboardReconciler) reconcileRemovedMaaSPortalWithError(ctx context.Context, dashboard *v1alpha1.Dashboard, cm *conditions.Manager) (time.Duration, error) {
	backfillMaaSPortalURL(&dashboard.Status)
	cleanup, err := r.deleteMaaSPortalResources(ctx)
	if err != nil {
		cm.MarkFalse(conditionMaaSPortalAvailable,
			conditions.WithReason(reasonMaaSPortalCleanupFailed),
			conditions.WithMessage("MaaS Portal cleanup failed: %s", err),
			conditions.WithSeverity(common.ConditionSeverityInfo))
		return maasPortalRetryInterval, fmt.Errorf("cleanup MaaS Portal resources: %w", err)
	}
	if cleanup.Pending {
		cm.MarkFalse(conditionMaaSPortalAvailable, conditions.WithReason(reasonMaaSPortalCleanupPending),
			conditions.WithMessage("Waiting for deletion of MaaS Portal resources"),
			conditions.WithSeverity(common.ConditionSeverityInfo))
		return maasPortalRetryInterval, nil
	}
	setMaaSPortalURL(&dashboard.Status, "")
	cm.MarkFalse(conditionMaaSPortalAvailable, conditions.WithReason(reasonMaaSPortalDisabled), conditions.WithMessage("MaaS Portal is not enabled"), conditions.WithSeverity(common.ConditionSeverityInfo))
	return 0, nil
}

func (r *DashboardReconciler) reconcileUnsupportedMaaSPortal(ctx context.Context, dashboard *v1alpha1.Dashboard, cm *conditions.Manager) time.Duration {
	retryAfter, _ := r.reconcileUnsupportedMaaSPortalWithError(ctx, dashboard, cm)
	return retryAfter
}

func (r *DashboardReconciler) reconcileUnsupportedMaaSPortalWithError(ctx context.Context, dashboard *v1alpha1.Dashboard, cm *conditions.Manager) (time.Duration, error) {
	backfillMaaSPortalURL(&dashboard.Status)
	cleanup, err := r.deleteMaaSPortalResources(ctx)
	if err != nil {
		cm.MarkFalse(conditionMaaSPortalAvailable,
			conditions.WithReason(reasonMaaSPortalCleanupFailed),
			conditions.WithMessage("MaaS Portal cleanup failed: %s", err),
			conditions.WithSeverity(common.ConditionSeverityInfo))
		return maasPortalRetryInterval, fmt.Errorf("cleanup MaaS Portal resources: %w", err)
	}
	if cleanup.Pending {
		cm.MarkFalse(conditionMaaSPortalAvailable, conditions.WithReason(reasonMaaSPortalCleanupPending),
			conditions.WithMessage("Waiting for deletion of MaaS Portal resources"),
			conditions.WithSeverity(common.ConditionSeverityInfo))
		return maasPortalRetryInterval, nil
	}
	setMaaSPortalURL(&dashboard.Status, "")
	cm.MarkFalse(conditionMaaSPortalAvailable,
		conditions.WithReason(reasonMaaSPortalUnsupportedPlatform),
		conditions.WithMessage("%s", ErrMaaSPortalUnsupportedPlatform),
		conditions.WithSeverity(common.ConditionSeverityInfo))
	return 0, nil
}

func (r *DashboardReconciler) reconcileMaaSPortalAvailability(ctx context.Context, dashboard *v1alpha1.Dashboard, cm *conditions.Manager, statuses map[string]v1alpha1.ModuleStatus) time.Duration {
	r.setMaaSPortalModuleCondition(cm, dashboard, statuses)
	if maasPortalUnavailable(cm) {
		return maasPortalRetryInterval
	}
	var route gatewayv1.HTTPRoute
	if err := r.Get(ctx, client.ObjectKey{Name: maasPortalDeploymentName, Namespace: r.ApplicationsNamespace}, &route); err != nil {
		cm.MarkFalse(conditionMaaSPortalAvailable,
			conditions.WithReason(reasonMaaSPortalRouteUnavailable),
			conditions.WithMessage("getting MaaS Portal HTTPRoute: %s", err))
		return maasPortalRetryInterval
	}
	if !httpRouteAvailable(&route) {
		cm.MarkFalse(conditionMaaSPortalAvailable,
			conditions.WithReason(reasonMaaSPortalRouteNotReady),
			conditions.WithMessage("MaaS Portal HTTPRoute is not accepted and resolved by Gateway %q", maasPortalGatewayName))
		return maasPortalRetryInterval
	}
	var dep appsv1.Deployment
	if err := r.Get(ctx, client.ObjectKey{Name: maasPortalDeploymentName, Namespace: r.ApplicationsNamespace}, &dep); err != nil || !deploymentAvailable(&dep) {
		if err == nil {
			err = errors.New("deployment is not Available")
		}
		cm.MarkFalse(conditionMaaSPortalAvailable,
			conditions.WithReason(reasonMaaSPortalDeploymentUnavailable),
			conditions.WithMessage("MaaS Portal Deployment is unavailable: %s", err))
		return maasPortalRetryInterval
	}
	cm.MarkTrue(conditionMaaSPortalAvailable, conditions.WithReason(reasonMaaSPortalDeployed), conditions.WithMessage("MaaS Portal is available"))
	return 0
}

func maasPortalSupportedPlatform(platform cluster.Platform) bool {
	return platform == cluster.SelfManagedRhoai || platform == cluster.ManagedRhoai
}

func (r *DashboardReconciler) maasPortalManaged(dashboard *v1alpha1.Dashboard) bool {
	portal := effectiveMaaSPortal(dashboard.Spec)
	return portal != nil && portal.ManagementState == "Managed" &&
		maasPortalSupportedPlatform(r.Platform)
}

// markMaaSPortalUnsupported preserves the projected-CR validation contract
// without granting ODH ownership of MaaS Portal resources.
func markMaaSPortalUnsupported(dashboard *v1alpha1.Dashboard, cm *conditions.Manager) {
	setMaaSPortalURL(&dashboard.Status, "")
	cm.MarkFalse(conditionMaaSPortalAvailable,
		conditions.WithReason(reasonMaaSPortalUnsupportedPlatform),
		conditions.WithMessage("%s", ErrMaaSPortalUnsupportedPlatform),
		conditions.WithSeverity(common.ConditionSeverityInfo))
}

func portalGatewayDomain(d *v1alpha1.Dashboard) string {
	if d.Spec.Gateway != nil {
		return d.Spec.Gateway.Domain
	}
	return ""
}

func (r *DashboardReconciler) deployMaaSPortalBundle(ctx context.Context, dashboard *v1alpha1.Dashboard) (maasPortalMigrationResult, error) {
	resources, err := r.renderMaaSPortalBundle(ctx, dashboard)
	if err != nil {
		return maasPortalMigrationResult{}, err
	}
	workloads, routes := splitMaaSPortalRoutes(resources)
	// Apply the desired image and federation hash before checking the rollout
	// through the API reader. Cutover must wait for this revision's replicas,
	// rather than availability supplied by pods from an earlier revision.
	if err := r.deployMaaSPortalResources(ctx, dashboard, workloads); err != nil {
		return maasPortalMigrationResult{}, fmt.Errorf("deploying MaaS Portal bundle: %w", err)
	}
	if err := r.syncMaaSPortalDeploymentFederationHash(ctx); err != nil {
		return maasPortalMigrationResult{}, err
	}
	return r.deployMaaSPortalRoute(ctx, dashboard, routes)
}

func (r *DashboardReconciler) renderMaaSPortalBundle(ctx context.Context, dashboard *v1alpha1.Dashboard) ([]unstructured.Unstructured, error) {
	m := maasPortalManifestInfo(r.ManifestsBasePath)
	params := readExistingParams(filepath.Join(m.String(), "params.env"))
	maps.Copy(params, resolveImageParams())
	params["dashboard-namespace"] = r.ApplicationsNamespace
	params["operator-namespace"] = r.Namespace
	params["perses-namespace"] = r.maasPortalPersesNamespace(dashboard)
	params["gateway-name"] = maasPortalGatewayName
	params["maas-portal-federation-config"] = maasPortalFederationConfigMapName
	if err := writeParamsEnv(m.String(), params); err != nil {
		return nil, fmt.Errorf("writing MaaS Portal params: %w", err)
	}
	rendered, err := kustomize.NewEngine().Render(m.String(), kustomize.WithNamespace(r.ApplicationsNamespace))
	if err != nil {
		return nil, fmt.Errorf("rendering MaaS Portal bundle: %w", err)
	}
	operatorNamespaces, err := r.existingMaaSPortalOperatorNamespaces(ctx)
	if err != nil {
		return nil, fmt.Errorf("getting operator namespaces: %w", err)
	}
	rendered = setMaaSPortalOperatorSubscriptionNamespaces(rendered, r.Namespace)
	return filterMaaSPortalResources(rendered, operatorNamespaces), nil
}

func splitMaaSPortalRoutes(resources []unstructured.Unstructured) (workloads, routes []unstructured.Unstructured) {
	for i := range resources {
		if resources[i].GetKind() == "HTTPRoute" {
			routes = append(routes, resources[i])
		} else {
			workloads = append(workloads, resources[i])
		}
	}
	return workloads, routes
}

func (r *DashboardReconciler) deployMaaSPortalResources(ctx context.Context, dashboard *v1alpha1.Dashboard, resources []unstructured.Unstructured) error {
	if err := revertServicePortDrift(ctx, r.apiReader(), r.Client, resources); err != nil {
		return fmt.Errorf("repairing MaaS Portal Service port drift: %w", err)
	}
	deployer := deploy.NewDeployer(deploy.WithFieldOwner("dashboard-operator"), deploy.WithLabel(labels.PlatformPartOf, maasPortalPartOf), deploy.WithApplyOrder())
	return deployer.Deploy(ctx, deploy.DeployInput{Client: r.Client, Owner: dashboard,
		Release: deploy.ReleaseInfo{Type: string(r.Platform)}, Resources: resources})
}

func (r *DashboardReconciler) maasPortalPersesNamespace(dashboard *v1alpha1.Dashboard) string {
	if dashboard.Spec.Observability != nil && dashboard.Spec.Observability.PersesService != nil &&
		dashboard.Spec.Observability.PersesService.Namespace != "" {
		return dashboard.Spec.Observability.PersesService.Namespace
	}

	return r.monitoringNamespace()
}

func isPersesAccessApplicationsPeer(partOf string) bool {
	return partOf == maasPortalPartOf ||
		partOf == rhoaiDashboardPartOf ||
		partOf == odhDashboardPartOf
}

// setPersesAccessApplicationsNamespace rewrites dashboard-perses-access peers that
// select in-cluster consumers (dashboard / MaaS portal) so a custom
// applicationsNamespace can reach Perses. Gateway peers are left unchanged.
func setPersesAccessApplicationsNamespace(resources []unstructured.Unstructured, applicationsNamespace string) error {
	if applicationsNamespace == "" {
		return fmt.Errorf("observability applications namespace must not be empty")
	}
	for i := range resources {
		resource := &resources[i]
		if resource.GetKind() != "NetworkPolicy" || resource.GetName() != "dashboard-perses-access" {
			continue
		}
		var policy networkingv1.NetworkPolicy
		if err := runtime.DefaultUnstructuredConverter.FromUnstructured(resource.Object, &policy); err != nil {
			return err
		}
		for ii := range policy.Spec.Ingress {
			for pi := range policy.Spec.Ingress[ii].From {
				peer := &policy.Spec.Ingress[ii].From[pi]
				if peer.PodSelector == nil || peer.NamespaceSelector == nil {
					continue
				}
				partOf := peer.PodSelector.MatchLabels["app.kubernetes.io/part-of"]
				if !isPersesAccessApplicationsPeer(partOf) {
					continue
				}
				if peer.NamespaceSelector.MatchLabels == nil {
					peer.NamespaceSelector.MatchLabels = make(map[string]string)
				}
				peer.NamespaceSelector.MatchLabels["kubernetes.io/metadata.name"] = applicationsNamespace
			}
		}
		object, err := runtime.DefaultUnstructuredConverter.ToUnstructured(&policy)
		if err != nil {
			return err
		}
		resource.Object = object
	}
	return nil
}

// maasPortalCleanup tracks current resource deletion across independent sweeps.
type maasPortalCleanup struct {
	maasPortalMigrationResult
	errs []error
}

func (r *DashboardReconciler) deleteMaaSPortalResources(ctx context.Context) (maasPortalMigrationResult, error) {
	result, err := r.deleteLegacyMaaSPortalResources(ctx)
	cleanup := maasPortalCleanup{maasPortalMigrationResult: result, errs: []error{err}}

	inApplicationsNamespace := client.InNamespace(r.ApplicationsNamespace)
	for _, list := range []client.ObjectList{
		&appsv1.DeploymentList{},
		&corev1.ServiceList{},
		&networkingv1.NetworkPolicyList{},
	} {
		r.cleanupMaaSPortalResourceList(ctx, &cleanup, r, list, inApplicationsNamespace)
	}
	// ServiceAccounts are cached as metadata-only; use the metadata informer.
	r.cleanupMaaSPortalResourceList(ctx, &cleanup, r, newMetadataList(serviceAccountListGVK), inApplicationsNamespace)
	r.cleanupMaaSPortalResourceList(ctx, &cleanup, r.apiReader(), &corev1.ConfigMapList{}, inApplicationsNamespace)
	r.cleanupMaaSPortalResourceList(ctx, &cleanup, r, &rbacv1.ClusterRoleList{})
	r.cleanupMaaSPortalResourceList(ctx, &cleanup, r, &rbacv1.ClusterRoleBindingList{})
	r.cleanupMaaSPortalResourceList(ctx, &cleanup, r, &rbacv1.RoleList{}, inApplicationsNamespace)
	r.cleanupMaaSPortalResourceList(ctx, &cleanup, r, &rbacv1.RoleBindingList{}, inApplicationsNamespace)
	r.cleanupMaaSPortalSubscriptionRBAC(ctx, &cleanup)

	// service-ca creates this Secret without an owner reference or portal labels.
	certificate := &corev1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name: maasPortalDeploymentName + "-tls", Namespace: r.ApplicationsNamespace,
	}}
	r.cleanupMaaSPortalObjects(ctx, &cleanup, certificate)

	routes := &unstructured.UnstructuredList{}
	routes.SetGroupVersionKind(gatewayv1.SchemeGroupVersion.WithKind("HTTPRouteList"))
	r.cleanupMaaSPortalResourceList(ctx, &cleanup, r.apiReader(), routes, inApplicationsNamespace)

	return cleanup.maasPortalMigrationResult, errors.Join(cleanup.errs...)
}

func (r *DashboardReconciler) cleanupMaaSPortalResourceList(ctx context.Context, cleanup *maasPortalCleanup, reader client.Reader, list client.ObjectList, options ...client.ListOption) {
	if err := reader.List(ctx, list, append(options, client.MatchingLabels{labels.PlatformPartOf: maasPortalPartOf})...); err != nil {
		if _, isRouteList := list.(*unstructured.UnstructuredList); !isRouteList || !meta.IsNoMatchError(err) {
			cleanup.errs = append(cleanup.errs, fmt.Errorf("listing MaaS Portal resources (%T): %w", list, err))
		}
		return
	}
	objects := extractItems(list)
	// Portal cluster RBAC has a single reserved name for each kind.
	switch list.(type) {
	case *rbacv1.ClusterRoleList, *rbacv1.ClusterRoleBindingList:
		objects = slices.DeleteFunc(objects, func(obj client.Object) bool {
			return obj.GetName() != maasPortalDeploymentName
		})
	// In the applications namespace the portal's only Role and RoleBinding are
	// the brand grant. Subscription grants have their own sweep.
	case *rbacv1.RoleList, *rbacv1.RoleBindingList:
		objects = slices.DeleteFunc(objects, func(obj client.Object) bool {
			return obj.GetName() != maasPortalBrandRBACName
		})
	// The brand belongs to the admins: a part-of label they add must not make
	// portal cleanup delete it.
	case *corev1.ConfigMapList:
		objects = slices.DeleteFunc(objects, func(obj client.Object) bool {
			return obj.GetName() == brandConfigMapName
		})
	}
	r.cleanupMaaSPortalObjects(ctx, cleanup, objects...)
}

func (r *DashboardReconciler) cleanupMaaSPortalObjects(ctx context.Context, cleanup *maasPortalCleanup, objects ...client.Object) {
	for _, obj := range objects {
		remaining, err := r.deleteMaaSPortalObjectAndWait(ctx, obj)
		cleanup.Pending = cleanup.Pending || remaining
		cleanup.errs = append(cleanup.errs, err)
	}
}

// maasPortalUnavailable reports whether an earlier reconciliation step
// has already recorded the primary reason the portal is unavailable.
func maasPortalUnavailable(cm *conditions.Manager) bool {
	condition := cm.GetCondition(conditionMaaSPortalAvailable)
	return condition != nil && condition.Status == metav1.ConditionFalse
}

// setMaaSPortalModuleCondition makes missing MaaS Portal dependencies
// actionable without coupling shared-module logic to a URL model.
func (r *DashboardReconciler) setMaaSPortalModuleCondition(
	cm *conditions.Manager,
	dashboard *v1alpha1.Dashboard,
	statuses map[string]v1alpha1.ModuleStatus,
) {
	portal := effectiveMaaSPortal(dashboard.Spec)
	if portal == nil || portal.ManagementState != "Managed" {
		return
	}
	if maasPortalUnavailable(cm) {
		return
	}
	for _, name := range maasPortalRequiredModuleNames() {
		status := statuses[name]
		if moduleHealthy(status.Phase) {
			continue
		}
		cm.MarkFalse(conditionMaaSPortalAvailable,
			conditions.WithReason(reasonMaaSPortalRequiredModuleUnavailable),
			conditions.WithMessage("Required module %q is unavailable: %s", name, status.Message))
		return
	}
}

func (r *DashboardReconciler) markMaaSPortalFederationConfigMapFailed(cm *conditions.Manager, err error) {
	if maasPortalUnavailable(cm) {
		return
	}
	cm.MarkFalse(conditionMaaSPortalAvailable,
		conditions.WithReason(reasonMaaSPortalFederationConfigMapFailed),
		conditions.WithMessage("MaaS Portal federation ConfigMap reconciliation failed: %s", err))
}
