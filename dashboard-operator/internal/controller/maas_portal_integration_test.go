//go:build integration

package controller_test

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	networkingv1 "k8s.io/api/networking/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/types"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"
	gatewayv1 "sigs.k8s.io/gateway-api/apis/v1"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/controller/conditions"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/metadata/labels"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/render/kustomize"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
	ctrlpkg "github.com/opendatahub-io/odh-dashboard/dashboard-operator/internal/controller"
)

// writeMaaSPortalManifest copies the portal distribution bundle into the
// integration fixture because reconciliation writes its params.env at runtime.
func writeMaaSPortalManifest(t *testing.T, base string) {
	t.Helper()

	source := filepath.Join("..", "..", "..", "manifests", "distributions", "maas-portal")
	destination := filepath.Join(base, "distributions", "maas-portal")
	require.NoError(t, os.CopyFS(destination, os.DirFS(source)))
}

// writeDashboardRouteManifest adds the rendered RHOAI core route to the minimal
// integration fixture so a managed Dashboard exercises both shared routes.
func writeDashboardRouteManifest(t *testing.T, base string) {
	t.Helper()

	source := filepath.Join("..", "..", "..", "manifests", "rhoai")
	rendered, err := kustomize.NewEngine().Render(source, kustomize.WithNamespace(integrationNamespace))
	require.NoError(t, err)
	var routeManifest []byte
	for i := range rendered {
		resource := &rendered[i]
		if resource.GetKind() == "HTTPRoute" && resource.GetName() == "rhods-dashboard" {
			routeManifest, err = json.Marshal(resource.Object)
			require.NoError(t, err)
			break
		}
	}
	require.NotEmpty(t, routeManifest, "RHOAI core HTTPRoute was not rendered")

	overlay := filepath.Join(base, "rhoai")
	require.NoError(t, os.WriteFile(filepath.Join(overlay, "kustomization.yaml"), []byte(`apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - configmap.yaml
  - httproute.yaml
`), 0644))
	require.NoError(t, os.WriteFile(filepath.Join(overlay, "httproute.yaml"), routeManifest, 0644))
}

func cleanupMaaSPortalResources(t *testing.T, r *ctrlpkg.DashboardReconciler) {
	t.Helper()
	pending, err := r.DeleteMaaSPortalResources(context.Background())
	require.NoError(t, err)
	require.False(t, pending)
}

func getPortalResource(t *testing.T, apiVersion, kind, name string) *unstructured.Unstructured {
	t.Helper()
	resource := &unstructured.Unstructured{}
	resource.SetAPIVersion(apiVersion)
	resource.SetKind(kind)
	err := k8sClient.Get(context.Background(), types.NamespacedName{Name: name, Namespace: integrationNamespace}, resource)
	if err != nil {
		return nil
	}
	return resource
}

// conditionStatus returns the status of the named condition on the Dashboard,
// or an empty string when the condition is absent.
func conditionStatus(dashboard *v1alpha1.Dashboard, conditionType string) metav1.ConditionStatus {
	for i := range dashboard.Status.Conditions {
		if dashboard.Status.Conditions[i].Type == conditionType {
			return dashboard.Status.Conditions[i].Status
		}
	}

	return ""
}

func conditionReason(dashboard *v1alpha1.Dashboard, conditionType string) string {
	for i := range dashboard.Status.Conditions {
		if dashboard.Status.Conditions[i].Type == conditionType {
			return dashboard.Status.Conditions[i].Reason
		}
	}

	return ""
}

