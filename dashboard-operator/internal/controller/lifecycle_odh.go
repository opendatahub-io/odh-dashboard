package controller

import (
	"context"
	"errors"
	"fmt"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/controller/conditions"
	ctrl "sigs.k8s.io/controller-runtime"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

func (odhDashboardLifecycle) readyDependents() []string {
	return openShiftReadyDependents()
}

func (odhDashboardLifecycle) managesNamespacedRBAC() bool { return true }

func (odhDashboardLifecycle) availabilityTarget() dashboardAvailabilityTarget {
	return dashboardAvailabilityTarget{deploymentName: odhDashboardResourceName, httpRouteName: odhDashboardResourceName}
}

func (l odhDashboardLifecycle) Reconcile(ctx context.Context, dashboard *v1alpha1.Dashboard, cm *conditions.Manager, cfg OperatorConfig) (dashboardReconcileResult, error) {
	r := l.reconciler
	brandRetryAfter := r.reconcileBrandConfigMap(ctx)
	observabilityConfigErr := r.resolveObservabilityConfiguration(ctx, dashboard, cm)
	observabilityConfigResolved := observabilityConfigErr == nil
	l.reportUnsupportedMaaSPortalRequest(dashboard, cm)
	coreManifest := openShiftManifestInfo(r.ManifestsBasePath, r.Platform)
	observabilityManifest := openShiftObservabilityManifestInfo(r.ManifestsBasePath, r.Platform)
	deferredResources, err := r.reconcileOpenShiftCore(ctx, dashboard, cm, coreManifest)
	if err != nil {
		return dashboardReconcileResult{}, err
	}
	uploadConfigErr := r.reconcileModelRegistryUploadConfig(ctx, dashboard, deferredResources.modelRegistryUploadConfigResources, cm)
	features, err := r.reconcileOpenShiftFeatures(ctx, dashboard, cm, observabilityConfigResolved, observabilityManifest)
	outcome := dashboardReconcileResult{ModuleHealthRefreshed: features.statuses != nil}
	if err != nil {
		return outcome, errors.Join(err, uploadConfigErr)
	}
	outcome.Result, err = r.completeOpenShiftReconcile(ctx, dashboard, cm, cfg, features, uploadConfigErr, brandRetryAfter, l.availabilityTarget())
	outcome.CanAcknowledgeGeneration = err == nil
	return outcome, err
}

func (l odhDashboardLifecycle) Remove(ctx context.Context, dashboard *v1alpha1.Dashboard, previousStatus *v1alpha1.DashboardStatus, cm *conditions.Manager) (dashboardRemovalResult, error) {
	r := l.reconciler
	cm.ClearCondition(conditionModelRegistryConfigValid)
	l.reportUnsupportedMaaSPortalRequest(dashboard, cm)
	// Preserve the resolved module statuses during soft removal. Consumers use
	// them to distinguish operands that were intentionally removed from ones
	// that failed to deploy.
	statuses, err := r.reconcileModuleDemand(ctx, dashboard)
	if err != nil {
		r.persistReconcileFailureStatus(ctx, dashboard, previousStatus, cm, "ModuleDeployFailed", err)
		return dashboardRemovalResult{}, fmt.Errorf("failed to reconcile ODH module resources: %w", err)
	}
	preserveModuleStatusTransitionTimes(dashboard.Status.ModuleStatuses, statuses)
	dashboard.Status.ModuleStatuses = statuses

	teardown, err := r.teardownManagedResources(ctx, dashboard, statuses, false, true)
	if err != nil {
		r.persistReconcileFailureStatus(ctx, dashboard, previousStatus, cm, "TeardownFailed", err)
		return dashboardRemovalResult{}, fmt.Errorf("failed to tear down ODH dashboard resources: %w", err)
	}
	if teardown.Pending {
		if err := r.persistDashboardRemovalPendingStatus(ctx, dashboard, previousStatus, cm); err != nil {
			return dashboardRemovalResult{}, fmt.Errorf("failed to update removal-in-progress status: %w", err)
		}
		return dashboardRemovalResult{Result: ctrl.Result{RequeueAfter: teardownRetryInterval}}, nil
	}

	cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithReason(conditionReasonRemoved), conditions.WithMessage("Dashboard has been removed via managementState"), conditions.WithSeverity(common.ConditionSeverityInfo))
	cm.MarkFalse(string(common.ConditionTypeDegraded), conditions.WithReason(conditionReasonRemoved), conditions.WithMessage("Dashboard has been removed"), conditions.WithSeverity(common.ConditionSeverityInfo))
	cm.MarkFalse(conditionDashboardAvailable, conditions.WithReason(conditionReasonRemoved), conditions.WithMessage("Dashboard has been removed"), conditions.WithSeverity(common.ConditionSeverityInfo))
	cm.MarkFalse(conditionObservabilityAvailable, conditions.WithReason(conditionReasonRemoved), conditions.WithMessage("Dashboard has been removed"), conditions.WithSeverity(common.ConditionSeverityInfo))
	cm.MarkFalse(string(common.ConditionTypeReady), conditions.WithReason(conditionReasonRemoved), conditions.WithMessage("Dashboard has been removed via managementState"))
	if cm.IsHappy() {
		dashboard.Status.Phase = common.PhaseReady
	} else {
		dashboard.Status.Phase = common.PhaseNotReady
	}
	if err := l.reconciler.persistDashboardRemovalStatus(ctx, dashboard, previousStatus, cm); err != nil {
		return dashboardRemovalResult{}, fmt.Errorf("failed to update removal status: %w", err)
	}
	return dashboardRemovalResult{Complete: true}, nil
}

// reportUnsupportedMaaSPortalRequest preserves the projected-CR validation
// contract without granting ODH ownership of MaaS Portal resources.
func (l odhDashboardLifecycle) reportUnsupportedMaaSPortalRequest(dashboard *v1alpha1.Dashboard, cm *conditions.Manager) bool {
	portal := effectiveMaaSPortal(dashboard.Spec)
	if portal == nil || portal.ManagementState != "Managed" {
		cm.ClearCondition(conditionMaaSPortalAvailable)
		return false
	}
	markMaaSPortalUnsupported(dashboard, cm)
	return true
}

func (l odhDashboardLifecycle) Finalize(ctx context.Context, dashboard *v1alpha1.Dashboard) (ctrl.Result, error) {
	if err := l.reconciler.cleanupCrossNamespaceResources(ctx, dashboard, false); err != nil {
		return ctrl.Result{}, fmt.Errorf("failed to cleanup ODH cross-namespace resources: %w", err)
	}
	return ctrl.Result{}, nil
}
