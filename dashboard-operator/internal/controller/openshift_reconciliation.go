package controller

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/util/json"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/log"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/controller/conditions"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/deploy"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/metadata/labels"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/render"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/render/kustomize"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

// deferredCoreApplyResources contains rendered resources intentionally excluded
// from the ordinary core apply because specialized reconcilers own their
// lifecycle after the core manifests have been applied.
type deferredCoreApplyResources struct {
	modelRegistryUploadConfigResources []unstructured.Unstructured
}

// reconcileOpenShiftCore applies only the dashboard's core manifest overlay.
// Feature operands are composed by the ODH and RHOAI lifecycles afterwards.
func (r *DashboardReconciler) reconcileOpenShiftCore(ctx context.Context, dashboard *v1alpha1.Dashboard, cm *conditions.Manager, manifest render.ManifestInfo) (*deferredCoreApplyResources, error) {
	if err := r.cleanupLegacyResources(ctx); err != nil {
		cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithReason("LegacyCleanupFailed"), conditions.WithError(err))
		return nil, fmt.Errorf("failed to clean up legacy resources: %w", err)
	}

	manifests := []render.ManifestInfo{manifest}
	if err := applyKustomizeParams(dashboard, manifests, r.Platform); err != nil {
		cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithReason("KustomizeParamsFailed"), conditions.WithError(err))
		return nil, fmt.Errorf("failed to apply kustomize params: %w", err)
	}

	engine := kustomize.NewEngine()
	var allResources, uploadConfigResources []unstructured.Unstructured
	for _, m := range manifests {
		rendered, err := engine.Render(m.String(), kustomize.WithNamespace(r.ApplicationsNamespace))
		if err != nil {
			cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithReason("RenderFailed"), conditions.WithError(err))
			return nil, fmt.Errorf("failed to render manifests from %s: %w", m, err)
		}
		for _, resource := range rendered {
			if resource.GetKind() == "ConfigMap" && resource.GetName() == modelRegistryConfigMapName {
				uploadConfigResources = append(uploadConfigResources, resource)
			} else {
				allResources = append(allResources, resource)
			}
		}
	}

	remapRayDashboardGatewayRBAC(allResources)
	remapDataConnectHubGatewayRBAC(allResources, r.ApplicationsNamespace)
	if err := sanitizeDeploymentProbes(ctx, r.Client, allResources); err != nil {
		cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithReason("ProbeSanitizeFailed"), conditions.WithError(err))
		return nil, fmt.Errorf("failed to sanitize deployment probes: %w", err)
	}
	if err := removeStaleContainers(ctx, r.Client, allResources); err != nil {
		cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithReason("StaleContainerRemovalFailed"), conditions.WithError(err))
		return nil, fmt.Errorf("failed to remove stale containers: %w", err)
	}
	if err := revertServicePortDrift(ctx, r.apiReader(), r.Client, allResources); err != nil {
		cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithReason("ServicePortDriftRepairFailed"), conditions.WithError(err))
		return nil, fmt.Errorf("failed to repair Service port drift: %w", err)
	}
	if err := r.revertCoreDeploymentDrift(ctx, allResources); err != nil {
		cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithError(err), conditions.WithReason("DeploymentDriftRepairFailed"))
		return nil, fmt.Errorf("failed to repair Dashboard Deployment drift: %w", err)
	}

	deployer := deploy.NewDeployer(
		deploy.WithFieldOwner(dashboardFieldOwner),
		deploy.WithLabel(labels.PlatformPartOf, strings.ToLower(v1alpha1.DashboardKind)),
		deploy.WithApplyOrder(),
		deploy.WithMergeStrategy(deploymentGVK, deploy.MergeDeployments),
	)
	if err := deployer.Deploy(ctx, deploy.DeployInput{Client: r.Client, Owner: dashboard, Release: deploy.ReleaseInfo{Type: string(r.Platform)}, Resources: allResources}); err != nil {
		cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithReason("DeployFailed"), conditions.WithError(err))
		return nil, fmt.Errorf("failed to deploy resources: %w", err)
	}
	// The replacement Role and RoleBinding must exist before retiring the
	// legacy cluster-scoped grant.
	if err := r.cleanupLegacyBuildsAndImagesRBAC(ctx); err != nil {
		cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithReason("LegacyCleanupFailed"), conditions.WithError(err))
		return nil, fmt.Errorf("failed to clean up legacy builds-and-images RBAC: %w", err)
	}
	return &deferredCoreApplyResources{modelRegistryUploadConfigResources: uploadConfigResources}, nil
}

