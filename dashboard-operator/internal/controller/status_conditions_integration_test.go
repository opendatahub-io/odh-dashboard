//go:build integration

package controller_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	appsv1 "k8s.io/api/apps/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/validation"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/rest"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	gatewayv1 "sigs.k8s.io/gateway-api/apis/v1"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/controller/conditions"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
	ctrlpkg "github.com/opendatahub-io/odh-dashboard/dashboard-operator/internal/controller"
)

func TestIntegration_ConditionReady_TracksSubConditions(t *testing.T) {
	r, manifests := setupStatusContractDashboard(t, nil)

	dashboard := getDashboard(t)
	assertConditionStatus(t, dashboard, common.ConditionTypeReady, metav1.ConditionTrue)
	assertConditionStatus(t, dashboard, common.ConditionTypeProvisioningSucceeded, metav1.ConditionTrue)
	assert.Equal(t, common.PhaseReady, dashboard.Status.Phase)

	r.ManifestsBasePath = t.TempDir()
	_, err := r.Reconcile(context.Background(), dashboardRequest())
	require.Error(t, err)

	dashboard = getDashboard(t)
	assertConditionStatus(t, dashboard, common.ConditionTypeReady, metav1.ConditionFalse)
	provisioning := assertConditionStatus(t, dashboard, common.ConditionTypeProvisioningSucceeded, metav1.ConditionFalse)
	assert.NotEmpty(t, provisioning.Reason)
	assert.NotEmpty(t, provisioning.Message)
	assert.Equal(t, common.PhaseNotReady, dashboard.Status.Phase)

	r.ManifestsBasePath = manifests
	reconcile(t, r)

	dashboard = getDashboard(t)
	assertConditionStatus(t, dashboard, common.ConditionTypeReady, metav1.ConditionTrue)
	assertConditionStatus(t, dashboard, common.ConditionTypeProvisioningSucceeded, metav1.ConditionTrue)
	assert.Equal(t, common.PhaseReady, dashboard.Status.Phase)
}

func TestIntegration_ConditionDegraded_ReflectsModuleHealth(t *testing.T) {
	r, _ := setupStatusContractDashboard(t, []string{"modelRegistry"})

	setModuleReadyReplicas(t, "model-registry", 1)
	reconcile(t, r)
	assertStatusHealthy(t, getDashboard(t))

	// With no configured domain and no admitted legacy Route, URL discovery
	// takes its pending path even though the required HTTPRoute is accepted.
	dashboard := getDashboard(t)
	dashboard.Spec.Gateway = nil
	require.NoError(t, k8sClient.Update(context.Background(), dashboard))

	setModuleReadyReplicas(t, "model-registry", 0)
	reconcile(t, r)

	dashboard = getDashboard(t)
	moduleStatus := dashboard.Status.ModuleStatuses["modelRegistry"]
	assert.Equal(t, v1alpha1.ModulePhaseDegraded, moduleStatus.Phase)
	degraded := assertConditionStatus(t, dashboard, common.ConditionTypeDegraded, metav1.ConditionTrue)
	assert.Equal(t, "ModulesDegraded", degraded.Reason)
	assert.Contains(t, degraded.Message, "1 module(s) degraded")
	assert.Equal(t, "https://test.example.com/", dashboard.Status.URL)
	assertConditionStatus(t, dashboard, common.ConditionTypeReady, metav1.ConditionFalse)
	assert.Equal(t, common.PhaseNotReady, dashboard.Status.Phase)

	setModuleReadyReplicas(t, "model-registry", 1)
	reconcile(t, r)
	assertStatusHealthy(t, getDashboard(t))
}