func TestIntegration_MaaSPortalConditionMigration(t *testing.T) {
	tests := []struct {
		name         string
		coreState    common.ManagementState
		portalState  string
		platform     cluster.Platform
		portalReady  bool
		wantReason   string
		wantSeverity common.ConditionSeverity
		wantReady    metav1.ConditionStatus
		wantPhase    common.Phase
	}{
		{name: "core only", coreState: "Managed", portalState: "Removed", platform: cluster.SelfManagedRhoai, wantReason: "Disabled", wantSeverity: common.ConditionSeverityInfo, wantReady: metav1.ConditionTrue, wantPhase: common.PhaseReady},
		{name: "portal only", coreState: "Removed", portalState: "Managed", platform: cluster.SelfManagedRhoai, portalReady: true, wantReason: "Deployed", wantReady: metav1.ConditionTrue, wantPhase: common.PhaseReady},
		{name: "combined", coreState: "Managed", portalState: "Managed", platform: cluster.SelfManagedRhoai, portalReady: true, wantReason: "Deployed", wantReady: metav1.ConditionTrue, wantPhase: common.PhaseReady},
		{name: "both removed", coreState: "Removed", portalState: "Removed", platform: cluster.SelfManagedRhoai, wantReason: "Disabled", wantSeverity: common.ConditionSeverityInfo, wantReady: metav1.ConditionFalse, wantPhase: common.PhaseNotReady},
		{name: "unsupported with core", coreState: "Managed", portalState: "Managed", platform: cluster.OpenDataHub, wantReason: "UnsupportedPlatform", wantSeverity: common.ConditionSeverityInfo, wantReady: metav1.ConditionTrue, wantPhase: common.PhaseReady},
		{name: "unsupported without core", coreState: "Removed", portalState: "Managed", platform: cluster.OpenDataHub, wantReason: "UnsupportedPlatform", wantSeverity: common.ConditionSeverityInfo, wantReady: metav1.ConditionFalse, wantPhase: common.PhaseNotReady},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ctx := context.Background()
			base := createIntegrationManifests(t, []string{"maas", "gen-ai"})
			writeMaaSPortalManifest(t, base)
			r := &ctrlpkg.DashboardReconciler{
				Client: k8sClient, Scheme: k8sClient.Scheme(), ManifestsBasePath: base,
				Platform: tt.platform, Namespace: integrationNamespace, ApplicationsNamespace: integrationNamespace,
			}
			dashboard := newDashboard(v1alpha1.DashboardSpec{
				ManagementSpec: common.ManagementSpec{ManagementState: tt.coreState},
				Gateway:        &v1alpha1.GatewaySpec{Domain: "test.example.com"},
				Modules:        disableAllModulesExcept("maas", "genAi"),
				MaaSPortal:     &v1alpha1.MaaSPortalSpec{ManagementState: tt.portalState},
				Observability:  &v1alpha1.ObservabilitySpec{Enabled: false},
			})
			require.NoError(t, k8sClient.Create(ctx, dashboard))
			t.Cleanup(func() {
				deleteDashboard(t)
				cleanupMaaSPortalResources(t, r)
				cleanupModuleResources(t)
			})
			reconcile(t, r)
			reconcile(t, r)
			for _, component := range []string{"maas", "gen-ai"} {
				for _, deployment := range listDeployments(t, component) {
					deployment.Status.Replicas = 1
					deployment.Status.ReadyReplicas = 1
					require.NoError(t, k8sClient.Status().Update(ctx, &deployment))
				}
			}
			if tt.coreState == common.Managed {
				dashboardName := odhDashboardName
				if tt.platform == cluster.SelfManagedRhoai {
					dashboardName = rhoaiDashboardName
				}
				establishDashboardAvailability(t, r, dashboardName)
			}
			if tt.portalReady {
				deployment := &appsv1.Deployment{}
				require.NoError(t, k8sClient.Get(ctx, types.NamespacedName{Name: "maas-portal", Namespace: integrationNamespace}, deployment))
				deployment.Status.ObservedGeneration = deployment.Generation
				deployment.Status.Replicas = 1
				deployment.Status.ReadyReplicas = 1
				deployment.Status.AvailableReplicas = 1
				deployment.Status.Conditions = []appsv1.DeploymentCondition{{Type: appsv1.DeploymentAvailable, Status: corev1.ConditionTrue}}
				require.NoError(t, k8sClient.Status().Update(ctx, deployment))
				route := &gatewayv1.HTTPRoute{}
				require.NoError(t, k8sClient.Get(ctx, types.NamespacedName{Name: "maas-portal", Namespace: integrationNamespace}, route))
				route.Status.Parents = []gatewayv1.RouteParentStatus{{ParentRef: route.Spec.ParentRefs[0], Conditions: []metav1.Condition{
					{Type: string(gatewayv1.RouteConditionAccepted), Status: metav1.ConditionTrue, ObservedGeneration: route.Generation},
					{Type: string(gatewayv1.RouteConditionResolvedRefs), Status: metav1.ConditionTrue, ObservedGeneration: route.Generation},
				}}}
				require.NoError(t, k8sClient.Status().Update(ctx, route))
			}

			// Model persisted pre-upgrade status with no canonical portal condition.
			// A stale failure must not block healthy operands after migration.
			dashboard = getDashboard(t)
			conditions.RemoveStatusCondition(dashboard, ctrlpkg.ConditionMaaSPortalAvailable)
			dashboard.Status.Conditions = append(dashboard.Status.Conditions, common.Condition{
				Type: ctrlpkg.LegacyConditionMaaSConsumerPortalAvailable, Status: metav1.ConditionFalse,
				Reason: "MaaSConsumerPortalDeployFailed", Severity: common.ConditionSeverityError,
				LastTransitionTime: metav1.Now(),
			})
			require.NoError(t, k8sClient.Status().Update(ctx, dashboard))
			require.NotNil(t, conditions.FindStatusCondition(getDashboard(t), ctrlpkg.LegacyConditionMaaSConsumerPortalAvailable))
			reconcile(t, r)

			updated := getDashboard(t)
			assert.Nil(t, conditions.FindStatusCondition(updated, ctrlpkg.LegacyConditionMaaSConsumerPortalAvailable))
			portal := conditions.FindStatusCondition(updated, "MaaSPortalAvailable")
			require.NotNil(t, portal)
			assert.Equal(t, tt.wantReason, portal.Reason)
			if tt.wantSeverity != "" {
				assert.Equal(t, tt.wantSeverity, portal.Severity)
			}
			if tt.portalReady {
				assert.Equal(t, metav1.ConditionTrue, portal.Status)
			} else {
				assert.Equal(t, metav1.ConditionFalse, portal.Status)
			}
			assert.Equal(t, tt.wantReady, conditionStatus(updated, string(common.ConditionTypeReady)))
			assert.Equal(t, tt.wantPhase, updated.Status.Phase)

			// Backdate persisted conditions to expose timestamp churn even when
			// consecutive reconciliations occur within the same second.
			oldTime := metav1.NewTime(time.Unix(1, 0))
			for i := range updated.Status.Conditions {
				updated.Status.Conditions[i].LastTransitionTime = oldTime
			}
			require.NoError(t, k8sClient.Status().Update(ctx, updated))
			stable := getDashboard(t)
			for range 2 {
				reconcile(t, r)
				updated = getDashboard(t)
				assert.Equal(t, stable.Status, updated.Status)
				assert.Equal(t, stable.ResourceVersion, updated.ResourceVersion, "stable status must not generate update events")
			}

			// A previous canonical failure must not block recovery. A reason or
			// severity change alone must preserve the time; a status change must not.
			for _, previousStatus := range []metav1.ConditionStatus{metav1.ConditionFalse, metav1.ConditionTrue} {
				updated = getDashboard(t)
				conditions.RemoveStatusCondition(updated, ctrlpkg.ConditionMaaSPortalAvailable)
				conditions.SetStatusCondition(updated, common.Condition{
					Type: ctrlpkg.ConditionMaaSPortalAvailable, Status: previousStatus,
					Reason: "MaaSPortalFederationConfigMapFailed", Message: "previous reconciliation failed",
					Severity: common.ConditionSeverityError, LastTransitionTime: oldTime,
				})
				require.NoError(t, k8sClient.Status().Update(ctx, updated))
				reconcile(t, r)
				recovered := conditions.FindStatusCondition(getDashboard(t), ctrlpkg.ConditionMaaSPortalAvailable)
				require.NotNil(t, recovered)
				assert.Equal(t, portal.Status, recovered.Status)
				assert.Equal(t, tt.wantReason, recovered.Reason)
				assert.Equal(t, tt.wantReady, conditionStatus(getDashboard(t), string(common.ConditionTypeReady)))
				if previousStatus == recovered.Status {
					assert.True(t, oldTime.Equal(&recovered.LastTransitionTime))
				} else {
					assert.True(t, recovered.LastTransitionTime.After(oldTime.Time))
				}
			}
		})
	}
}

