package controller

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/controller/conditions"
	ctrl "sigs.k8s.io/controller-runtime"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

func (rhoaiDashboardLifecycle) readyDependents() []string {
	return openShiftReadyDependents()
}

func (rhoaiDashboardLifecycle) managesNamespacedRBAC() bool { return true }

func (rhoaiDashboardLifecycle) availabilityTarget() dashboardAvailabilityTarget {
	return dashboardAvailabilityTarget{deploymentName: rhoaiDashboardResourceName, httpRouteName: rhoaiDashboardResourceName}
}

func (l rhoaiDashboardLifecycle) Reconcile(ctx context.Context, dashboard *v1alpha1.Dashboard, cm *conditions.Manager, cfg OperatorConfig) (dashboardReconcileResult, error) {
	r := l.reconciler
	observabilityConfigErr := r.resolveObservabilityConfiguration(ctx, dashboard, cm)
	observabilityConfigResolved := observabilityConfigErr == nil
	// MaaS Portal reconciliation below establishes its current condition.
	cm.ClearCondition(conditionMaaSPortalAvailable)
	coreManifest := openShiftManifestInfo(r.ManifestsBasePath, r.Platform)
	observabilityManifest := openShiftObservabilityManifestInfo(r.ManifestsBasePath, r.Platform)
	deferredResources, err := r.reconcileOpenShiftCore(ctx, dashboard, cm, coreManifest)
	if err != nil {
		return dashboardReconcileResult{}, err
	}
	uploadConfigErr := r.reconcileModelRegistryUploadConfig(ctx, dashboard, deferredResources.modelRegistryUploadConfigResources, cm)
	configRetryAfter, err := r.reconcileSelfManagedRHOAIDashboardConfigDefaults(ctx)
	if err != nil {
		cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded), conditions.WithReason("DashboardConfigDefaultFailed"), conditions.WithError(err))
		return dashboardReconcileResult{}, errors.Join(fmt.Errorf("failed to reconcile RHOAI dashboard config defaults: %w", err), uploadConfigErr)
	}
	features, err := r.reconcileOpenShiftFeatures(ctx, dashboard, cm, observabilityConfigResolved, observabilityManifest)
	outcome := dashboardReconcileResult{ModuleHealthRefreshed: features.statuses != nil}
	if err != nil {
		return outcome, errors.Join(err, uploadConfigErr)
	}
	r.setMaaSPortalModuleCondition(cm, dashboard, features.statuses)
	portalRetryAfter, portalErr := r.reconcileMaaSPortalOperandWithError(ctx, dashboard, cm, features.statuses, observabilityConfigResolved)
	outcome.Result, err = r.completeOpenShiftReconcile(ctx, dashboard, cm, cfg, features, uploadConfigErr, minNonZeroDuration(portalRetryAfter, configRetryAfter), l.availabilityTarget())
	// Portal operation failures have their own condition and fixed retry. Keep
	// controller-runtime's normal requeue cadence while withholding generation
	// acknowledgement until the independent portal operand succeeds.
	outcome.CanAcknowledgeGeneration = err == nil && portalErr == nil
	return outcome, err
}