func TestIntegration_ConditionsRecoverAfterEarlyExit(t *testing.T) {
	tests := []struct {
		name           string
		block          func(*testing.T, *ctrlpkg.DashboardReconciler) func()
		condition      common.ConditionType
		reason         string
		errorContains  string
		degradedReason string
	}{
		{
			name: "federation ConfigMap apply fails", block: blockFederationConfigMapApply,
			condition: common.ConditionTypeProvisioningSucceeded, reason: "FederationConfigMapFailed",
			errorContains: "immutable", degradedReason: "FederationConfigMapFailed",
		},
		{
			name: "federation hash patch fails", block: blockFederationHashPatch,
			condition: common.ConditionTypeProvisioningSucceeded, reason: "FederationHashPatchFailed",
			errorContains: "patching federation hash", degradedReason: "ModulesDegraded",
		},
		{
			name: "HTTPRoute read fails", block: blockDashboardHTTPRouteRead,
			condition: "DashboardAvailable", reason: "HTTPRouteReadFailed",
			errorContains: "getting Dashboard HTTPRoute", degradedReason: "ModulesDegraded",
		},
		{
			name: "required HTTPRoute is pending", block: markDashboardHTTPRoutePending,
			condition: "DashboardAvailable", reason: "HTTPRouteNotAccepted",
			degradedReason: "ModulesDegraded",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ctx := context.Background()
			r, _ := setupStatusContractDashboard(t, []string{"modelRegistry"})
			setModuleReadyReplicas(t, "model-registry", 1)
			reconcile(t, r)
			dashboard := getDashboard(t)
			assertStatusHealthy(t, dashboard)
			initialGeneration := dashboard.Status.ObservedGeneration

			dashboard.Spec.Gateway.Domain = "updated.example.com"
			require.NoError(t, k8sClient.Update(ctx, dashboard))
			require.Greater(t, dashboard.Generation, initialGeneration)
			setModuleReadyReplicas(t, "model-registry", 0)
			unblock := tt.block(t, r)

			result, err := r.Reconcile(ctx, dashboardRequest())
			dashboard = getDashboard(t)
			if tt.errorContains != "" {
				require.ErrorContains(t, err, tt.errorContains)
				assert.Zero(t, result.RequeueAfter)
				assert.Equal(t, initialGeneration, dashboard.Status.ObservedGeneration)
			} else {
				require.NoError(t, err)
				assert.Positive(t, result.RequeueAfter)
				assert.Equal(t, dashboard.Generation, dashboard.Status.ObservedGeneration)
			}
			blocked := assertConditionStatus(t, dashboard, tt.condition, metav1.ConditionFalse)
			assert.Equal(t, tt.reason, blocked.Reason)
			assert.NotEmpty(t, blocked.Message)
			degraded := assertConditionStatus(t, dashboard, common.ConditionTypeDegraded, metav1.ConditionTrue)
			assert.Equal(t, tt.degradedReason, degraded.Reason)
			assert.Equal(t, v1alpha1.ModulePhaseDegraded, dashboard.Status.ModuleStatuses["modelRegistry"].Phase)
			assertConditionStatus(t, dashboard, common.ConditionTypeReady, metav1.ConditionFalse)
			assert.Equal(t, common.PhaseNotReady, dashboard.Status.Phase)

			unblock()
			reconcile(t, r)
			dashboard = getDashboard(t)
			assert.Equal(t, "ModulesDegraded", assertConditionStatus(t, dashboard, common.ConditionTypeDegraded, metav1.ConditionTrue).Reason)
			assertConditionStatus(t, dashboard, common.ConditionTypeReady, metav1.ConditionFalse)

			setModuleReadyReplicas(t, "model-registry", 1)
			reconcile(t, r)
			dashboard = getDashboard(t)
			assertStatusHealthy(t, dashboard)
			assert.Equal(t, dashboard.Generation, dashboard.Status.ObservedGeneration)
		})
	}
}

func blockFederationConfigMapApply(t *testing.T, _ *ctrlpkg.DashboardReconciler) func() {
	t.Helper()
	ctx := context.Background()
	configMap := getConfigMap(t, "federation-config")
	immutable := true
	configMap.Immutable = &immutable
	configMap.Data["module-federation-config.json"] = "[]"
	require.NoError(t, k8sClient.Update(ctx, configMap))
	return func() {
		require.NoError(t, k8sClient.Delete(ctx, configMap))
	}
}

