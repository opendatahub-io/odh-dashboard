package controller

import (
	"context"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	ctrl "sigs.k8s.io/controller-runtime"

	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/controller/conditions"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

const (
	odhDashboardResourceName   = "odh-dashboard"
	rhoaiDashboardResourceName = "rhods-dashboard"
	rhaiiDashboardResourceName = "rhaii-dashboard"
	conditionReasonRemoved     = "Removed"
)

// dashboardRemovalResult makes lifecycle teardown completion explicit. A
// lifecycle can requeue after it has completed its own removal contract (for
// example, while retained RHOAI operands converge), so RequeueAfter alone
// cannot determine whether the Dashboard generation may be acknowledged.
type dashboardRemovalResult struct {
	Result   ctrl.Result
	Complete bool
}

// dashboardReconcileResult separates controller-runtime requeue instructions
// from Dashboard generation acknowledgement. A lifecycle may deliberately
// retry a subordinate operand failure without returning an error, while
// retaining the Dashboard generation until that operand succeeds.
type dashboardReconcileResult struct {
	Result                   ctrl.Result
	CanAcknowledgeGeneration bool
	ModuleHealthRefreshed    bool // Status.ModuleStatuses reflects this reconcile, even if a later step failed.
}

// dashboardLifecycle isolates the operand contract for a platform. The
// reconciler retains Kubernetes controller plumbing (fetching the CR,
// finalizers, and common status metadata); platform implementations own the
// resources and readiness semantics they expose.
type dashboardLifecycle interface {
	// readyDependents declares the conditions this lifecycle uses to derive the
	// Dashboard Ready condition. Each platform owns its readiness contract.
	readyDependents() []string
	// managesNamespacedRBAC declares whether this lifecycle uses controller-
	// managed grants outside the applications namespace.
	managesNamespacedRBAC() bool
	Reconcile(context.Context, *v1alpha1.Dashboard, *conditions.Manager, OperatorConfig) (dashboardReconcileResult, error)
	Remove(context.Context, *v1alpha1.Dashboard, *v1alpha1.DashboardStatus, *conditions.Manager) (dashboardRemovalResult, error)
	Finalize(context.Context, *v1alpha1.Dashboard) (ctrl.Result, error)
}

func openShiftReadyDependents() []string {
	return []string{
		string(common.ConditionTypeProvisioningSucceeded),
		conditionDashboardAvailable,
		string(common.ConditionTypeDegraded),
		conditionObservabilityAvailable,
		conditionMaaSPortalAvailable,
	}
}

func (r *DashboardReconciler) dashboardLifecycle() dashboardLifecycle {
	switch r.Platform {
	case cluster.SelfManagedRhoai:
		return rhoaiDashboardLifecycle{reconciler: r}
	case cluster.XKS:
		return xksDashboardLifecycle{reconciler: r}
	case cluster.OpenDataHub:
		fallthrough
	default:
		return odhDashboardLifecycle{reconciler: r}
	}
}

type odhDashboardLifecycle struct{ reconciler *DashboardReconciler }
type rhoaiDashboardLifecycle struct{ reconciler *DashboardReconciler }
type xksDashboardLifecycle struct{ reconciler *DashboardReconciler }