func TestIntegration_CoreDashboardAndMaaSPortalRoutesShareGateway(t *testing.T) {
	base := createIntegrationManifests(t, []string{"maas", "gen-ai"})
	writeDashboardRouteManifest(t, base)
	writeMaaSPortalManifest(t, base)

	r := &ctrlpkg.DashboardReconciler{
		Client:                k8sClient,
		Scheme:                k8sClient.Scheme(),
		ManifestsBasePath:     base,
		Platform:              cluster.SelfManagedRhoai,
		Namespace:             integrationNamespace,
		ApplicationsNamespace: integrationNamespace,
	}
	dashboard := newDashboard(v1alpha1.DashboardSpec{
		ManagementSpec: common.ManagementSpec{ManagementState: "Managed"},
		Gateway:        &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Modules:        disableAllModulesExcept("maas", "genAi"),
		MaaSPortal:     &v1alpha1.MaaSPortalSpec{ManagementState: "Managed"},
	})
	require.NoError(t, k8sClient.Create(context.Background(), dashboard))
	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupMaaSPortalResources(t, r)
		cleanupModuleResources(t)
		deleteIgnoreNotFound(t, &gatewayv1.HTTPRoute{ObjectMeta: metav1.ObjectMeta{Name: "rhods-dashboard", Namespace: integrationNamespace}})
	})

	// The first pass adds the finalizer; the second applies the core and portal bundles.
	reconcile(t, r)
	reconcile(t, r)

	for _, tt := range []struct {
		name string
		path string
	}{
		{name: "rhods-dashboard", path: "/"},
		{name: "maas-portal", path: "/maas-portal"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			route := &gatewayv1.HTTPRoute{}
			require.NoError(t, k8sClient.Get(context.Background(), types.NamespacedName{Name: tt.name, Namespace: integrationNamespace}, route))
			assert.Empty(t, route.Spec.Hostnames)
			require.Len(t, route.Spec.ParentRefs, 1)
			assert.Equal(t, gatewayv1.ObjectName("data-science-gateway"), route.Spec.ParentRefs[0].Name)
			require.NotEmpty(t, route.Spec.Rules)
			require.NotEmpty(t, route.Spec.Rules[0].Matches)
			require.NotNil(t, route.Spec.Rules[0].Matches[0].Path)
			assert.Equal(t, tt.path, *route.Spec.Rules[0].Matches[0].Path.Value)
		})
	}
}

