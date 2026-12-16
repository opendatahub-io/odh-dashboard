package controller

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"
	gatewayv1 "sigs.k8s.io/gateway-api/apis/v1"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/controller/conditions"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/metadata/labels"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

func TestCleanupManagedObservabilityContinuesAfterPartialFailure(t *testing.T) {
	listErr := errors.New("service list denied")
	deleteErr := errors.New("service delete denied")
	configErr := errors.New("configmap delete denied")

	for _, tc := range []struct {
		name      string
		listErr   error
		deleteErr error
		configErr error
	}{
		{name: "list failure", listErr: listErr},
		{name: "delete failure", deleteErr: deleteErr},
		{name: "multiple delete failures", deleteErr: deleteErr, configErr: configErr},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			const namespace = "monitoring"
			managed := map[string]string{
				labels.PlatformPartOf: "dashboard", moduleComponentLabel: observabilityComponent,
			}
			stuck := &corev1.Service{ObjectMeta: metav1.ObjectMeta{Name: "a-stuck", Namespace: namespace, Labels: managed}}
			sibling := &corev1.Service{ObjectMeta: metav1.ObjectMeta{Name: "b-healthy", Namespace: namespace, Labels: managed}}
			config := &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: "config", Namespace: namespace, Labels: managed}}
			binding := &rbacv1.RoleBinding{ObjectMeta: metav1.ObjectMeta{Name: "binding", Namespace: namespace, Labels: managed}}
			legacy := &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{
				Name: "perses-dashboard-config", Namespace: namespace, Labels: map[string]string{labels.PlatformPartOf: "dashboard"},
			}}
			cli := fake.NewClientBuilder().WithScheme(maasPortalScheme(t)).WithObjects(stuck, sibling, config, binding, legacy).
				WithInterceptorFuncs(interceptor.Funcs{
					List: func(ctx context.Context, delegate client.WithWatch, list client.ObjectList, opts ...client.ListOption) error {
						if _, ok := list.(*corev1.ServiceList); ok && tc.listErr != nil {
							return tc.listErr
						}
						return delegate.List(ctx, list, opts...)
					},
					Delete: func(ctx context.Context, delegate client.WithWatch, obj client.Object, opts ...client.DeleteOption) error {
						switch client.ObjectKeyFromObject(obj) {
						case client.ObjectKeyFromObject(stuck):
							if tc.deleteErr != nil {
								return tc.deleteErr
							}
						case client.ObjectKeyFromObject(config):
							if tc.configErr != nil {
								return tc.configErr
							}
						}
						return delegate.Delete(ctx, obj, opts...)
					},
				}).Build()
			r := &DashboardReconciler{Client: cli, Namespace: maasPortalTestNamespace, ApplicationsNamespace: maasPortalTestNamespace}
			dashboard := &v1alpha1.Dashboard{Spec: v1alpha1.DashboardSpec{Observability: &v1alpha1.ObservabilitySpec{
				PersesService: &v1alpha1.ServiceTarget{Namespace: namespace},
			}}}

			err := r.cleanupManagedObservability(ctx, dashboard)
			require.Error(t, err)
			for _, expected := range []error{tc.listErr, tc.deleteErr, tc.configErr} {
				if expected != nil {
					assert.ErrorIs(t, err, expected)
				}
			}
			require.NoError(t, cli.Get(ctx, client.ObjectKeyFromObject(stuck), &corev1.Service{}))
			for _, check := range []struct {
				object client.Object
				gone   bool
			}{
				{object: sibling, gone: tc.listErr == nil},
				{object: config, gone: tc.configErr == nil},
				{object: binding, gone: true},
				{object: legacy, gone: true},
			} {
				getErr := cli.Get(ctx, client.ObjectKeyFromObject(check.object), check.object.DeepCopyObject().(client.Object))
				if check.gone {
					assert.True(t, apierrors.IsNotFound(getErr), "%s should be deleted, lookup error: %v", check.object.GetName(), getErr)
				} else {
					assert.NoError(t, getErr)
				}
			}
		})
	}
}

