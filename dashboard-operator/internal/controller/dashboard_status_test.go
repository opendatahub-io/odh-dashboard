package controller

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/controller/conditions"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

func TestReconcileFinalizerRegistrationFailureReportsNotReady(t *testing.T) {
	ctx := context.Background()
	scheme := runtime.NewScheme()
	require.NoError(t, v1alpha1.AddToScheme(scheme))
	require.NoError(t, corev1.AddToScheme(scheme))
	dashboard := &v1alpha1.Dashboard{ObjectMeta: metav1.ObjectMeta{Name: v1alpha1.DashboardInstanceName}}
	conditions.NewManager(dashboard, string(common.ConditionTypeReady)).MarkTrue(string(common.ConditionTypeReady))
	dashboard.Status.Phase = common.PhaseReady
	registrationErr := errors.New("finalizer registration failed")
	updateErr := registrationErr
	cli := fake.NewClientBuilder().WithScheme(scheme).WithObjects(dashboard).
		WithStatusSubresource(dashboard).WithInterceptorFuncs(interceptor.Funcs{
		Update: func(ctx context.Context, c client.WithWatch, obj client.Object, opts ...client.UpdateOption) error {
			if updateErr != nil {
				return updateErr
			}
			return c.Update(ctx, obj, opts...)
		},
	}).Build()
	r := &DashboardReconciler{Client: cli}
	key := client.ObjectKeyFromObject(dashboard)

	_, err := r.Reconcile(ctx, ctrl.Request{NamespacedName: key})
	require.ErrorIs(t, err, registrationErr)
	require.NoError(t, cli.Get(ctx, key, dashboard))
	failure := conditions.FindStatusCondition(dashboard, string(common.ConditionTypeProvisioningSucceeded))
	require.NotNil(t, failure)
	assert.Equal(t, "FinalizerAddFailed", failure.Reason)
	assert.Equal(t, metav1.ConditionFalse, failure.Status)
	assert.Equal(t, common.PhaseNotReady, dashboard.Status.Phase)
	assert.Empty(t, dashboard.Finalizers)

	updateErr = nil
	_, err = r.Reconcile(ctx, ctrl.Request{NamespacedName: key})
	require.NoError(t, err)
	require.NoError(t, cli.Get(ctx, key, dashboard))
	assert.Contains(t, dashboard.Finalizers, dashboardFinalizer)
	pending := conditions.FindStatusCondition(dashboard, string(common.ConditionTypeReady))
	require.NotNil(t, pending)
	assert.Equal(t, "ReconcilePending", pending.Reason)
	assert.Equal(t, metav1.ConditionFalse, pending.Status)
}

func TestReconcileDegradedCondition(t *testing.T) {
	tests := []struct {
		name               string
		modulePhase        v1alpha1.ModulePhase
		failureReason      string
		availabilityReason string
		wantDegradedReason string
		wantReadyReason    string
	}{
		{name: "healthy", wantDegradedReason: "NoDegradation", wantReadyReason: "AllDependentsHealthy"},
		{name: "degraded module blocks Ready", modulePhase: v1alpha1.ModulePhaseDegraded, wantDegradedReason: "ModulesDegraded", wantReadyReason: "ModulesDegraded"},
		{name: "availability failure remains visible", modulePhase: v1alpha1.ModulePhaseDegraded, availabilityReason: "HTTPRouteReadFailed", wantDegradedReason: "ModulesDegraded", wantReadyReason: "HTTPRouteReadFailed"},
		{name: "current reconcile failure takes precedence", modulePhase: v1alpha1.ModulePhaseDegraded, failureReason: "FederationConfigMapFailed", wantDegradedReason: "FederationConfigMapFailed", wantReadyReason: "FederationConfigMapFailed"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dashboard := &v1alpha1.Dashboard{}
			cm := conditions.NewManager(dashboard, string(common.ConditionTypeReady), openShiftReadyDependents()...)
			cm.MarkTrue(string(common.ConditionTypeProvisioningSucceeded))
			cm.MarkTrue(conditionDashboardAvailable)
			cm.MarkFalse(conditionObservabilityAvailable, conditions.WithSeverity(common.ConditionSeverityInfo))
			cm.MarkFalse(conditionMaaSPortalAvailable, conditions.WithSeverity(common.ConditionSeverityInfo))
			cm.ClearCondition(string(common.ConditionTypeDegraded))
			if tt.failureReason != "" {
				cm.MarkTrue(string(common.ConditionTypeDegraded), conditions.WithReason(tt.failureReason))
			}
			if tt.availabilityReason != "" {
				cm.MarkFalse(conditionDashboardAvailable, conditions.WithReason(tt.availabilityReason))
			}

			reconciler := &DashboardReconciler{}
			reconciler.reconcileDegradedCondition(cm, map[string]v1alpha1.ModuleStatus{"modelRegistry": {Phase: tt.modulePhase}}, nil)

			degraded := cm.GetCondition(string(common.ConditionTypeDegraded))
			require.NotNil(t, degraded)
			assert.Equal(t, tt.wantDegradedReason, degraded.Reason)
			assert.Equal(t, tt.wantDegradedReason != "NoDegradation", degraded.Status == metav1.ConditionTrue)
			assert.Equal(t, tt.wantReadyReason, cm.GetTopLevelCondition().Reason)
			assert.Equal(t, tt.wantReadyReason == "AllDependentsHealthy", cm.IsHappy())
		})
	}
}

