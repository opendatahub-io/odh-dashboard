//go:build integration

package controller_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/rest"
	"k8s.io/utils/ptr"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"
	controllerconfig "sigs.k8s.io/controller-runtime/pkg/config"
	metricsserver "sigs.k8s.io/controller-runtime/pkg/metrics/server"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
	ctrlpkg "github.com/opendatahub-io/odh-dashboard/dashboard-operator/internal/controller"
)

const brandConfigMapName = "dashboard-brand-default"

var brandConfigMapKey = types.NamespacedName{Name: brandConfigMapName, Namespace: integrationNamespace}

// deleteBrandConfigMap clears any brand ConfigMap still present in the shared
// namespace from a prior case so the next case begins without one.
func deleteBrandConfigMap(t *testing.T) {
	t.Helper()
	ctx := context.Background()
	brand := &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: brandConfigMapKey.Name, Namespace: brandConfigMapKey.Namespace}}
	require.NoError(t, client.IgnoreNotFound(k8sClient.Delete(ctx, brand)))
	require.Eventually(t, func() bool {
		return apierrors.IsNotFound(k8sClient.Get(ctx, brandConfigMapKey, &corev1.ConfigMap{}))
	}, 5*time.Second, 50*time.Millisecond, "brand ConfigMap was not deleted")
}

func getBrandConfigMap(t *testing.T) *corev1.ConfigMap {
	t.Helper()
	brand := &corev1.ConfigMap{}
	err := k8sClient.Get(context.Background(), brandConfigMapKey, brand)
	if apierrors.IsNotFound(err) {
		return nil
	}
	require.NoError(t, err)
	return brand
}

func assertEmptyBrandConfigMap(t *testing.T, brand *corev1.ConfigMap) {
	t.Helper()
	require.NotNil(t, brand, "the brand ConfigMap should exist")
	assert.Empty(t, brand.Data)
	assert.Empty(t, brand.BinaryData)
	assert.Empty(t, brand.Labels)
	assert.Empty(t, brand.Annotations)
	assert.Empty(t, brand.OwnerReferences)
}

func TestIntegration_BrandConfigMapLifecycle(t *testing.T) {
	ctx := context.Background()
	deleteBrandConfigMap(t)
	manifests := createIntegrationManifests(t, nil)
	r := newManifestReconciler(manifests)
	dashboard := newDashboard(v1alpha1.DashboardSpec{
		ManagementSpec: common.ManagementSpec{ManagementState: "Managed"},
		Modules:        disableAllModulesExcept(),
		Observability:  &v1alpha1.ObservabilitySpec{Enabled: false},
	})
	require.NoError(t, k8sClient.Create(ctx, dashboard))
	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupModuleResources(t)
	})

	// Fresh install: the first pass adds the finalizer, the second deploys.
	reconcile(t, r)
	reconcile(t, r)
	created := getBrandConfigMap(t)
	assertEmptyBrandConfigMap(t, created)

	// Store a brand the way an admin or the settings API would.
	created.Data = map[string]string{"productName": "Example AI"}
	created.BinaryData = map[string][]byte{"logo-light.png": {0x89, 'P', 'N', 'G'}}
	created.Labels = map[string]string{"example.com/team": "branding"}
	created.Annotations = map[string]string{"dashboard.opendatahub.io/branding-changed-at": "2026-12-01T00:00:00Z"}
	require.NoError(t, k8sClient.Update(ctx, created))
	stored := getBrandConfigMap(t)

	// A restart or an upgrade is a new reconciler with no memory of earlier
	// passes; a spec change makes it re-apply every manifest.
	restarted := newManifestReconciler(manifests)
	reconcile(t, restarted)
	updated := getDashboard(t)
	updated.Spec.Gateway = &v1alpha1.GatewaySpec{Domain: "upgraded.example.com"}
	require.NoError(t, k8sClient.Update(ctx, updated))
	reconcile(t, restarted)
	reconcile(t, restarted)
	assert.Equal(t, stored, getBrandConfigMap(t), "data, labels, annotations and resourceVersion must be unchanged")

	// A deleted brand comes back empty on the next reconcile.
	deleteBrandConfigMap(t)
	reconcile(t, restarted)
	recreated := getBrandConfigMap(t)
	assertEmptyBrandConfigMap(t, recreated)
	assert.NotEqual(t, stored.UID, recreated.UID)

	// An admin label that core teardown selects must not get the brand deleted.
	recreated.Labels = map[string]string{"platform.opendatahub.io/part-of": "dashboard"}
	require.NoError(t, k8sClient.Update(ctx, recreated))
	recreated = getBrandConfigMap(t)

	// Turning the dashboard off leaves the brand in place.
	updated = getDashboard(t)
	updated.Spec.ManagementState = "Removed"
	require.NoError(t, k8sClient.Update(ctx, updated))
	reconcile(t, restarted)
	reconcile(t, restarted)
	assert.Nil(t, getConfigMap(t, "dashboard-core-config"), "core teardown should have run")
	afterRemoval := getBrandConfigMap(t)
	require.NotNil(t, afterRemoval, "setting the dashboard to Removed must keep the brand")
	assert.Equal(t, recreated, afterRemoval, "the labelled brand must be unchanged")

	// Deleting the Dashboard resource leaves the brand in place.
	current := getDashboard(t)
	require.NotEmpty(t, current.Finalizers)
	require.NoError(t, k8sClient.Delete(ctx, current))
	reconcile(t, restarted)
	require.Eventually(t, func() bool {
		return apierrors.IsNotFound(k8sClient.Get(ctx, client.ObjectKeyFromObject(current), &v1alpha1.Dashboard{}))
	}, 5*time.Second, 50*time.Millisecond, "Dashboard finalizer did not complete")
	afterDeletion := getBrandConfigMap(t)
	require.NotNil(t, afterDeletion, "deleting the Dashboard resource must keep the brand")
	assert.Equal(t, recreated, afterDeletion, "the labelled brand must be unchanged")
}

