package controller

import (
	"context"
	"fmt"

	"k8s.io/apimachinery/pkg/api/equality"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"sigs.k8s.io/controller-runtime/pkg/log"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/controller/conditions"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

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

func (r *DashboardReconciler) persistReconcileStatus(
	ctx context.Context,
	dashboard *v1alpha1.Dashboard,
	previousStatus *v1alpha1.DashboardStatus,
	cm *conditions.Manager,
) error {
	dashboard.Status.Phase = common.PhaseNotReady
	if cm.IsHappy() {
		dashboard.Status.Phase = common.PhaseReady
	}
	cm.Sort()
	if err := r.updateStatusIfChanged(ctx, dashboard, previousStatus); err != nil {
		return fmt.Errorf("failed to update Dashboard status: %w", err)
	}
	return nil
}

// persistReconcileFailureStatus reports failures that bypass managed status
// finalization. The caller still returns the original reconciliation error.
func (r *DashboardReconciler) persistReconcileFailureStatus(
	ctx context.Context,
	dashboard *v1alpha1.Dashboard,
	previousStatus *v1alpha1.DashboardStatus,
	cm *conditions.Manager,
	reason string,
	failure error,
) {
	cm.MarkFalse(string(common.ConditionTypeProvisioningSucceeded),
		conditions.WithError(failure), conditions.WithReason(reason))
	if err := r.persistReconcileStatus(ctx, dashboard, previousStatus, cm); err != nil {
		log.FromContext(ctx).Error(err, "Failed to report reconciliation failure", "reason", reason)
	}
}

func (r *DashboardReconciler) reconcileDegradedCondition(
	cm *conditions.Manager,
	statuses map[string]v1alpha1.ModuleStatus,
	reconcileErr error,
) {
	degraded := cm.GetCondition(string(common.ConditionTypeDegraded))
	if degraded == nil || degraded.Status != metav1.ConditionTrue {
		degradedModules := 0
		for _, status := range statuses {
			if status.Phase == v1alpha1.ModulePhaseDegraded {
				degradedModules++
			}
		}
		switch {
		case degradedModules > 0:
			cm.MarkTrue(string(common.ConditionTypeDegraded),
				conditions.WithReason("ModulesDegraded"),
				conditions.WithMessage("%d module(s) degraded", degradedModules),
				conditions.WithSeverity(common.ConditionSeverityError))
		case reconcileErr != nil:
			cm.MarkTrue(string(common.ConditionTypeDegraded),
				conditions.WithError(reconcileErr),
				conditions.WithReason("ReconcileFailed"))
		default:
			cm.MarkFalse(string(common.ConditionTypeDegraded),
				conditions.WithReason("NoDegradation"),
				conditions.WithMessage("No Dashboard degradation has been observed"),
				conditions.WithSeverity(common.ConditionSeverityInfo))
			return
		}
		degraded = cm.GetCondition(string(common.ConditionTypeDegraded))
	}
	if cm.IsHappy() {
		// The condition manager only rolls up False and Unknown dependents.
		cm.MarkFalse(string(common.ConditionTypeReady),
			conditions.WithReason(degraded.Reason),
			conditions.WithMessage("%s", degraded.Message))
	}
}

func setDashboardTeardownPendingConditions(dashboard *v1alpha1.Dashboard, cm *conditions.Manager, reason, message string) {
	for _, conditionType := range []string{
		string(common.ConditionTypeProvisioningSucceeded),
		string(common.ConditionTypeDegraded),
		conditionDashboardAvailable,
	} {
		cm.MarkFalse(conditionType, conditions.WithReason(reason), conditions.WithMessage("%s", message), conditions.WithSeverity(common.ConditionSeverityInfo))
	}
	// Teardown determines Dashboard readiness while retained operands report their own health.
	conditions.SetStatusCondition(dashboard, common.Condition{
		Type: string(common.ConditionTypeReady), Status: metav1.ConditionFalse,
		Reason: reason, Message: message,
	})
}
