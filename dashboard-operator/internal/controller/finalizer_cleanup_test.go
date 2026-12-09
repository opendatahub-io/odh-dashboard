package controller

import (
	"context"
	"errors"
	"testing"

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

	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"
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
}