func blockFederationHashPatch(t *testing.T, _ *ctrlpkg.DashboardReconciler) func() {
	t.Helper()
	ctx := context.Background()
	key := client.ObjectKey{Namespace: integrationNamespace, Name: odhDashboardName}
	deployment := &appsv1.Deployment{}
	require.NoError(t, k8sClient.Get(ctx, key, deployment))
	// At the annotation size limit, adding the federation hash is rejected by
	// Kubernetes validation. This fixture Deployment is outside the core overlay.
	const annotation = "test.opendatahub.io/padding"
	deployment.Spec.Template.Annotations = map[string]string{
		annotation: strings.Repeat("x", validation.TotalAnnotationSizeLimitB-len(annotation)),
	}
	require.NoError(t, k8sClient.Update(ctx, deployment))
	return func() {
		require.NoError(t, k8sClient.Get(ctx, key, deployment))
		delete(deployment.Spec.Template.Annotations, annotation)
		require.NoError(t, k8sClient.Update(ctx, deployment))
	}
}

func blockDashboardHTTPRouteRead(t *testing.T, r *ctrlpkg.DashboardReconciler) func() {
	t.Helper()
	ctx := context.Background()
	const identity = "dashboard-status-route-reader"
	role := &rbacv1.ClusterRole{
		ObjectMeta: metav1.ObjectMeta{Name: identity},
		Rules: []rbacv1.PolicyRule{{
			APIGroups: []string{"", "apps", "rbac.authorization.k8s.io", "networking.k8s.io",
				"apiextensions.k8s.io", "operators.coreos.com", "config.openshift.io", "perses.dev"},
			Resources: []string{"*"}, Verbs: []string{"get", "list"},
		}},
	}
	binding := &rbacv1.ClusterRoleBinding{
		ObjectMeta: metav1.ObjectMeta{Name: identity},
		RoleRef:    rbacv1.RoleRef{APIGroup: rbacv1.GroupName, Kind: "ClusterRole", Name: identity},
		Subjects:   []rbacv1.Subject{{Kind: "User", APIGroup: rbacv1.GroupName, Name: identity}},
	}
	require.NoError(t, k8sClient.Create(ctx, role))
	t.Cleanup(func() { deleteIgnoreNotFound(t, role) })
	require.NoError(t, k8sClient.Create(ctx, binding))
	t.Cleanup(func() { deleteIgnoreNotFound(t, binding) })
	cfg := rest.CopyConfig(restCfg)
	cfg.Impersonate = rest.ImpersonationConfig{UserName: identity, Groups: []string{"system:authenticated"}}
	reader, err := client.New(cfg, client.Options{Scheme: k8sClient.Scheme()})
	require.NoError(t, err)
	key := client.ObjectKey{Namespace: integrationNamespace, Name: odhDashboardName}
	require.Eventually(t, func() bool {
		return reader.Get(ctx, key, &appsv1.Deployment{}) == nil &&
			apierrors.IsForbidden(reader.Get(ctx, key, &gatewayv1.HTTPRoute{}))
	}, 10*time.Second, 100*time.Millisecond)
	previous := r.APIReader
	r.APIReader = reader
	return func() { r.APIReader = previous }
}

func markDashboardHTTPRoutePending(t *testing.T, _ *ctrlpkg.DashboardReconciler) func() {
	t.Helper()
	ctx := context.Background()
	key := client.ObjectKey{Namespace: integrationNamespace, Name: odhDashboardName}
	route := &gatewayv1.HTTPRoute{}
	require.NoError(t, k8sClient.Get(ctx, key, route))
	admitted := route.DeepCopy().Status
	route.Status.Parents = nil
	require.NoError(t, k8sClient.Status().Update(ctx, route))
	return func() {
		require.NoError(t, k8sClient.Get(ctx, key, route))
		route.Status = admitted
		require.NoError(t, k8sClient.Status().Update(ctx, route))
	}
}

func TestIntegration_ObservedGeneration_AdvancesOnlyAfterSuccessfulReconcile(t *testing.T) {
	r, manifests := setupStatusContractDashboard(t, nil)

	dashboard := getDashboard(t)
	require.Equal(t, dashboard.Generation, dashboard.Status.ObservedGeneration)
	initialGeneration := dashboard.Generation

	dashboard.Spec.Gateway.Domain = "updated.example.com"
	require.NoError(t, k8sClient.Update(context.Background(), dashboard))

	dashboard = getDashboard(t)
	require.Greater(t, dashboard.Generation, initialGeneration)
	assert.NotEqual(t, dashboard.Generation, dashboard.Status.ObservedGeneration)

	r.ManifestsBasePath = t.TempDir()
	_, err := r.Reconcile(context.Background(), dashboardRequest())
	require.Error(t, err)

	dashboard = getDashboard(t)
	assert.Equal(t, initialGeneration, dashboard.Status.ObservedGeneration)
	assertConditionStatus(t, dashboard, common.ConditionTypeProvisioningSucceeded, metav1.ConditionFalse)
	assert.Equal(t, common.PhaseNotReady, dashboard.Status.Phase)

	r.ManifestsBasePath = manifests
	reconcile(t, r)

	dashboard = getDashboard(t)
	assert.Equal(t, dashboard.Generation, dashboard.Status.ObservedGeneration)
}

