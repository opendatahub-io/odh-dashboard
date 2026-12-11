//go:build integration

package controller_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	networkingv1 "k8s.io/api/networking/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/rest"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/controller/conditions"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/metadata/labels"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

func TestIntegration_FinalizerRetriesPartialCleanup(t *testing.T) {
	ctx := context.Background()
	admin := newIsolatedClient(t)
	const identity = "dashboard-finalizer-test"
	managed := map[string]string{labels.PlatformPartOf: "dashboard", "app.kubernetes.io/component": "observability"}
	stuck := &corev1.Service{
		ObjectMeta: metav1.ObjectMeta{Name: "a-stuck", Namespace: integrationNamespace, Labels: managed},
		Spec:       corev1.ServiceSpec{Ports: []corev1.ServicePort{{Port: 8080}}},
	}
	healthy := &corev1.Service{
		ObjectMeta: metav1.ObjectMeta{Name: "b-healthy", Namespace: integrationNamespace, Labels: managed},
		Spec:       corev1.ServiceSpec{Ports: []corev1.ServicePort{{Port: 8080}}},
	}
	config := &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{Name: "finalizer-test-config", Namespace: integrationNamespace, Labels: managed},
	}
	policy := &networkingv1.NetworkPolicy{
		ObjectMeta: metav1.ObjectMeta{Name: "dashboard-perses-access", Namespace: integrationNamespace, Labels: managed},
	}
	for _, object := range []client.Object{stuck, healthy, config, policy} {
		require.NoError(t, admin.Create(ctx, object))
		t.Cleanup(func() { deleteIgnoreNotFound(t, object) })
	}
	role := &rbacv1.ClusterRole{
		ObjectMeta: metav1.ObjectMeta{Name: identity},
		Rules: []rbacv1.PolicyRule{
			{APIGroups: []string{v1alpha1.GroupVersion.Group}, Resources: []string{"dashboards"}, Verbs: []string{"get", "patch", "update"}},
			{APIGroups: []string{v1alpha1.GroupVersion.Group}, Resources: []string{"dashboards/status"}, Verbs: []string{"update"}},
			{APIGroups: []string{""}, Resources: []string{"configmaps"}, Verbs: []string{"get", "list", "create", "update", "delete"}},
			{APIGroups: []string{""}, Resources: []string{"services"}, Verbs: []string{"get", "list"}},
			{APIGroups: []string{""}, Resources: []string{"services"}, Verbs: []string{"delete"}, ResourceNames: []string{healthy.Name}},
			{APIGroups: []string{rbacv1.GroupName}, Resources: []string{"roles", "rolebindings"}, Verbs: []string{"get", "list", "update", "delete"}},
			{APIGroups: []string{"networking.k8s.io"}, Resources: []string{"networkpolicies"}, Verbs: []string{"list", "delete"}},
			{APIGroups: []string{"perses.dev"}, Resources: []string{"persesdashboards"}, Verbs: []string{"list", "delete"}},
		},
	}
	binding := &rbacv1.ClusterRoleBinding{
		ObjectMeta: metav1.ObjectMeta{Name: identity},
		RoleRef:    rbacv1.RoleRef{APIGroup: rbacv1.GroupName, Kind: "ClusterRole", Name: identity},
		Subjects:   []rbacv1.Subject{{Kind: "User", APIGroup: rbacv1.GroupName, Name: identity}},
	}
	for _, object := range []client.Object{role, binding} {
		require.NoError(t, admin.Create(ctx, object))
		t.Cleanup(func() { deleteIgnoreNotFound(t, object) })
	}
	cfg := rest.CopyConfig(restCfg)
	cfg.Impersonate = rest.ImpersonationConfig{UserName: identity, Groups: []string{"system:authenticated"}}
	restricted, err := client.New(cfg, client.Options{Scheme: k8sClient.Scheme()})
	require.NoError(t, err)
	require.Eventually(t, func() bool {
		return restricted.Delete(ctx, healthy, client.DryRunAll) == nil &&
			apierrors.IsForbidden(restricted.Delete(ctx, stuck, client.DryRunAll))
	}, 10*time.Second, 100*time.Millisecond)

	r := newReconcilerWithClient(restricted, "")
	dashboard := newDashboard(v1alpha1.DashboardSpec{
		ManagementSpec: common.ManagementSpec{ManagementState: "Managed"},
	})
	require.NoError(t, admin.Create(ctx, dashboard))
	t.Cleanup(func() { deleteDashboard(t) })
	reconcile(t, r) // Install the finalizer through the controller.
	finalizers := getDashboard(t).Finalizers
	require.NotEmpty(t, finalizers)
	require.NoError(t, admin.Delete(ctx, dashboard))

	key := client.ObjectKeyFromObject(dashboard)
	_, err = r.Reconcile(ctx, ctrl.Request{NamespacedName: key})
	require.ErrorContains(t, err, "deleting observability Service "+client.ObjectKeyFromObject(stuck).String())
	assert.True(t, apierrors.IsForbidden(err), "expected the authorization failure, got %v", err)
	terminating := getDashboard(t)
	require.NotNil(t, terminating.DeletionTimestamp)
	assert.Equal(t, finalizers, terminating.Finalizers)
	provisioning := conditions.FindStatusCondition(terminating, string(common.ConditionTypeProvisioningSucceeded))
	require.NotNil(t, provisioning)
	assert.Equal(t, metav1.ConditionFalse, provisioning.Status)
	assert.Equal(t, "FinalizationFailed", provisioning.Reason)
	assert.Contains(t, provisioning.Message, "deleting observability Service "+client.ObjectKeyFromObject(stuck).String())
	assert.True(t, conditions.IsStatusConditionFalse(terminating, string(common.ConditionTypeReady)))
	require.NoError(t, admin.Get(ctx, client.ObjectKeyFromObject(stuck), &corev1.Service{}))
	require.NoError(t, admin.Get(ctx, client.ObjectKeyFromObject(policy), &networkingv1.NetworkPolicy{}),
		"Perses ingress protection must remain while Service deletion is blocked")
	for _, object := range []client.Object{healthy, config} {
		err := admin.Get(ctx, client.ObjectKeyFromObject(object), object)
		assert.True(t, apierrors.IsNotFound(err), "%s should be deleted in the failed pass, lookup error: %v", object.GetName(), err)
	}

	role.Rules = append(role.Rules, rbacv1.PolicyRule{
		APIGroups: []string{""}, Resources: []string{"services"}, Verbs: []string{"delete"}, ResourceNames: []string{stuck.Name},
	})
	require.NoError(t, admin.Update(ctx, role))
	require.Eventually(t, func() bool {
		return restricted.Delete(ctx, stuck, client.DryRunAll) == nil
	}, 10*time.Second, 100*time.Millisecond)
	reconcile(t, r)
	assert.True(t, apierrors.IsNotFound(admin.Get(ctx, client.ObjectKeyFromObject(stuck), &corev1.Service{})))
	assert.True(t, apierrors.IsNotFound(admin.Get(ctx, client.ObjectKeyFromObject(policy), &networkingv1.NetworkPolicy{})))
	assert.True(t, apierrors.IsNotFound(admin.Get(ctx, key, &v1alpha1.Dashboard{})))
}