func (l rhoaiDashboardLifecycle) Remove(ctx context.Context, dashboard *v1alpha1.Dashboard, previousStatus *v1alpha1.DashboardStatus, cm *conditions.Manager) (dashboardRemovalResult, error) {
	r := l.reconciler
	cm.ClearCondition(conditionModelRegistryConfigValid)
	portalManaged := r.maasPortalManaged(dashboard)
	// On self-managed RHOAI the portal reads the brand too, so a portal-only
	// install keeps it.
	if portalManaged {
		if err := r.ensureBrandConfigMap(ctx); err != nil {
			r.persistReconcileFailureStatus(ctx, dashboard, previousStatus, cm, "BrandConfigMapFailed", err)
			return dashboardRemovalResult{}, fmt.Errorf("failed to ensure the brand ConfigMap for the MaaS Portal: %w", err)
		}
	}
	// A managed MaaS Portal can retain observability resources after core
	// dashboard removal. Resolve its configuration before deciding whether to
	// preserve those resources and the existing Perses federation entry.
	var observabilityConfigErr error
	if portalManaged {
		observabilityConfigErr = r.resolveObservabilityConfiguration(ctx, dashboard, cm)
	}
	observabilityConfigResolved := observabilityConfigErr == nil
	// MaaS Portal reconciliation below establishes its current condition.
	cm.ClearCondition(conditionMaaSPortalAvailable)

	statuses, err := r.reconcileModuleDemand(ctx, dashboard)
	if err != nil {
		r.persistReconcileFailureStatus(ctx, dashboard, previousStatus, cm, "ModuleDeployFailed", err)
		return dashboardRemovalResult{}, fmt.Errorf("failed to reconcile MaaS Portal-required modules: %w", err)
	}
	preserveModuleStatusTransitionTimes(dashboard.Status.ModuleStatuses, statuses)
	dashboard.Status.ModuleStatuses = statuses
	r.setMaaSPortalModuleCondition(cm, dashboard, statuses)

	var observabilityRetryAfter time.Duration
	if observabilityConfigErr != nil {
		observabilityRetryAfter = observabilityDetectionRetryInterval
	} else if portalManaged {
		observabilityRetryAfter = r.reconcileObservability(ctx, dashboard, cm, openShiftObservabilityManifestInfo(r.ManifestsBasePath, r.Platform))
	}
	portalRetryAfter, portalErr := r.reconcileMaaSPortalOperandWithError(ctx, dashboard, cm, statuses, observabilityConfigResolved)
	portalRetryAfter = minNonZeroDuration(portalRetryAfter, observabilityRetryAfter)

	preserveObservability := portalManaged && (!observabilityConfigResolved || (dashboard.Spec.Observability != nil && dashboard.Spec.Observability.Enabled))
	teardown, err := r.teardownManagedResources(ctx, dashboard, statuses, preserveObservability, true)
	if err != nil {
		r.persistReconcileFailureStatus(ctx, dashboard, previousStatus, cm, "TeardownFailed", err)
		return dashboardRemovalResult{}, fmt.Errorf("failed to tear down RHOAI dashboard resources: %w", err)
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
	if !portalManaged {
		cm.MarkFalse(conditionObservabilityAvailable, conditions.WithReason(conditionReasonRemoved), conditions.WithMessage("Dashboard has been removed"), conditions.WithSeverity(common.ConditionSeverityInfo))
	}
	portal := effectiveMaaSPortal(dashboard.Spec)
	if portal == nil || portal.ManagementState != "Managed" {
		cm.MarkFalse(string(common.ConditionTypeReady), conditions.WithReason(conditionReasonRemoved), conditions.WithMessage("Dashboard has been removed via managementState"))
	}
	if cm.IsHappy() {
		dashboard.Status.Phase = common.PhaseReady
	} else {
		dashboard.Status.Phase = common.PhaseNotReady
	}
	if portalManaged && dashboard.Spec.Observability == nil && portalRetryAfter == 0 {
		portalRetryAfter = observabilityRetryInterval
	}
	if err := r.persistDashboardRemovalStatus(ctx, dashboard, previousStatus, cm); err != nil {
		return dashboardRemovalResult{}, fmt.Errorf("failed to update status after RHOAI removal: %w", err)
	}
	return dashboardRemovalResult{
		Result:   ctrl.Result{RequeueAfter: portalRetryAfter},
		Complete: portalErr == nil,
	}, nil
}

func (l rhoaiDashboardLifecycle) Finalize(ctx context.Context, dashboard *v1alpha1.Dashboard) (ctrl.Result, error) {
	r := l.reconciler
	cleanup, portalErr := r.deleteMaaSPortalResources(ctx)
	// Shared observability may still serve the portal while its removal is
	// pending or has failed. Gateway RBAC cleanup can proceed independently.
	err := r.cleanupCrossNamespaceResources(ctx, dashboard, cleanup.Pending || portalErr != nil)
	if portalErr != nil {
		portalErr = fmt.Errorf("failed to cleanup MaaS Portal resources: %w", portalErr)
	}
	if err != nil {
		err = fmt.Errorf("failed to cleanup RHOAI cross-namespace resources: %w", err)
	}
	if err := errors.Join(portalErr, err); err != nil {
		return ctrl.Result{}, err
	}
	if cleanup.Pending {
		return ctrl.Result{RequeueAfter: maasPortalRetryInterval}, nil
	}
	return ctrl.Result{}, nil
}