func TestIntegration_PhaseTransitions_ReadyNotReady(t *testing.T) {
	r, _ := setupStatusContractDashboard(t, []string{"modelRegistry"})

	setModuleReadyReplicas(t, "model-registry", 1)
	reconcile(t, r)
	assertStatusHealthy(t, getDashboard(t))

	setModuleReadyReplicas(t, "model-registry", 0)
	reconcile(t, r)

	dashboard := getDashboard(t)
	assert.Equal(t, common.PhaseNotReady, dashboard.Status.Phase)
	assertConditionStatus(t, dashboard, common.ConditionTypeReady, metav1.ConditionFalse)
	assertConditionStatus(t, dashboard, common.ConditionTypeDegraded, metav1.ConditionTrue)

	setModuleReadyReplicas(t, "model-registry", 1)
	reconcile(t, r)
	assertStatusHealthy(t, getDashboard(t))
}

func setupStatusContractDashboard(t *testing.T, enabledModules []string) (*ctrlpkg.DashboardReconciler, string) {
	t.Helper()

	manifestSlugs := make([]string, 0, len(enabledModules))
	for _, module := range enabledModules {
		if module == "modelRegistry" {
			manifestSlugs = append(manifestSlugs, "model-registry")
		}
	}
	manifests := createIntegrationManifests(t, manifestSlugs)
	r := newManifestReconciler(manifests)
	dashboard := newDashboard(v1alpha1.DashboardSpec{
		Gateway: &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Modules: disableAllModulesExcept(enabledModules...),
	})

	require.NoError(t, k8sClient.Create(context.Background(), dashboard))
	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupModuleResources(t)
	})

	// The first reconcile adds the finalizer; the second runs the deployment pipeline.
	reconcile(t, r)
	reconcile(t, r)
	establishDashboardAvailability(t, r, odhDashboardName)

	return r, manifests
}

func setModuleReadyReplicas(t *testing.T, component string, ready int32) {
	t.Helper()

	deployments := listDeployments(t, component)
	require.Len(t, deployments, 1)
	deployment := deployments[0].DeepCopy()
	deployment.Status.Replicas = 1
	deployment.Status.UpdatedReplicas = ready
	deployment.Status.ReadyReplicas = ready
	deployment.Status.AvailableReplicas = ready
	require.NoError(t, k8sClient.Status().Update(context.Background(), deployment))
}

func dashboardRequest() ctrl.Request {
	return ctrl.Request{NamespacedName: types.NamespacedName{Name: v1alpha1.DashboardInstanceName}}
}

func assertConditionStatus(
	t *testing.T,
	dashboard *v1alpha1.Dashboard,
	conditionType common.ConditionType,
	want metav1.ConditionStatus,
) *common.Condition {
	t.Helper()

	condition := conditions.FindStatusCondition(dashboard, string(conditionType))
	require.NotNil(t, condition, "%s condition should be present", conditionType)
	assert.Equal(t, want, condition.Status, "%s condition status", conditionType)

	return condition
}

func assertStatusHealthy(t *testing.T, dashboard *v1alpha1.Dashboard) {
	t.Helper()

	assertConditionStatus(t, dashboard, common.ConditionTypeProvisioningSucceeded, metav1.ConditionTrue)
	assertConditionStatus(t, dashboard, common.ConditionTypeDegraded, metav1.ConditionFalse)
	assertConditionStatus(t, dashboard, common.ConditionTypeReady, metav1.ConditionTrue)
	assert.Equal(t, common.PhaseReady, dashboard.Status.Phase)
}