// revertCoreDeploymentDrift reclaims fields omitted from the manifest when an
// administrator explicitly restores management.
func (r *DashboardReconciler) revertCoreDeploymentDrift(ctx context.Context, rendered []unstructured.Unstructured) error {
	for i := range rendered {
		desired := &rendered[i]
		if desired.GroupVersionKind() != deploymentGVK ||
			(desired.GetName() != odhDashboardResourceName && desired.GetName() != rhoaiDashboardResourceName) {
			continue
		}

		live := &unstructured.Unstructured{}
		live.SetGroupVersionKind(deploymentGVK)
		key := client.ObjectKeyFromObject(desired)
		if err := r.apiReader().Get(ctx, key, live); err != nil {
			if k8serrors.IsNotFound(err) {
				continue
			}
			return fmt.Errorf("getting live Deployment %s: %w", key, err)
		}
		if live.GetAnnotations()[managedAnnotation] != "true" || !live.GetDeletionTimestamp().IsZero() {
			continue
		}
		if err := deploy.RevertDeploymentDrift(ctx, deploymentDriftClient{Client: r.Client}, desired, live); err != nil {
			return fmt.Errorf("reverting drift on Deployment %s: %w", key, err)
		}
	}
	return nil
}

// deploymentDriftClient adds an optimistic lock to the shared helper's repair
// patch so a concurrent opt-out or edit is reconciled from a fresh read.
type deploymentDriftClient struct{ client.Client }

func (c deploymentDriftClient) Patch(ctx context.Context, obj client.Object, patch client.Patch, opts ...client.PatchOption) error {
	data, err := patch.Data(obj)
	if err != nil {
		return err
	}
	var fields map[string]any
	if err := json.Unmarshal(data, &fields); err != nil {
		return fmt.Errorf("decoding Deployment drift patch: %w", err)
	}
	if err := unstructured.SetNestedField(fields, obj.GetResourceVersion(), "metadata", "resourceVersion"); err != nil {
		return fmt.Errorf("setting Deployment drift patch resource version: %w", err)
	}
	data, err = json.Marshal(fields)
	if err != nil {
		return fmt.Errorf("encoding Deployment drift patch: %w", err)
	}
	return c.Client.Patch(ctx, obj, client.RawPatch(patch.Type(), data), opts...)
}

type openShiftFeatureState struct {
	statuses                map[string]v1alpha1.ModuleStatus
	federationData          string
	observabilityRetryAfter time.Duration
}

// reconcileOpenShiftFeatures reconciles features shared by the ODH and RHOAI
// core dashboard. MaaS Consumer Portal is intentionally absent: it is a
// RHOAI lifecycle operand.
func (r *DashboardReconciler) reconcileOpenShiftFeatures(ctx context.Context, dashboard *v1alpha1.Dashboard, cm *conditions.Manager, observabilityConfigResolved bool, observabilityManifest render.ManifestInfo) (openShiftFeatureState, error) {
	logger := log.FromContext(ctx)
	statuses, err := r.reconcileModuleDemand(ctx, dashboard)
	if err != nil {
		cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithError(err), conditions.WithReason("ModuleDeployFailed"))
		return openShiftFeatureState{}, fmt.Errorf("failed to deploy module manifests: %w", err)
	}
	cm.MarkTrue(string(common.ConditionTypeProvisioningSucceeded), conditions.WithReason("ResourcesApplied"), conditions.WithMessage("Dashboard and module manifests applied successfully"))
	preserveModuleStatusTransitionTimes(dashboard.Status.ModuleStatuses, statuses)
	dashboard.Status.ModuleStatuses = statuses

	state := openShiftFeatureState{statuses: statuses, observabilityRetryAfter: observabilityDetectionRetryInterval}
	if observabilityConfigResolved {
		state.observabilityRetryAfter = r.reconcileObservability(ctx, dashboard, cm, observabilityManifest)
	}
	state.federationData, err = r.deployFederationConfigMap(ctx, statuses, dashboard, observabilityConfigResolved)
	if err != nil {
		cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithError(err), conditions.WithReason("FederationConfigMapFailed"))
		cm.MarkTrue(string(common.ConditionTypeDegraded), conditions.WithReason("FederationConfigMapFailed"), conditions.WithError(err))
		logger.Error(err, "Failed to deploy federation ConfigMap")
		return openShiftFeatureState{}, fmt.Errorf("federation ConfigMap: %w", err)
	}
	return state, nil
}