func TestIntegration_BrandConfigMapManagedStates(t *testing.T) {
	for _, tt := range []struct {
		name        string
		platform    cluster.Platform
		coreState   common.ManagementState
		portalState string
		wantBrand   bool
	}{
		{name: "self-managed RHOAI dashboard only", platform: cluster.SelfManagedRhoai, coreState: "Managed", portalState: "Removed", wantBrand: true},
		{name: "self-managed RHOAI portal only", platform: cluster.SelfManagedRhoai, coreState: "Removed", portalState: "Managed", wantBrand: true},
		{name: "self-managed RHOAI nothing on", platform: cluster.SelfManagedRhoai, coreState: "Removed", portalState: "Removed", wantBrand: false},
		{name: "ODH dashboard only", platform: cluster.OpenDataHub, coreState: "Managed", portalState: "Removed", wantBrand: true},
		{name: "ODH portal requested but unsupported", platform: cluster.OpenDataHub, coreState: "Removed", portalState: "Managed", wantBrand: false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			deleteBrandConfigMap(t)
			base := createIntegrationManifests(t, []string{"maas", "gen-ai"})
			writeMaaSPortalManifest(t, base)
			r := newManifestReconciler(base)
			r.Platform = tt.platform
			dashboard := newDashboard(v1alpha1.DashboardSpec{
				ManagementSpec: common.ManagementSpec{ManagementState: tt.coreState},
				Gateway:        &v1alpha1.GatewaySpec{Domain: "test.example.com"},
				Modules:        disableAllModulesExcept("maas", "genAi"),
				MaaSPortal:     &v1alpha1.MaaSPortalSpec{ManagementState: tt.portalState},
				Observability:  &v1alpha1.ObservabilitySpec{Enabled: false},
			})
			require.NoError(t, k8sClient.Create(context.Background(), dashboard))
			t.Cleanup(func() {
				deleteDashboard(t)
				cleanupMaaSPortalResources(t, r)
				cleanupModuleResources(t)
			})

			reconcile(t, r)
			reconcile(t, r)

			if tt.wantBrand {
				assertEmptyBrandConfigMap(t, getBrandConfigMap(t))
			} else {
				assert.Nil(t, getBrandConfigMap(t), "no UI is on, so the operator must not create the brand")
			}
		})
	}
}