func TestIntegration_MaaSPortalLifecycle(t *testing.T) {
	base := createIntegrationManifests(t, []string{"maas", "gen-ai"})
	writeMaaSPortalManifest(t, base)

	r := &ctrlpkg.DashboardReconciler{
		Client:                k8sClient,
		Scheme:                k8sClient.Scheme(),
		ManifestsBasePath:     base,
		Platform:              cluster.SelfManagedRhoai,
		Namespace:             integrationNamespace,
		ApplicationsNamespace: integrationNamespace,
	}

	dashboard := newDashboard(v1alpha1.DashboardSpec{
		ManagementSpec: common.ManagementSpec{ManagementState: "Removed"},
		Gateway:        &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Modules:        disableAllModulesExcept("maas", "genAi"),
		MaaSPortal:     &v1alpha1.MaaSPortalSpec{ManagementState: "Managed"},
	})

	ctx := context.Background()
	require.NoError(t, k8sClient.Create(ctx, dashboard))

	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupMaaSPortalResources(t, r)
		cleanupModuleResources(t)
	})

	reconcile(t, r)
	reconcile(t, r)

	for _, resource := range []struct{ apiVersion, kind, name string }{
		{"apps/v1", "Deployment", "maas-portal"},
		{"v1", "Service", "maas-portal"},
		{"v1", "ServiceAccount", "maas-portal"},
		{"networking.k8s.io/v1", "NetworkPolicy", "maas-portal"},
		{"networking.k8s.io/v1", "NetworkPolicy", "maas-portal-perses"},
		{"v1", "ConfigMap", "maas-portal-federation-config"},
		{"gateway.networking.k8s.io/v1", "HTTPRoute", "maas-portal"},
		{"rbac.authorization.k8s.io/v1", "ClusterRole", "maas-portal"},
		{"rbac.authorization.k8s.io/v1", "ClusterRoleBinding", "maas-portal"},
		{"rbac.authorization.k8s.io/v1", "Role", "maas-portal-dashboard-brand"},
		{"rbac.authorization.k8s.io/v1", "RoleBinding", "maas-portal-dashboard-brand"},
	} {
		assert.NotNil(t, getPortalResource(t, resource.apiVersion, resource.kind, resource.name), "%s/%s should be deployed", resource.kind, resource.name)
	}
	assert.Empty(t, getDashboard(t).Status.MaaSPortalURL,
		"the URL is not published before the portal is available")

	// Report the normally controller-managed Deployment and HTTPRoute status so
	// this envtest can verify the aggregate Ready condition for portal-only use.
	deployment := &appsv1.Deployment{}
	require.NoError(t, k8sClient.Get(ctx, types.NamespacedName{Name: "maas-portal", Namespace: integrationNamespace}, deployment))
	deployment.Status.ObservedGeneration = deployment.Generation
	deployment.Status.Replicas = 1
	deployment.Status.ReadyReplicas = 1
	deployment.Status.AvailableReplicas = 1
	deployment.Status.Conditions = []appsv1.DeploymentCondition{{Type: appsv1.DeploymentAvailable, Status: corev1.ConditionTrue}}
	require.NoError(t, k8sClient.Status().Update(ctx, deployment))
	for _, name := range []string{"maas-ui", "gen-ai-ui"} {
		moduleDeployment := &appsv1.Deployment{}
		require.NoError(t, k8sClient.Get(ctx, types.NamespacedName{Name: name, Namespace: integrationNamespace}, moduleDeployment))
		moduleDeployment.Status.Replicas = 1
		moduleDeployment.Status.ReadyReplicas = 1
		moduleDeployment.Status.Conditions = []appsv1.DeploymentCondition{{Type: appsv1.DeploymentAvailable, Status: corev1.ConditionTrue}}
		require.NoError(t, k8sClient.Status().Update(ctx, moduleDeployment))
	}
	route := &gatewayv1.HTTPRoute{}
	require.NoError(t, k8sClient.Get(ctx, types.NamespacedName{Name: "maas-portal", Namespace: integrationNamespace}, route))
	assert.Empty(t, route.Spec.Hostnames, "the portal route must use the shared Gateway hostname contract")
	require.Len(t, route.Spec.ParentRefs, 1)
	assert.Equal(t, gatewayv1.ObjectName("data-science-gateway"), route.Spec.ParentRefs[0].Name)
	require.Len(t, route.Spec.Rules, 2)
	require.Len(t, route.Spec.Rules[0].Matches, 1)
	require.NotNil(t, route.Spec.Rules[0].Matches[0].Path)
	assert.Equal(t, gatewayv1.PathMatchExact, *route.Spec.Rules[0].Matches[0].Path.Type)
	assert.Equal(t, "/maas-portal", *route.Spec.Rules[0].Matches[0].Path.Value)
	require.Len(t, route.Spec.Rules[1].Matches, 1)
	require.NotNil(t, route.Spec.Rules[1].Matches[0].Path)
	assert.Equal(t, gatewayv1.PathMatchPathPrefix, *route.Spec.Rules[1].Matches[0].Path.Type)
	assert.Equal(t, "/maas-portal", *route.Spec.Rules[1].Matches[0].Path.Value)

	// Model an upgrade from the previous bundle. Applying this object with the
	// operator's field owner means the next reconciliation must remove the
	// formerly-owned hostname and retire the browser prefix without replacing
	// the route's resource identity.
	preFixRoute := route.DeepCopy()
	preFixRoute.Spec.Hostnames = []gatewayv1.Hostname{"test.example.com"}
	for i := range preFixRoute.Spec.Rules {
		preFixRoute.Spec.Rules[i].Matches[0].Path.Value = new("/maas-consumer-portal")
	}
	preFixRoute.Spec.Rules[0].Filters[0].RequestRedirect.Path.ReplaceFullPath = new("/maas-consumer-portal/")
	preFixObject, err := runtime.DefaultUnstructuredConverter.ToUnstructured(preFixRoute)
	require.NoError(t, err)
	preFix := &unstructured.Unstructured{Object: preFixObject}
	preFix.SetAPIVersion(gatewayv1.GroupVersion.String())
	preFix.SetKind("HTTPRoute")
	unstructured.RemoveNestedField(preFix.Object, "metadata", "managedFields")
	unstructured.RemoveNestedField(preFix.Object, "metadata", "resourceVersion")
	unstructured.RemoveNestedField(preFix.Object, "metadata", "uid")
	unstructured.RemoveNestedField(preFix.Object, "status")
	require.NoError(t, k8sClient.Apply(ctx, client.ApplyConfigurationFromUnstructured(preFix), client.FieldOwner("dashboard-operator")))
	require.NoError(t, k8sClient.Get(ctx, types.NamespacedName{Name: "maas-portal", Namespace: integrationNamespace}, route))
	previousRouteUID := route.GetUID()
	assert.Equal(t, []gatewayv1.Hostname{"test.example.com"}, route.Spec.Hostnames)
	route.Status.Parents = []gatewayv1.RouteParentStatus{{ParentRef: route.Spec.ParentRefs[0], Conditions: []metav1.Condition{
		{Type: string(gatewayv1.RouteConditionAccepted), Status: metav1.ConditionTrue, ObservedGeneration: route.Generation},
		{Type: string(gatewayv1.RouteConditionResolvedRefs), Status: metav1.ConditionTrue, ObservedGeneration: route.Generation},
	}}}
	require.NoError(t, k8sClient.Status().Update(ctx, route))
	for range 2 {
		result := reconcile(t, r)
		assert.Equal(t, ctrlpkg.MaaSPortalRetryInterval, result.RequeueAfter)
		assert.Equal(t, "MigrationPending", conditionReason(getDashboard(t), ctrlpkg.ConditionMaaSPortalAvailable))
		require.NoError(t, k8sClient.Get(ctx, types.NamespacedName{Name: "maas-portal", Namespace: integrationNamespace}, route))
		assert.Equal(t, previousRouteUID, route.GetUID())
		assert.Equal(t, preFixRoute.Spec, route.Spec, "healthy old replicas must retain the old browser prefix while rollout is stalled")
		assert.Empty(t, getDashboard(t).Status.MaaSPortalURL, "do not publish the new URL before prefix cutover")
	}
	require.NoError(t, k8sClient.Get(ctx, types.NamespacedName{Name: "maas-portal", Namespace: integrationNamespace}, deployment))
	assert.Zero(t, deployment.Status.UpdatedReplicas)
	deployment.Status.ObservedGeneration = deployment.Generation
	deployment.Status.UpdatedReplicas = 1
	require.NoError(t, k8sClient.Status().Update(ctx, deployment))
	reconcile(t, r)
	require.NoError(t, k8sClient.Get(ctx, types.NamespacedName{Name: "maas-portal", Namespace: integrationNamespace}, route))
	assert.Equal(t, previousRouteUID, route.GetUID(), "removing hostnames must update the existing HTTPRoute")
	assert.Empty(t, route.Spec.Hostnames)
	for _, rule := range route.Spec.Rules {
		assert.Equal(t, "/maas-portal", *rule.Matches[0].Path.Value, "reconciliation must retire the previous browser prefix")
	}
	assert.Equal(t, "/maas-portal/", *route.Spec.Rules[0].Filters[0].RequestRedirect.Path.ReplaceFullPath)
	for i := range route.Status.Parents[0].Conditions {
		route.Status.Parents[0].Conditions[i].ObservedGeneration = route.Generation
	}
	require.NoError(t, k8sClient.Status().Update(ctx, route))
	discoveryResult := reconcile(t, r)
	assert.Equal(t, ctrlpkg.ObservabilityRetryInterval, discoveryResult.RequeueAfter,
		"a ready portal must keep checking for Perses when observability is not configured")

	updated := getDashboard(t)
	assert.Equal(t, common.PhaseReady, updated.Status.Phase)
	assert.Equal(t, metav1.ConditionTrue, conditionStatus(updated, string(common.ConditionTypeReady)))
	assert.Equal(t, metav1.ConditionTrue, conditionStatus(updated, "MaaSPortalAvailable"))
	assert.Equal(t, "https://test.example.com/maas-portal/", updated.Status.MaaSPortalURL)
	assert.Equal(t, updated.Status.MaaSPortalURL, updated.Status.MaaSConsumerPortalURL)

	// Updating a portal input reapplies the complete bundle, but retains the
	// previous URL until the Deployment and HTTPRoute have observed the update.
	t.Setenv("RELATED_IMAGE_ODH_CORE_BFF_IMAGE", "registry.example.com/odh-core-bff:updated")
	updated.Spec.Gateway.Domain = "updated.example.com"
	require.NoError(t, k8sClient.Update(ctx, updated))
	reconcile(t, r)
	deployment = &appsv1.Deployment{}
	require.NoError(t, k8sClient.Get(ctx, types.NamespacedName{Name: "maas-portal", Namespace: integrationNamespace}, deployment))
	require.Len(t, deployment.Spec.Template.Spec.Containers, 1)
	assert.Equal(t, "registry.example.com/odh-core-bff:updated", deployment.Spec.Template.Spec.Containers[0].Image)
	route = &gatewayv1.HTTPRoute{}
	require.NoError(t, k8sClient.Get(ctx, types.NamespacedName{Name: "maas-portal", Namespace: integrationNamespace}, route))
	assert.Equal(t, previousRouteUID, route.GetUID(), "gateway-domain changes must update the existing HTTPRoute")
	assert.Empty(t, route.Spec.Hostnames, "gateway-domain changes must not restore route hostnames")
	assert.Equal(t, "https://test.example.com/maas-portal/", getDashboard(t).Status.MaaSPortalURL)

	deployment.Status.ObservedGeneration = deployment.Generation
	require.NoError(t, k8sClient.Status().Update(ctx, deployment))
	for i := range route.Status.Parents[0].Conditions {
		route.Status.Parents[0].Conditions[i].ObservedGeneration = route.Generation
	}
	require.NoError(t, k8sClient.Status().Update(ctx, route))
	reconcile(t, r)
	assert.Equal(t, "https://updated.example.com/maas-portal/", getDashboard(t).Status.MaaSPortalURL)

	// A transient bundle apply error reports an actionable condition, requests a
	// retry, and retains the previously verified endpoint.
	updated = getDashboard(t)
	previousObservedGeneration := updated.Status.ObservedGeneration
	updated.Spec.Gateway.Domain = "failed.example.com"
	require.NoError(t, k8sClient.Update(ctx, updated))
	failedGeneration := updated.Generation
	assert.Greater(t, failedGeneration, previousObservedGeneration)
	watchClient, err := client.NewWithWatch(restCfg, client.Options{Scheme: k8sClient.Scheme()})
	require.NoError(t, err)
	failingReconciler := *r
	failingReconciler.Client = interceptor.NewClient(watchClient, interceptor.Funcs{
		Apply: func(ctx context.Context, delegate client.WithWatch, configuration runtime.ApplyConfiguration, options ...client.ApplyOption) error {
			data, err := json.Marshal(configuration)
			if err != nil {
				return err
			}
			if strings.Contains(string(data), `"kind":"Deployment"`) && strings.Contains(string(data), `"name":"maas-portal"`) {
				return errors.New("simulated MaaS Portal apply failure")
			}
			return delegate.Apply(ctx, configuration, options...)
		},
	})
	result := reconcile(t, &failingReconciler)
	assert.Equal(t, ctrlpkg.MaaSPortalRetryInterval, result.RequeueAfter)
	updated = getDashboard(t)
	assert.Equal(t, "MaaSPortalDeployFailed", conditionReason(updated, "MaaSPortalAvailable"))
	assert.Equal(t, "https://updated.example.com/maas-portal/", updated.Status.MaaSPortalURL)
	assert.Equal(t, previousObservedGeneration, updated.Status.ObservedGeneration,
		"portal apply failures must leave observedGeneration behind the failed spec generation")

	// Clear the injected failure and verify the next successful reconcile advances
	// observedGeneration to the pending spec generation.
	reconcile(t, r)
	updated = getDashboard(t)
	assert.Equal(t, failedGeneration, updated.Status.ObservedGeneration)

	// service-ca normally creates this unlabelled Secret; model it explicitly to
	// verify portal removal does not rely on owner-reference garbage collection.
	require.NoError(t, k8sClient.Create(ctx, &corev1.Secret{ObjectMeta: metav1.ObjectMeta{Name: "maas-portal-tls", Namespace: integrationNamespace}}))

	// Disable the portal and remove its resources.
	dashboard = getDashboard(t)
	dashboard.Spec.MaaSPortal = &v1alpha1.MaaSPortalSpec{ManagementState: "Removed"}
	require.NoError(t, k8sClient.Update(ctx, dashboard))

	reconcile(t, r)

	for _, resource := range []struct{ apiVersion, kind, name string }{
		{"apps/v1", "Deployment", "maas-portal"},
		{"v1", "Service", "maas-portal"},
		{"v1", "ServiceAccount", "maas-portal"},
		{"networking.k8s.io/v1", "NetworkPolicy", "maas-portal"},
		{"networking.k8s.io/v1", "NetworkPolicy", "maas-portal-perses"},
		{"v1", "ConfigMap", "maas-portal-federation-config"},
		{"gateway.networking.k8s.io/v1", "HTTPRoute", "maas-portal"},
		{"rbac.authorization.k8s.io/v1", "ClusterRole", "maas-portal"},
		{"rbac.authorization.k8s.io/v1", "ClusterRoleBinding", "maas-portal"},
		{"rbac.authorization.k8s.io/v1", "Role", "maas-portal-dashboard-brand"},
		{"rbac.authorization.k8s.io/v1", "RoleBinding", "maas-portal-dashboard-brand"},
		{"v1", "Secret", "maas-portal-tls"},
	} {
		assert.Nil(t, getPortalResource(t, resource.apiVersion, resource.kind, resource.name), "%s/%s should be removed", resource.kind, resource.name)
	}
	assert.Empty(t, getDashboard(t).Status.MaaSPortalURL)
}