func TestReconcileFinalizerJoinsErrorsAcrossCleanupSteps(t *testing.T) {
	ctx := context.Background()
	inventoryErr := errors.New("grant discovery denied")
	redirectErr := errors.New("redirect delete denied")
	rayErr := errors.New("Ray Role delete denied")
	dashboard := &v1alpha1.Dashboard{
		ObjectMeta: metav1.ObjectMeta{
			Name: v1alpha1.DashboardInstanceName, Finalizers: []string{dashboardFinalizer},
		},
		Spec: v1alpha1.DashboardSpec{LegacyRedirects: &v1alpha1.LegacyRedirectsSpec{}},
	}
	redirect := &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{
		Name: dashboardRedirectConfigMapName, Namespace: maasPortalTestNamespace,
		Labels: map[string]string{labels.PlatformPartOf: "dashboard"},
	}}
	rayKey := client.ObjectKey{Namespace: dataScienceGatewayNamespace, Name: rayDataScienceGatewayRBACName}
	rayBinding := &rbacv1.RoleBinding{ObjectMeta: metav1.ObjectMeta{Name: rayKey.Name, Namespace: rayKey.Namespace}}
	dchBinding := &rbacv1.RoleBinding{ObjectMeta: metav1.ObjectMeta{Name: dchOdhGatewayRBACName, Namespace: odhGatewayNamespace}}
	grantLabels := client.MatchingLabels{namespacedRBACManagedLabel: "true", labels.PlatformPartOf: "dashboard"}
	grantSelector := (&client.ListOptions{}).ApplyOptions([]client.ListOption{grantLabels}).LabelSelector
	cli := fake.NewClientBuilder().WithScheme(maasPortalScheme(t)).WithObjects(dashboard, redirect, rayBinding, dchBinding).
		WithStatusSubresource(dashboard).
		WithInterceptorFuncs(interceptor.Funcs{
			List: func(ctx context.Context, delegate client.WithWatch, list client.ObjectList, opts ...client.ListOption) error {
				options := (&client.ListOptions{}).ApplyOptions(opts)
				if _, ok := list.(*rbacv1.RoleList); ok && options.LabelSelector != nil &&
					options.LabelSelector.String() == grantSelector.String() {
					return inventoryErr
				}
				return delegate.List(ctx, list, opts...)
			},
			Delete: func(ctx context.Context, delegate client.WithWatch, obj client.Object, opts ...client.DeleteOption) error {
				if _, ok := obj.(*rbacv1.Role); ok && client.ObjectKeyFromObject(obj) == rayKey {
					return rayErr
				}
				if client.ObjectKeyFromObject(obj) == client.ObjectKeyFromObject(redirect) {
					return redirectErr
				}
				return delegate.Delete(ctx, obj, opts...)
			},
		}).Build()
	r := &DashboardReconciler{Client: cli, Platform: cluster.OpenDataHub, Namespace: maasPortalTestNamespace, ApplicationsNamespace: maasPortalTestNamespace}
	require.NoError(t, cli.Delete(ctx, dashboard))

	key := client.ObjectKeyFromObject(dashboard)
	_, err := r.Reconcile(ctx, ctrl.Request{NamespacedName: key})
	require.ErrorIs(t, err, inventoryErr)
	assert.ErrorIs(t, err, redirectErr)
	assert.ErrorIs(t, err, rayErr)
	for _, binding := range []*rbacv1.RoleBinding{rayBinding, dchBinding} {
		assert.True(t, apierrors.IsNotFound(cli.Get(ctx, client.ObjectKeyFromObject(binding), &rbacv1.RoleBinding{})), "%s should be deleted", binding.Name)
	}
	require.NoError(t, cli.Get(ctx, key, dashboard))
	assert.Contains(t, dashboard.Finalizers, dashboardFinalizer)
	provisioning := conditions.FindStatusCondition(dashboard, string(common.ConditionTypeProvisioningSucceeded))
	require.NotNil(t, provisioning)
	assert.Equal(t, metav1.ConditionFalse, provisioning.Status)
	assert.Equal(t, "NamespacedRBACFailed", provisioning.Reason)
	assert.Contains(t, provisioning.Message, inventoryErr.Error())
	assert.Contains(t, provisioning.Message, redirectErr.Error())
	assert.Contains(t, provisioning.Message, rayErr.Error())
	assert.True(t, conditions.IsStatusConditionFalse(dashboard, string(common.ConditionTypeReady)))
	assert.Equal(t, common.PhaseNotReady, dashboard.Status.Phase)
}

func TestFinalizerRetriesAfterConsentPersistenceFailure(t *testing.T) {
	ctx := context.Background()
	persistErr := errors.New("consent persistence denied")
	fail := true
	dashboard := &v1alpha1.Dashboard{ObjectMeta: metav1.ObjectMeta{
		Name: v1alpha1.DashboardInstanceName, Finalizers: []string{dashboardFinalizer},
	}}
	binding := &rbacv1.RoleBinding{ObjectMeta: metav1.ObjectMeta{
		Name: rayDataScienceGatewayRBACName, Namespace: dataScienceGatewayNamespace,
	}}
	cli := fake.NewClientBuilder().WithScheme(maasPortalScheme(t)).WithObjects(dashboard, binding).
		WithStatusSubresource(dashboard).
		WithInterceptorFuncs(interceptor.Funcs{
			Create: func(ctx context.Context, delegate client.WithWatch, obj client.Object, opts ...client.CreateOption) error {
				if fail && obj.GetName() == v1alpha1.NamespacedRBACStateConfigMapName {
					return persistErr
				}
				return delegate.Create(ctx, obj, opts...)
			},
		}).Build()
	r := &DashboardReconciler{
		Client: cli, Namespace: maasPortalTestNamespace, ApplicationsNamespace: maasPortalTestNamespace,
		Platform: cluster.OpenDataHub, NamespacedRBACAdmissionEnabled: true,
	}
	require.NoError(t, cli.Delete(ctx, dashboard))
	key := client.ObjectKeyFromObject(dashboard)
	req := ctrl.Request{NamespacedName: key}
	_, err := r.Reconcile(ctx, req)
	require.ErrorIs(t, err, persistErr)
	assert.ErrorContains(t, err, "consent state")
	require.NoError(t, cli.Get(ctx, key, dashboard))
	assert.Contains(t, dashboard.Finalizers, dashboardFinalizer)
	assert.True(t, apierrors.IsNotFound(cli.Get(ctx, client.ObjectKeyFromObject(binding), binding)))
	ready := conditions.FindStatusCondition(dashboard, string(common.ConditionTypeReady))
	require.NotNil(t, ready)
	assert.Equal(t, metav1.ConditionFalse, ready.Status)
	assert.Equal(t, "NamespacedRBACConsentFailed", ready.Reason)

	fail = false
	_, err = r.Reconcile(ctx, req)
	require.NoError(t, err)
	assert.True(t, apierrors.IsNotFound(cli.Get(ctx, key, dashboard)))
}