// TestIntegration_BrandConfigMapSurvivesRHOAIRemovalAndDeletion turns off the
// dashboard and the portal on self-managed RHOAI, then deletes the Dashboard
// resource. A stored brand must come through both unchanged.
func TestIntegration_BrandConfigMapSurvivesRHOAIRemovalAndDeletion(t *testing.T) {
	ctx := context.Background()
	deleteBrandConfigMap(t)
	base := createIntegrationManifests(t, []string{"maas", "gen-ai"})
	writeMaaSPortalManifest(t, base)
	r := newManifestReconciler(base)
	r.Platform = cluster.SelfManagedRhoai
	dashboard := newDashboard(v1alpha1.DashboardSpec{
		ManagementSpec: common.ManagementSpec{ManagementState: "Managed"},
		Gateway:        &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Modules:        disableAllModulesExcept("maas", "genAi"),
		MaaSPortal:     &v1alpha1.MaaSPortalSpec{ManagementState: "Managed"},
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
	require.NotNil(t, getConfigMap(t, "dashboard-core-config"))
	require.NotNil(t, getPortalResource(t, "rbac.authorization.k8s.io/v1", "Role", "maas-portal-dashboard-brand"))

	created := getBrandConfigMap(t)
	require.NotNil(t, created)
	created.Data = map[string]string{"productName": "Example AI"}
	created.BinaryData = map[string][]byte{"logo-light.png": {0x89, 'P', 'N', 'G'}}
	// An admin label that portal cleanup selects must not get the brand deleted.
	created.Labels = map[string]string{"platform.opendatahub.io/part-of": "maas-portal"}
	require.NoError(t, k8sClient.Update(ctx, created))
	stored := getBrandConfigMap(t)

	// Removed for both: core teardown and portal cleanup run, the brand stays.
	updated := getDashboard(t)
	updated.Spec.ManagementState = "Removed"
	updated.Spec.MaaSPortal = &v1alpha1.MaaSPortalSpec{ManagementState: "Removed"}
	require.NoError(t, k8sClient.Update(ctx, updated))
	reconcile(t, r)
	reconcile(t, r)
	assert.Nil(t, getConfigMap(t, "dashboard-core-config"), "core teardown should have run")
	assert.Nil(t, getPortalResource(t, "rbac.authorization.k8s.io/v1", "Role", "maas-portal-dashboard-brand"), "portal cleanup should have run")
	assert.Equal(t, stored, getBrandConfigMap(t), "Removed must keep the brand with the same UID, resourceVersion and data")

	// Deleting the Dashboard resource runs the finalizer; the brand stays.
	current := getDashboard(t)
	require.NotEmpty(t, current.Finalizers)
	require.NoError(t, k8sClient.Delete(ctx, current))
	reconcile(t, r)
	require.Eventually(t, func() bool {
		return apierrors.IsNotFound(k8sClient.Get(ctx, client.ObjectKeyFromObject(current), &v1alpha1.Dashboard{}))
	}, 5*time.Second, 50*time.Millisecond, "Dashboard finalizer did not complete")
	assert.Equal(t, stored, getBrandConfigMap(t), "deleting the Dashboard resource must keep the brand unchanged")
}

func TestIntegration_BrandConfigMapCreateFailureRetries(t *testing.T) {
	ctx := context.Background()
	manifests := createIntegrationManifests(t, nil)
	r := newManifestReconciler(manifests)
	dashboard := newDashboard(v1alpha1.DashboardSpec{
		ManagementSpec: common.ManagementSpec{ManagementState: "Managed"},
		Modules:        disableAllModulesExcept(),
		Observability:  &v1alpha1.ObservabilitySpec{Enabled: false},
	})
	require.NoError(t, k8sClient.Create(ctx, dashboard))
	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupModuleResources(t)
	})
	reconcile(t, r)
	reconcile(t, r)
	establishDashboardAvailability(t, r, odhDashboardName)
	require.Zero(t, reconcile(t, r).RequeueAfter, "a settled dashboard has no other retry that could hide the brand retry")

	deleteBrandConfigMap(t)
	watchClient, err := client.NewWithWatch(restCfg, client.Options{Scheme: k8sClient.Scheme()})
	require.NoError(t, err)
	failing := *r
	failing.Client = interceptor.NewClient(watchClient, interceptor.Funcs{
		Create: func(ctx context.Context, delegate client.WithWatch, obj client.Object, opts ...client.CreateOption) error {
			if _, isConfigMap := obj.(*corev1.ConfigMap); isConfigMap && obj.GetName() == brandConfigMapName {
				return errors.New("simulated brand ConfigMap create failure")
			}
			return delegate.Create(ctx, obj, opts...)
		},
	})

	result := reconcile(t, &failing)
	assert.Equal(t, ctrlpkg.BrandConfigMapRetryInterval, result.RequeueAfter)
	assert.Nil(t, getBrandConfigMap(t))
	updated := getDashboard(t)
	assert.Equal(t, metav1.ConditionTrue, conditionStatus(updated, string(common.ConditionTypeProvisioningSucceeded)),
		"a brand failure must not fail provisioning")
	assert.Equal(t, metav1.ConditionTrue, conditionStatus(updated, string(common.ConditionTypeReady)))
	assert.Equal(t, updated.Generation, updated.Status.ObservedGeneration)
	assert.NotNil(t, getConfigMap(t, "dashboard-core-config"), "the rest of the reconcile still applies the core manifests")

	// The retry creates it once the failure clears.
	assert.Zero(t, reconcile(t, r).RequeueAfter)
	assertEmptyBrandConfigMap(t, getBrandConfigMap(t))
}