func (r *DashboardReconciler) completeOpenShiftReconcile(ctx context.Context, dashboard *v1alpha1.Dashboard, cm *conditions.Manager, cfg OperatorConfig, state openShiftFeatureState, uploadConfigErr error, extraRetryAfter time.Duration, availabilityTarget dashboardAvailabilityTarget) (result ctrl.Result, reconcileErr error) {
	defer func() {
		if uploadConfigErr == nil {
			return
		}
		if conditions.IsStatusConditionTrue(dashboard, string(common.ConditionTypeProvisioningSucceeded)) {
			cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithError(uploadConfigErr), conditions.WithReason("ModelRegistryConfigFailed"))
		}
		reconcileErr = errors.Join(reconcileErr, uploadConfigErr)
	}()
	logger := log.FromContext(ctx)
	if err := r.patchDeploymentFederationHash(ctx, state.federationData); err != nil {
		cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithError(err), conditions.WithReason("FederationHashPatchFailed"))
		logger.Error(err, "Failed to patch federation hash on deployment")
		return ctrl.Result{}, fmt.Errorf("patching federation hash: %w", err)
	}

	url := r.reconcileURL(ctx, dashboard, cm)
	availabilityRetryAfter, err := r.reconcileDashboardAvailability(ctx, dashboard, cm, availabilityTarget)
	if err != nil {
		return ctrl.Result{}, err
	}
	r.reconcileDegradedCondition(cm, state.statuses)
	requeueAfter := minNonZeroDuration(cfg.ReconcileInterval, availabilityRetryAfter, extraRetryAfter, state.observabilityRetryAfter)
	if dashboard.Spec.Observability == nil && requeueAfter == 0 {
		requeueAfter = observabilityRetryInterval
	}
	if requeueAfter > 0 {
		logger.Info("Dashboard reconcile cycle complete, requeuing", "requeueAfter", requeueAfter)
	} else {
		logger.Info("Dashboard reconciled successfully", "url", url, "modules", len(dashboard.Status.ModuleStatuses))
	}
	return ctrl.Result{RequeueAfter: requeueAfter}, nil
}

// persistDashboardRemovalStatus applies status bookkeeping common to every
// dashboard removal lifecycle. Each lifecycle owns the conditions, phase, and
// retained operands it sets before calling this helper.
func (r *DashboardReconciler) persistDashboardRemovalStatus(ctx context.Context, dashboard *v1alpha1.Dashboard, previousStatus *v1alpha1.DashboardStatus, cm *conditions.Manager) error {
	dashboard.Status.URL = ""
	dashboard.Status.Distribution = nil
	cm.Sort()
	return r.updateStatusIfChanged(ctx, dashboard, previousStatus)
}

// persistDashboardRemovalPendingStatus reports that ingress has been removed
// and waits for managed workloads to terminate before their NetworkPolicies can
// be safely deleted. Lifecycle-specific retained operand conditions are left
// intact so their current health remains visible during the requeue.
func (r *DashboardReconciler) persistDashboardRemovalPendingStatus(ctx context.Context, dashboard *v1alpha1.Dashboard, previousStatus *v1alpha1.DashboardStatus, cm *conditions.Manager) error {
	const message = "Dashboard removal is in progress; waiting for managed workloads to terminate"
	cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithReason("RemovalInProgress"), conditions.WithMessage(message), conditions.WithSeverity(common.ConditionSeverityInfo))
	cm.MarkFalse(string(common.ConditionTypeDegraded), conditions.WithReason("RemovalInProgress"), conditions.WithMessage(message), conditions.WithSeverity(common.ConditionSeverityInfo))
	cm.MarkFalse(conditionDashboardAvailable, conditions.WithReason("RemovalInProgress"), conditions.WithMessage(message), conditions.WithSeverity(common.ConditionSeverityInfo))
	cm.MarkFalse(string(common.ConditionTypeReady), conditions.WithReason("RemovalInProgress"), conditions.WithMessage(message))
	dashboard.Status.Phase = common.PhaseNotReady
	return r.persistDashboardRemovalStatus(ctx, dashboard, previousStatus, cm)
}