func TestFinalizerWaitsForCurrentMaaSPortalRoute(t *testing.T) {
	portalErr := errors.New("portal route deletion denied")
	for _, tc := range []struct {
		name      string
		deleteErr error
		retry     time.Duration
	}{
		{name: "pending deletion", retry: maasPortalRetryInterval},
		{name: "API failure", deleteErr: portalErr},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			fail := tc.deleteErr != nil
			dashboard := &v1alpha1.Dashboard{ObjectMeta: metav1.ObjectMeta{
				Name: v1alpha1.DashboardInstanceName, Finalizers: []string{dashboardFinalizer},
			}}
			route := &gatewayv1.HTTPRoute{ObjectMeta: metav1.ObjectMeta{
				Name: maasPortalDeploymentName, Namespace: maasPortalTestNamespace,
				Labels: map[string]string{labels.PlatformPartOf: maasPortalPartOf},
			}}
			if tc.deleteErr == nil {
				route.Finalizers = []string{"test/hold-route"}
			}
			binding := &rbacv1.RoleBinding{ObjectMeta: metav1.ObjectMeta{
				Name: rayDataScienceGatewayRBACName, Namespace: dataScienceGatewayNamespace,
			}}
			observability := &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{
				Name: "shared-observability", Namespace: maasPortalTestNamespace,
				Labels: map[string]string{labels.PlatformPartOf: "dashboard", moduleComponentLabel: observabilityComponent},
			}}
			cli := fake.NewClientBuilder().WithScheme(maasPortalScheme(t)).WithObjects(dashboard, route, binding, observability).
				WithStatusSubresource(dashboard).
				WithInterceptorFuncs(interceptor.Funcs{
					Delete: func(ctx context.Context, delegate client.WithWatch, obj client.Object, opts ...client.DeleteOption) error {
						if fail && client.ObjectKeyFromObject(obj) == client.ObjectKeyFromObject(route) {
							return tc.deleteErr
						}
						return delegate.Delete(ctx, obj, opts...)
					},
				}).Build()
			r := &DashboardReconciler{Client: cli, Platform: cluster.SelfManagedRhoai, ApplicationsNamespace: maasPortalTestNamespace}
			require.NoError(t, cli.Delete(ctx, dashboard))
			req := ctrl.Request{NamespacedName: client.ObjectKeyFromObject(dashboard)}
			result, err := r.Reconcile(ctx, req)
			assert.ErrorIs(t, err, tc.deleteErr)
			assert.Equal(t, tc.retry, result.RequeueAfter)
			require.NoError(t, cli.Get(ctx, req.NamespacedName, dashboard))
			assert.Contains(t, dashboard.Finalizers, dashboardFinalizer)
			require.NoError(t, cli.Get(ctx, client.ObjectKeyFromObject(observability), observability))
			assert.True(t, apierrors.IsNotFound(cli.Get(ctx, client.ObjectKeyFromObject(binding), binding)))

			require.NoError(t, cli.Get(ctx, client.ObjectKeyFromObject(route), route))
			if tc.deleteErr == nil {
				require.NotNil(t, route.DeletionTimestamp)
				route.Finalizers = nil
				require.NoError(t, cli.Update(ctx, route))
			}
			fail = false
			_, err = r.Reconcile(ctx, req)
			require.NoError(t, err)
			assert.True(t, apierrors.IsNotFound(cli.Get(ctx, client.ObjectKeyFromObject(route), route)))
			assert.True(t, apierrors.IsNotFound(cli.Get(ctx, client.ObjectKeyFromObject(observability), observability)))
			assert.True(t, apierrors.IsNotFound(cli.Get(ctx, req.NamespacedName, dashboard)))
		})
	}
}