func TestIntegration_MaaSPortalBrandAccess(t *testing.T) {
	ctx := context.Background()
	deleteBrandConfigMap(t)
	base := createIntegrationManifests(t, []string{"maas", "gen-ai"})
	writeMaaSPortalManifest(t, base)
	r := newManifestReconciler(base)
	r.Platform = cluster.SelfManagedRhoai
	dashboard := newDashboard(v1alpha1.DashboardSpec{
		ManagementSpec: common.ManagementSpec{ManagementState: "Removed"},
		Gateway:        &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Modules:        disableAllModulesExcept("maas", "genAi"),
		MaaSPortal:     &v1alpha1.MaaSPortalSpec{ManagementState: "Managed"},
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
	brand := getBrandConfigMap(t)
	require.NotNil(t, brand)
	other := &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: "brand-access-other", Namespace: integrationNamespace}}
	require.NoError(t, k8sClient.Create(ctx, other))
	t.Cleanup(func() { deleteIgnoreNotFound(t, other) })

	cfg := rest.CopyConfig(restCfg)
	cfg.Impersonate = rest.ImpersonationConfig{
		UserName: "system:serviceaccount:" + integrationNamespace + ":maas-portal",
		Groups:   []string{"system:serviceaccounts", "system:serviceaccounts:" + integrationNamespace, "system:authenticated"},
	}
	portal, err := client.NewWithWatch(cfg, client.Options{Scheme: k8sClient.Scheme()})
	require.NoError(t, err)
	require.Eventually(t, func() bool {
		return portal.Get(ctx, brandConfigMapKey, &corev1.ConfigMap{}) == nil
	}, 10*time.Second, 100*time.Millisecond, "the portal service account must be able to get the brand ConfigMap")

	byName := client.MatchingFields{"metadata.name": brandConfigMapName}
	forbidden := map[string]error{
		"get another ConfigMap": portal.Get(ctx, client.ObjectKeyFromObject(other), &corev1.ConfigMap{}),
		"list ConfigMaps":       portal.List(ctx, &corev1.ConfigMapList{}, client.InNamespace(integrationNamespace)),
		"list the brand":        portal.List(ctx, &corev1.ConfigMapList{}, client.InNamespace(integrationNamespace), byName),
		"update the brand":      portal.Update(ctx, brand.DeepCopy(), client.DryRunAll),
		"patch the brand":       portal.Patch(ctx, brand.DeepCopy(), client.RawPatch(types.MergePatchType, []byte(`{"data":{"productName":"x"}}`)), client.DryRunAll),
		"delete the brand":      portal.Delete(ctx, brand.DeepCopy(), client.DryRunAll),
		"create a ConfigMap": portal.Create(ctx, &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{
			Name: "brand-access-created", Namespace: integrationNamespace,
		}}, client.DryRunAll),
	}
	watcher, watchErr := portal.Watch(ctx, &corev1.ConfigMapList{}, client.InNamespace(integrationNamespace), byName)
	if watchErr == nil {
		watcher.Stop()
	}
	forbidden["watch the brand"] = watchErr
	for action, err := range forbidden {
		assert.Truef(t, apierrors.IsForbidden(err), "%s: expected Forbidden, got %v", action, err)
	}

	// Removing the portal removes its brand grant; the brand stays.
	updated := getDashboard(t)
	updated.Spec.MaaSPortal = &v1alpha1.MaaSPortalSpec{ManagementState: "Removed"}
	require.NoError(t, k8sClient.Update(ctx, updated))
	reconcile(t, r)
	assert.Nil(t, getPortalResource(t, "rbac.authorization.k8s.io/v1", "Role", "maas-portal-dashboard-brand"))
	assert.Nil(t, getPortalResource(t, "rbac.authorization.k8s.io/v1", "RoleBinding", "maas-portal-dashboard-brand"))
	kept := getBrandConfigMap(t)
	require.NotNil(t, kept, "removing the portal must keep the brand")
	assert.Equal(t, brand.UID, kept.UID)
}