func TestUpdateStatusIfChanged_ConditionPairs(t *testing.T) {
	condition := func(status metav1.ConditionStatus, timestamp int64) common.Condition {
		return common.Condition{
			Type: conditionMaaSPortalAvailable, Status: status,
			LastTransitionTime: metav1.NewTime(time.Unix(timestamp, 0)),
		}
	}
	oldFalse := condition(metav1.ConditionFalse, 1)
	otherFalse := condition(metav1.ConditionFalse, 2)
	oldTrue := condition(metav1.ConditionTrue, 3)
	newFalse := condition(metav1.ConditionFalse, 4)
	newTrue := condition(metav1.ConditionTrue, 5)

	tests := []struct {
		name                    string
		previous, current, want []common.Condition
		wantWrites              int
	}{
		{
			name:     "unique pair retains previous time without a write",
			previous: []common.Condition{oldFalse}, current: []common.Condition{newFalse},
			want: []common.Condition{oldFalse},
		},
		{
			name:     "duplicate previous pair retains current time",
			previous: []common.Condition{oldFalse, otherFalse}, current: []common.Condition{newFalse},
			want: []common.Condition{newFalse}, wantWrites: 1,
		},
		{
			name:     "duplicate current pair retains each current time",
			previous: []common.Condition{oldFalse}, current: []common.Condition{newFalse, otherFalse},
			want: []common.Condition{newFalse, otherFalse}, wantWrites: 1,
		},
		{
			name:     "unchanged duplicate pairs do not cause a write",
			previous: []common.Condition{oldFalse, otherFalse}, current: []common.Condition{oldFalse, otherFalse},
			want: []common.Condition{oldFalse, otherFalse},
		},
		{
			name:     "same type with different statuses forms unique pairs",
			previous: []common.Condition{oldFalse, oldTrue}, current: []common.Condition{newFalse, newTrue},
			want: []common.Condition{oldFalse, oldTrue},
		},
		{
			name:     "duplicates do not prevent preserving an unrelated unique pair",
			previous: []common.Condition{oldFalse, otherFalse, oldTrue}, current: []common.Condition{newFalse, newTrue},
			want: []common.Condition{newFalse, oldTrue}, wantWrites: 1,
		},
		{
			name:     "status transition retains current time",
			previous: []common.Condition{oldFalse}, current: []common.Condition{newTrue},
			want: []common.Condition{newTrue}, wantWrites: 1,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ctx := context.Background()
			scheme := runtime.NewScheme()
			require.NoError(t, v1alpha1.AddToScheme(scheme))
			dashboard := &v1alpha1.Dashboard{
				ObjectMeta: metav1.ObjectMeta{Name: v1alpha1.DashboardInstanceName},
				Status:     v1alpha1.DashboardStatus{Status: common.Status{Conditions: tt.previous}},
			}
			writes := 0
			cli := fake.NewClientBuilder().WithScheme(scheme).WithObjects(dashboard).
				WithStatusSubresource(dashboard).WithInterceptorFuncs(interceptor.Funcs{
				SubResourceUpdate: func(ctx context.Context, c client.Client, subresource string, obj client.Object, opts ...client.SubResourceUpdateOption) error {
					writes++
					return c.SubResource(subresource).Update(ctx, obj, opts...)
				},
			}).Build()
			require.NoError(t, cli.Get(ctx, client.ObjectKeyFromObject(dashboard), dashboard))
			previous := dashboard.Status.DeepCopy()
			dashboard.Status.Conditions = tt.current
			r := &DashboardReconciler{Client: cli}
			require.NoError(t, r.updateStatusIfChanged(ctx, dashboard, previous))
			assert.Equal(t, tt.wantWrites, writes)
			require.NoError(t, cli.Get(ctx, client.ObjectKeyFromObject(dashboard), dashboard))
			assert.Equal(t, tt.want, dashboard.Status.Conditions)
			assert.Equal(t, tt.previous, previous.Conditions, "persisted snapshot must remain unchanged")
		})
	}
}