func TestIntegration_MaaSPortalManagedFailurePreservesObservedGeneration(t *testing.T) {
	base := createIntegrationManifests(t, []string{"maas", "gen-ai"})
	writeMaaSPortalManifest(t, base)
	r := &ctrlpkg.DashboardReconciler{
		Client: k8sClient, Scheme: k8sClient.Scheme(), ManifestsBasePath: base,
		Platform: cluster.SelfManagedRhoai, Namespace: integrationNamespace, ApplicationsNamespace: integrationNamespace,
	}
	dashboard := newDashboard(v1alpha1.DashboardSpec{
		ManagementSpec: common.ManagementSpec{ManagementState: "Managed"},
		Gateway:        &v1alpha1.GatewaySpec{Domain: "managed.example.com"},
		Modules:        disableAllModulesExcept("maas", "genAi"),
		MaaSPortal:     &v1alpha1.MaaSPortalSpec{ManagementState: "Managed"},
	})
	ctx := context.Background()
	require.NoError(t, k8sClient.Create(ctx, dashboard))
	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupMaaSPortalResources(t, r)
		cleanupModuleResources(t)
	})

	reconcile(t, r)
	reconcile(t, r)
	previousObservedGeneration := getDashboard(t).Status.ObservedGeneration
	updated := getDashboard(t)
	updated.Spec.Gateway.Domain = "managed-failed.example.com"
	require.NoError(t, k8sClient.Update(ctx, updated))
	failedGeneration := updated.Generation

	watchClient, err := client.NewWithWatch(restCfg, client.Options{Scheme: k8sClient.Scheme()})
	require.NoError(t, err)
	failingReconciler := *r
	failingReconciler.Client = interceptor.NewClient(watchClient, interceptor.Funcs{
		Apply: func(ctx context.Context, delegate client.WithWatch, configuration runtime.ApplyConfiguration, options ...client.ApplyOption) error {
			data, err := json.Marshal(configuration)
			if err != nil {
				return err
			}
			if strings.Contains(string(data), `"kind":"Deployment"`) && strings.Contains(string(data), `"name":"maas-portal"`) {
				return errors.New("simulated managed MaaS Portal apply failure")
			}
			return delegate.Apply(ctx, configuration, options...)
		},
	})
	reconcile(t, &failingReconciler)
	assert.Equal(t, previousObservedGeneration, getDashboard(t).Status.ObservedGeneration)

	reconcile(t, r)
	assert.Equal(t, failedGeneration, getDashboard(t).Status.ObservedGeneration)
}