// TestIntegration_BrandConfigMapDeleteEnqueues proves through SetupWithManager
// that deleting the brand enqueues the Dashboard at once, while creating or
// editing it does not.
func TestIntegration_BrandConfigMapDeleteEnqueues(t *testing.T) {
	deleteBrandConfigMap(t)
	ctx := context.Background()
	requests := startBrandWatchManager(t, cluster.OpenDataHub)

	brand := &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: brandConfigMapName, Namespace: integrationNamespace}}
	require.NoError(t, k8sClient.Create(ctx, brand))
	t.Cleanup(func() { deleteIgnoreNotFound(t, brand) })
	assertNoDashboardRequest(t, requests)

	brand.Data = map[string]string{"productName": "Example AI"}
	require.NoError(t, k8sClient.Update(ctx, brand))
	assertNoDashboardRequest(t, requests)

	require.NoError(t, k8sClient.Delete(ctx, brand))
	waitForDashboardRequest(t, requests)
	settleDashboardRequests(requests)

	unrelated := &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: "brand-watch-unrelated", Namespace: integrationNamespace}}
	require.NoError(t, k8sClient.Create(ctx, unrelated))
	require.NoError(t, k8sClient.Delete(ctx, unrelated))
	assertNoDashboardRequest(t, requests)
}

// TestIntegration_BrandConfigMapNotWatchedOnXKS proves through SetupWithManager
// that XKS registers no brand watch: deleting the brand enqueues nothing.
func TestIntegration_BrandConfigMapNotWatchedOnXKS(t *testing.T) {
	deleteBrandConfigMap(t)
	ctx := context.Background()
	requests := startBrandWatchManager(t, cluster.XKS)

	brand := &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: brandConfigMapName, Namespace: integrationNamespace}}
	require.NoError(t, k8sClient.Create(ctx, brand))
	t.Cleanup(func() { deleteIgnoreNotFound(t, brand) })
	assertNoDashboardRequest(t, requests)

	require.NoError(t, k8sClient.Delete(ctx, brand))
	assertNoDashboardRequest(t, requests)
}

// startBrandWatchManager starts the production watches for the platform with
// an observer in place of the reconciler, creates a Removed Dashboard and
// returns the request channel once the first requests have settled.
func startBrandWatchManager(t *testing.T, platform cluster.Platform) <-chan ctrl.Request {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	requests := make(chan ctrl.Request, 32)
	mgr, err := ctrl.NewManager(restCfg, ctrl.Options{
		Scheme:                 k8sClient.Scheme(),
		NewCache:               ctrlpkg.NewManagerCache(integrationNamespace),
		Controller:             controllerconfig.Controller{SkipNameValidation: ptr.To(true)},
		Metrics:                metricsserver.Options{BindAddress: "0"},
		HealthProbeBindAddress: "0",
	})
	require.NoError(t, err)
	options := ctrlpkg.Options{
		Platform:              platform,
		Namespace:             integrationNamespace,
		ApplicationsNamespace: integrationNamespace,
	}
	ctrlpkg.SetReconcileObserver(&options, func(req ctrl.Request) {
		select {
		case requests <- req:
		default:
		}
	}, true)
	require.NoError(t, ctrlpkg.SetupWithManager(mgr, options))
	managerErr := make(chan error, 1)
	go func() { managerErr <- mgr.Start(ctx) }()
	t.Cleanup(func() {
		cancel()
		require.NoError(t, <-managerErr)
	})

	dashboard := newDashboard(v1alpha1.DashboardSpec{ManagementSpec: common.ManagementSpec{ManagementState: "Removed"}})
	require.NoError(t, k8sClient.Create(ctx, dashboard))
	t.Cleanup(func() { deleteIgnoreNotFound(t, dashboard) })
	waitForDashboardRequest(t, requests)
	settleDashboardRequests(requests)
	return requests
}