// TestIntegration_MaaSPortalResourcesPreservedWhenCoreRemoved verifies
// that core-dashboard teardown preserves the independent portal operand.
func TestIntegration_MaaSPortalResourcesPreservedWhenCoreRemoved(t *testing.T) {
	base := createIntegrationManifests(t, []string{"maas", "gen-ai"})
	writeMaaSPortalManifest(t, base)

	r := &ctrlpkg.DashboardReconciler{
		Client:                k8sClient,
		Scheme:                k8sClient.Scheme(),
		ManifestsBasePath:     base,
		Platform:              cluster.SelfManagedRhoai,
		Namespace:             integrationNamespace,
		ApplicationsNamespace: integrationNamespace,
	}

	dashboard := newDashboard(v1alpha1.DashboardSpec{
		ManagementSpec:            common.ManagementSpec{ManagementState: "Removed"},
		ModelRegistryOCIBaseImage: "mirror.example.com/Busybox:1",
		Gateway:                   &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Modules:                   disableAllModulesExcept("maas", "genAi"),
		MaaSPortal:                &v1alpha1.MaaSPortalSpec{ManagementState: "Managed"},
	})

	ctx := context.Background()
	require.NoError(t, k8sClient.Create(ctx, dashboard))

	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupMaaSPortalResources(t, r)
		cleanupModuleResources(t)
	})

	reconcile(t, r)
	reconcile(t, r)

	// Core dashboard is torn down but the portal stays enabled, so its
	// independently-managed Deployment and HTTPRoute must be preserved.
	dashboard = getDashboard(t)
	dashboard.Spec.ManagementState = "Removed"
	require.NoError(t, k8sClient.Update(ctx, dashboard))

	reconcile(t, r)

	assert.NotNil(t, getPortalResource(t, "apps/v1", "Deployment", "maas-portal"))
	assert.NotNil(t, getPortalResource(t, "gateway.networking.k8s.io/v1", "HTTPRoute", "maas-portal"))

	assert.Len(t, listDeployments(t, "maas"), 1)
	assert.Len(t, listDeployments(t, "gen-ai"), 1)
	updated := getDashboard(t)
	assert.Equal(t, metav1.ConditionFalse, conditionStatus(updated, "MaaSPortalAvailable"),
		"MaaS Portal must report unavailable while its shared MaaS/GenAI deployments are not ready")
	assert.Equal(t, "MaaSPortalRequiredModuleUnavailable", conditionReason(updated, "MaaSPortalAvailable"))
}

func TestIntegration_MaaSPortalModuleDemandMatrix(t *testing.T) {
	tests := []struct {
		name                 string
		coreState            string
		maasPortalState      string
		wantSharedBFFs       bool
		wantMaaSPortalConfig bool
	}{
		{name: "Core Dashboard only", coreState: "Managed", maasPortalState: "Removed", wantSharedBFFs: true},
		{name: "Core Dashboard and MaaS Portal", coreState: "Managed", maasPortalState: "Managed", wantSharedBFFs: true, wantMaaSPortalConfig: true},
		{name: "MaaS Portal only", coreState: "Removed", maasPortalState: "Managed", wantSharedBFFs: true, wantMaaSPortalConfig: true},
		{name: "both operands removed", coreState: "Removed", maasPortalState: "Removed"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			base := createIntegrationManifests(t, []string{"maas", "gen-ai"})
			writeMaaSPortalManifest(t, base)
			r := &ctrlpkg.DashboardReconciler{Client: k8sClient, Scheme: k8sClient.Scheme(), ManifestsBasePath: base, Platform: cluster.SelfManagedRhoai, Namespace: integrationNamespace, ApplicationsNamespace: integrationNamespace}
			dashboard := newDashboard(v1alpha1.DashboardSpec{ManagementSpec: common.ManagementSpec{ManagementState: common.ManagementState(tt.coreState)}, Gateway: &v1alpha1.GatewaySpec{Domain: "test.example.com"}, Modules: disableAllModulesExcept("maas", "genAi"), MaaSPortal: &v1alpha1.MaaSPortalSpec{ManagementState: tt.maasPortalState}})
			require.NoError(t, k8sClient.Create(context.Background(), dashboard))
			t.Cleanup(func() {
				deleteDashboard(t)
				cleanupMaaSPortalResources(t, r)
				cleanupModuleResources(t)
			})
			reconcile(t, r)
			reconcile(t, r)

			if tt.wantSharedBFFs {
				assert.Len(t, listDeployments(t, "maas"), 1, "one MaaS BFF Deployment")
				assert.Len(t, listServices(t, "maas"), 1, "one MaaS BFF Service")
				assert.Len(t, listDeployments(t, "gen-ai"), 1, "one GenAI BFF Deployment")
				assert.Len(t, listServices(t, "gen-ai"), 1, "one GenAI BFF Service")
			} else {
				assert.Empty(t, listDeployments(t, "maas"))
				assert.Empty(t, listServices(t, "maas"))
				assert.Empty(t, listDeployments(t, "gen-ai"))
				assert.Empty(t, listServices(t, "gen-ai"))
			}

			maasPortalConfig := getConfigMap(t, "maas-portal-federation-config")
			if !tt.wantMaaSPortalConfig {
				assert.Nil(t, maasPortalConfig)
				return
			}
			require.NotNil(t, maasPortalConfig)
			assert.Equal(t, "maas-portal", maasPortalConfig.Labels[labels.PlatformPartOf])
			entries := parseFederationEntries(t, maasPortalConfig)
			require.Len(t, entries, 2)
			assert.NotNil(t, findFederationEntry(entries, "maas"))
			assert.NotNil(t, findFederationEntry(entries, "genAi"))
		})
	}
}

func TestIntegration_MaaSPortalLegacyResourceMigration(t *testing.T) {
	ctx := context.Background()
	const legacyName = "maas-consumer-portal"
	installPersesCRD(t)
	base := createIntegrationManifests(t, []string{"maas", "gen-ai"})
	writeMaaSPortalManifest(t, base)
	writePortalObservabilityOverlay(t, base)
	for _, slug := range []string{"maas", "gen-ai"} {
		moduleDir := filepath.Join(base, "modules", slug)
		policy, err := os.ReadFile(filepath.Join("..", "..", "..", "manifests", "modules", slug, "networkpolicy.yaml"))
		require.NoError(t, err)
		require.NoError(t, os.WriteFile(filepath.Join(moduleDir, "networkpolicy.yaml"), policy, 0644))
		file := filepath.Join(moduleDir, "kustomization.yaml")
		kustomization, err := os.ReadFile(file)
		require.NoError(t, err)
		require.NoError(t, os.WriteFile(file, []byte(strings.Replace(string(kustomization), "resources:\n", "resources:\n  - networkpolicy.yaml\n", 1)), 0644))
	}
	r := &ctrlpkg.DashboardReconciler{Client: newIsolatedClient(t), Scheme: k8sClient.Scheme(), ManifestsBasePath: base,
		Platform: cluster.SelfManagedRhoai, Namespace: integrationNamespace, ApplicationsNamespace: integrationNamespace}
	dashboard := newDashboard(v1alpha1.DashboardSpec{
		ManagementSpec: common.ManagementSpec{ManagementState: "Removed"},
		Gateway:        &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Modules:        disableAllModulesExcept("maas", "genAi"),
		MaaSPortal:     &v1alpha1.MaaSPortalSpec{ManagementState: "Managed"},
		Observability: &v1alpha1.ObservabilitySpec{Enabled: true,
			PersesService: &v1alpha1.ServiceTarget{Name: "test-perses", Namespace: integrationNamespace, Port: 8080}},
	})
	require.NoError(t, k8sClient.Create(ctx, dashboard))
	t.Cleanup(func() {
		oldRoute := &gatewayv1.HTTPRoute{}
		if err := k8sClient.Get(ctx, client.ObjectKey{Name: legacyName, Namespace: integrationNamespace}, oldRoute); err == nil {
			oldRoute.Finalizers = nil
			require.NoError(t, k8sClient.Update(ctx, oldRoute))
		}
		deleteDashboard(t)
		cleanupMaaSPortalResources(t, r)
		cleanupModuleResources(t)
		for _, name := range []string{"maas-allow-ports", "gen-ai-allow-ports", "dashboard-perses-access"} {
			require.NoError(t, client.IgnoreNotFound(k8sClient.Delete(ctx, &networkingv1.NetworkPolicy{ObjectMeta: metav1.ObjectMeta{Name: name, Namespace: integrationNamespace}})))
		}
	})
	assertNetworkAccess := func(legacyAllowed bool) {
		t.Helper()
		for _, name := range []string{"maas-allow-ports", "gen-ai-allow-ports", "dashboard-perses-access"} {
			var policy networkingv1.NetworkPolicy
			require.NoError(t, k8sClient.Get(ctx, client.ObjectKey{Name: name, Namespace: integrationNamespace}, &policy))
			var newPeer, legacyPeer bool
			for _, ingress := range policy.Spec.Ingress {
				for _, peer := range ingress.From {
					if peer.PodSelector == nil {
						continue
					}
					for _, key := range []string{"deployment", "app.kubernetes.io/part-of"} {
						newPeer = newPeer || peer.PodSelector.MatchLabels[key] == "maas-portal"
						legacyPeer = legacyPeer || peer.PodSelector.MatchLabels[key] == legacyName
					}
				}
			}
			assert.True(t, newPeer, "%s must allow the replacement portal", name)
			assert.Equal(t, legacyAllowed, legacyPeer, "%s legacy access must follow migration progress", name)
		}
	}

	// Seed a complete previous installation, including unlabeled service-ca
	// output. Render a fixture copy to keep reconciliation's params isolated.
	paramsPath := filepath.Join(base, "distributions", "maas-portal", "params.env")
	params, err := os.ReadFile(paramsPath)
	require.NoError(t, err)
	for key, value := range map[string]string{
		"maas-portal-federation-config": "maas-portal-federation-config",
		"dashboard-namespace":           integrationNamespace,
		"operator-namespace":            integrationNamespace,
		"perses-namespace":              integrationNamespace,
		"gateway-name":                  "data-science-gateway",
	} {
		params = []byte(strings.ReplaceAll(string(params), key+"=\n", key+"="+value+"\n"))
	}
	require.NoError(t, os.WriteFile(paramsPath, params, 0644))
	bundle, err := kustomize.NewEngine().Render(filepath.Join(base, "distributions", "maas-portal"), kustomize.WithNamespace(integrationNamespace))
	require.NoError(t, err)
	legacy := make([]*unstructured.Unstructured, 0, len(bundle))
	for i := range bundle {
		data, err := json.Marshal(bundle[i].Object)
		require.NoError(t, err)
		resource := &unstructured.Unstructured{}
		require.NoError(t, json.Unmarshal([]byte(strings.ReplaceAll(string(data), "maas-portal", legacyName)), &resource.Object))
		if resource.GetKind() == "HTTPRoute" {
			resource.SetFinalizers([]string{"test/hold-legacy-route"})
		}
		require.NoError(t, k8sClient.Create(ctx, resource))
		legacy = append(legacy, resource)
	}
	require.NoError(t, k8sClient.Create(ctx, &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: legacyName + "-federation-config", Namespace: integrationNamespace}}))
	legacySecret := &corev1.Secret{ObjectMeta: metav1.ObjectMeta{Name: legacyName + "-tls", Namespace: integrationNamespace, Finalizers: []string{"test/hold-legacy-secret"}}}
	require.NoError(t, k8sClient.Create(ctx, legacySecret))
	t.Cleanup(func() {
		secret := &corev1.Secret{}
		if err := k8sClient.Get(ctx, client.ObjectKeyFromObject(legacySecret), secret); err == nil {
			secret.Finalizers = nil
			_ = k8sClient.Update(ctx, secret)
		}
	})

	reconcile(t, r)
	reconcile(t, r)
	assert.NotNil(t, getPortalResource(t, "apps/v1", "Deployment", "maas-portal"))
	assert.NotNil(t, getPortalResource(t, "gateway.networking.k8s.io/v1", "HTTPRoute", legacyName))
	assert.Nil(t, getPortalResource(t, "gateway.networking.k8s.io/v1", "HTTPRoute", "maas-portal"), "do not apply competing routes while the new workload starts")
	assertNetworkAccess(true)

	for _, name := range []string{"maas-portal", "maas-ui", "gen-ai-ui"} {
		dep := &appsv1.Deployment{}
		require.NoError(t, k8sClient.Get(ctx, client.ObjectKey{Name: name, Namespace: integrationNamespace}, dep))
		dep.Status.ObservedGeneration = dep.Generation
		dep.Status.Replicas = 1
		dep.Status.ReadyReplicas = 1
		dep.Status.UpdatedReplicas = 1
		dep.Status.AvailableReplicas = 1
		if name == "maas-portal" {
			dep.Status.Replicas = 2 // Old pod available while the updated pod is unready.
		}
		dep.Status.Conditions = []appsv1.DeploymentCondition{{Type: appsv1.DeploymentAvailable, Status: corev1.ConditionTrue}}
		require.NoError(t, k8sClient.Status().Update(ctx, dep))
	}
	// A partially migrated installation may already have an accepted new route.
	// Its readiness must not bypass the rollout gate through legacy cleanup.
	partialRoute := &gatewayv1.HTTPRoute{}
	require.NoError(t, k8sClient.Get(ctx, client.ObjectKey{Name: legacyName, Namespace: integrationNamespace}, partialRoute))
	partialRoute.ObjectMeta = metav1.ObjectMeta{Name: "maas-portal", Namespace: integrationNamespace}
	partialRoute.Spec.Rules[1].BackendRefs[0].Name = "maas-portal"
	partialRoute.Status = gatewayv1.HTTPRouteStatus{}
	require.NoError(t, k8sClient.Create(ctx, partialRoute))
	t.Cleanup(func() {
		require.NoError(t, client.IgnoreNotFound(k8sClient.Delete(ctx, partialRoute)))
	})
	partialRoute.Status.Parents = []gatewayv1.RouteParentStatus{{ParentRef: partialRoute.Spec.ParentRefs[0], Conditions: []metav1.Condition{
		{Type: string(gatewayv1.RouteConditionAccepted), Status: metav1.ConditionTrue, ObservedGeneration: partialRoute.Generation},
		{Type: string(gatewayv1.RouteConditionResolvedRefs), Status: metav1.ConditionTrue, ObservedGeneration: partialRoute.Generation},
	}}}
	require.NoError(t, k8sClient.Status().Update(ctx, partialRoute))
	reconcile(t, r)
	rollingRoute := &gatewayv1.HTTPRoute{}
	require.NoError(t, k8sClient.Get(ctx, client.ObjectKey{Name: legacyName, Namespace: integrationNamespace}, rollingRoute))
	assert.Nil(t, rollingRoute.DeletionTimestamp, "availability from an old pod must not start legacy route deletion")
	assert.NotNil(t, getPortalResource(t, "v1", "Service", legacyName), "an accepted new route must not bypass migration through cleanup")
	require.NoError(t, k8sClient.Delete(ctx, partialRoute))
	assertNetworkAccess(true)
	rolledOut := &appsv1.Deployment{}
	require.NoError(t, k8sClient.Get(ctx, client.ObjectKey{Name: "maas-portal", Namespace: integrationNamespace}, rolledOut))
	rolledOut.Status.Replicas = 1
	require.NoError(t, k8sClient.Status().Update(ctx, rolledOut))
	for range 2 {
		reconcile(t, r)
		assert.Nil(t, getPortalResource(t, "gateway.networking.k8s.io/v1", "HTTPRoute", "maas-portal"), "wait for legacy route deletion to finish")
		assert.Equal(t, "MigrationPending", conditionReason(getDashboard(t), ctrlpkg.ConditionMaaSPortalAvailable), "a finalizer must report migration progress instead of deployment failure")
		assertNetworkAccess(true)
	}
	oldRoute := &gatewayv1.HTTPRoute{}
	require.NoError(t, k8sClient.Get(ctx, client.ObjectKey{Name: legacyName, Namespace: integrationNamespace}, oldRoute))
	require.NotNil(t, oldRoute.DeletionTimestamp)
	oldRoute.Finalizers = nil
	require.NoError(t, k8sClient.Update(ctx, oldRoute))
	// Model a restart in the gap between deleting the old route and applying
	// its replacement: the next reconciliation must resume without a marker.
	require.Eventually(t, func() bool {
		return apierrors.IsNotFound(k8sClient.Get(ctx, client.ObjectKey{Name: legacyName, Namespace: integrationNamespace}, &gatewayv1.HTTPRoute{}))
	}, 5*time.Second, 100*time.Millisecond)
	reconcile(t, r)
	newRoute := &gatewayv1.HTTPRoute{}
	require.NoError(t, k8sClient.Get(ctx, client.ObjectKey{Name: "maas-portal", Namespace: integrationNamespace}, newRoute))
	assert.NotNil(t, getPortalResource(t, "v1", "Service", legacyName), "retain legacy backend until replacement admission")
	assertNetworkAccess(true)
	newRoute.Status.Parents = []gatewayv1.RouteParentStatus{{ParentRef: newRoute.Spec.ParentRefs[0], Conditions: []metav1.Condition{
		{Type: string(gatewayv1.RouteConditionAccepted), Status: metav1.ConditionTrue, ObservedGeneration: newRoute.Generation},
		{Type: string(gatewayv1.RouteConditionResolvedRefs), Status: metav1.ConditionTrue, ObservedGeneration: newRoute.Generation},
	}}}
	require.NoError(t, k8sClient.Status().Update(ctx, newRoute))
	result := reconcile(t, r)
	assert.Equal(t, time.Minute, result.RequeueAfter, "schedule policy cleanup even for an unowned legacy Deployment")
	for range 2 {
		current := getDashboard(t)
		assert.Equal(t, metav1.ConditionTrue, conditionStatus(current, ctrlpkg.ConditionMaaSPortalAvailable), "post-cutover deletion must not hide the serving portal")
		assert.Equal(t, "https://test.example.com/maas-portal/", current.Status.MaaSPortalURL)
		assert.Equal(t, current.Status.MaaSPortalURL, current.Status.MaaSConsumerPortalURL)
		require.NoError(t, k8sClient.Get(ctx, client.ObjectKeyFromObject(legacySecret), legacySecret))
		require.NotNil(t, legacySecret.DeletionTimestamp)
		assert.Equal(t, time.Minute, reconcile(t, r).RequeueAfter, "continue retrying legacy cleanup")
	}
	legacySecret.Finalizers = nil
	require.NoError(t, k8sClient.Update(ctx, legacySecret))
	reconcile(t, r)
	assertNetworkAccess(false)
	for _, resource := range legacy {
		assert.True(t, apierrors.IsNotFound(k8sClient.Get(ctx, client.ObjectKeyFromObject(resource), resource.DeepCopy())), "%s/%s should be absent after migration", resource.GetKind(), resource.GetName())
	}
	for _, resource := range []struct{ kind, name string }{{"Secret", legacyName + "-tls"}, {"ConfigMap", legacyName + "-federation-config"}} {
		assert.Nil(t, getPortalResource(t, "v1", resource.kind, resource.name))
	}
	assert.NotNil(t, getPortalResource(t, "v1", "ServiceAccount", "maas-portal"))
	assert.NotNil(t, getPortalResource(t, "v1", "Service", "maas-ui"))
	assert.NotNil(t, getPortalResource(t, "v1", "Service", "gen-ai-ui"))
	assert.Equal(t, metav1.ConditionTrue, conditionStatus(getDashboard(t), ctrlpkg.ConditionMaaSPortalAvailable))
}
