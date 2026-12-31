//go:build integration

package controller_test

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/resource"
	"k8s.io/apimachinery/pkg/types"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"

	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/metadata/labels"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
	ctrlpkg "github.com/opendatahub-io/odh-dashboard/dashboard-operator/internal/controller"
)

type deploymentReadCountingClient struct {
	client.Client
	key   client.ObjectKey
	reads int
}

func (c *deploymentReadCountingClient) Get(ctx context.Context, key client.ObjectKey, obj client.Object, opts ...client.GetOption) error {
	if key == c.key {
		gvk, err := c.GroupVersionKindFor(obj)
		if err == nil && gvk == appsv1.SchemeGroupVersion.WithKind("Deployment") {
			c.reads++
		}
	}
	return c.Client.Get(ctx, key, obj, opts...)
}

func TestIntegration_MigratesModuleEphemeralStorageLimit(t *testing.T) {
	const migrationAnnotation = "dashboard.opendatahub.io/ephemeral-storage-limit-migrated"
	manifests := createIntegrationManifests(t, []string{"maas", "gen-ai"})
	legacyLimits := map[string]string{"maas": "10Mi", "gen-ai": "30Mi"}
	for slug, limit := range legacyLimits {
		path := filepath.Join(manifests, "modules", slug, "deployment.yaml")
		fixture, err := os.ReadFile(path)
		require.NoError(t, err)
		legacy := strings.Replace(string(fixture), "        ports:", `        resources:
          requests:
            ephemeral-storage: 10Mi
          limits:
            memory: 192Mi
            ephemeral-storage: `+limit+`
        ports:`, 1)
		require.NoError(t, os.WriteFile(path, []byte(legacy), 0644))
	}

	r := newManifestReconciler(manifests)
	ctx := context.Background()
	dashboard := newDashboard(v1alpha1.DashboardSpec{
		Gateway: &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Modules: disableAllModulesExcept("maas", "genAi"),
	})
	require.NoError(t, k8sClient.Create(ctx, dashboard))
	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupModuleResources(t)
	})

	reconcile(t, r)
	reconcile(t, r)
	for slug, limit := range legacyLimits {
		path := filepath.Join(manifests, "modules", slug, "deployment.yaml")
		fixture, err := os.ReadFile(path)
		require.NoError(t, err)
		fixed := strings.Replace(string(fixture), "            memory: 192Mi\n            ephemeral-storage: "+limit+"\n", "            memory: 192Mi\n", 1)
		require.NoError(t, os.WriteFile(path, []byte(fixed), 0644))
	}

	deployments := listDeployments(t, "maas")
	require.Len(t, deployments, 1)
	maas := &deployments[0]
	require.NotContains(t, maas.Annotations, migrationAnnotation)
	originalUID := maas.UID
	replicas := int32(2)
	maas.Spec.Replicas = &replicas
	maas.Spec.Template.Spec.Containers[0].Resources.Limits[corev1.ResourceMemory] = resource.MustParse("256Mi")
	require.NoError(t, k8sClient.Update(ctx, maas))

	countingClient := &deploymentReadCountingClient{Client: k8sClient, key: client.ObjectKeyFromObject(maas)}
	r.Client = countingClient
	r.APIReader = countingClient
	reconcile(t, r)
	require.Equal(t, 1, countingClient.reads, "the deployer should reuse the migration read")
	countingClient.reads = 0
	reconcile(t, r)
	require.Equal(t, 1, countingClient.reads, "a completed migration should need only the deployer's usual read")
	require.NoError(t, k8sClient.Get(ctx, types.NamespacedName{Namespace: maas.Namespace, Name: maas.Name}, maas))
	require.Equal(t, originalUID, maas.UID)
	require.Equal(t, replicas, *maas.Spec.Replicas)
	require.Equal(t, "true", maas.Annotations[migrationAnnotation])
	resources := maas.Spec.Template.Spec.Containers[0].Resources
	require.NotContains(t, resources.Limits, corev1.ResourceEphemeralStorage)
	require.Equal(t, "10Mi", resources.Requests.Name(corev1.ResourceEphemeralStorage, resource.BinarySI).String())
	require.Equal(t, "256Mi", resources.Limits.Memory().String())

	customDeployments := listDeployments(t, "gen-ai")
	require.Len(t, customDeployments, 1)
	customLimits := customDeployments[0].Spec.Template.Spec.Containers[0].Resources.Limits
	require.Equal(t, "30Mi", customLimits.Name(corev1.ResourceEphemeralStorage, resource.BinarySI).String())

	// An administrator can explicitly choose 10Mi after the one-time migration.
	resources.Limits[corev1.ResourceEphemeralStorage] = resource.MustParse("10Mi")
	require.NoError(t, k8sClient.Update(ctx, maas))
	reconcile(t, r)
	require.NoError(t, k8sClient.Get(ctx, types.NamespacedName{Namespace: maas.Namespace, Name: maas.Name}, maas))
	require.Equal(t, "10Mi", maas.Spec.Template.Spec.Containers[0].Resources.Limits.Name(corev1.ResourceEphemeralStorage, resource.BinarySI).String())
}

func TestIntegration_ManagedDashboardDeploymentRevertsResourceDrift(t *testing.T) {
	ctx := context.Background()
	manifests := createIntegrationManifests(t, nil)
	overlay := filepath.Join(manifests, "rhoai")
	require.NoError(t, os.WriteFile(filepath.Join(overlay, "kustomization.yaml"), []byte(`apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - configmap.yaml
  - deployment.yaml
`), 0o644))
	require.NoError(t, os.WriteFile(filepath.Join(overlay, "deployment.yaml"), []byte(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: rhods-dashboard
spec:
  replicas: 1
  selector:
    matchLabels:
      app: rhods-dashboard
  template:
    metadata:
      labels:
        app: rhods-dashboard
    spec:
      containers:
      - name: dashboard
        image: registry.example.com/dashboard:latest
        resources:
          requests:
            cpu: 100m
          limits:
            memory: 512Mi
`), 0o644))

	r := newManifestReconciler(manifests)
	r.Platform = cluster.SelfManagedRhoai
	dashboard := newDashboard(v1alpha1.DashboardSpec{
		Gateway: &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Modules: disableAllModulesExcept(),
	})
	require.NoError(t, k8sClient.Create(ctx, dashboard))
	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupModuleResources(t)
	})
	reconcile(t, r) // Install the Dashboard finalizer before deploying the operands.
	reconcile(t, r)

	key := types.NamespacedName{Name: rhoaiDashboardName, Namespace: integrationNamespace}
	getDeployment := func(t *testing.T) *appsv1.Deployment {
		t.Helper()
		deployment := &appsv1.Deployment{}
		require.NoError(t, k8sClient.Get(ctx, key, deployment))
		return deployment
	}
	deployment := getDeployment(t)
	require.NotContains(t, deployment.Spec.Template.Spec.Containers[0].Resources.Limits, corev1.ResourceCPU)
	patch := client.RawPatch(types.StrategicMergePatchType, []byte(`{"spec":{"template":{"spec":{"containers":[{"name":"dashboard","resources":{"limits":{"cpu":"1001m"}}}]}}}}`))
	require.NoError(t, k8sClient.Patch(ctx, deployment, patch, client.FieldOwner(ssaDriftExternalManager)))

	setManaged := func(value string) {
		live := getDeployment(t)
		before := live.DeepCopy()
		if live.Annotations == nil {
			live.Annotations = make(map[string]string)
		}
		live.Annotations["opendatahub.io/managed"] = value
		require.NoError(t, k8sClient.Patch(ctx, live, client.MergeFrom(before), client.FieldOwner(ssaDriftExternalManager)))
	}
	for _, mode := range []string{"", "false"} {
		if mode != "" {
			setManaged(mode)
		}
		reconcile(t, r)
		deployment = getDeployment(t)
		require.Equal(t, resource.MustParse("1001m"), *deployment.Spec.Template.Spec.Containers[0].Resources.Limits.Cpu(),
			"CPU override should survive reconciliation with managed=%q", mode)
	}

	setManaged("true")
	reconcile(t, r)
	deployment = getDeployment(t)
	container := deployment.Spec.Template.Spec.Containers[0]
	require.NotContains(t, container.Resources.Limits, corev1.ResourceCPU,
		"managed reconciliation should remove the CPU limit omitted from the manifest")
	assert.Equal(t, resource.MustParse("100m"), *container.Resources.Requests.Cpu())
	assert.Equal(t, resource.MustParse("512Mi"), *container.Resources.Limits.Memory())
	assert.Equal(t, "registry.example.com/dashboard:latest", container.Image)

	reconcile(t, r)
	assert.Equal(t, deployment.Generation, getDeployment(t).Generation, "a settled reconcile should not change the Deployment spec")

	t.Run("concurrent opt-out preserves override", func(t *testing.T) {
		require.NoError(t, k8sClient.Patch(ctx, getDeployment(t), patch, client.FieldOwner(ssaDriftExternalManager)))
		watchClient, err := client.NewWithWatch(restCfg, client.Options{Scheme: k8sClient.Scheme()})
		require.NoError(t, err)
		concurrentReconciler := *r
		concurrentReconciler.Client = interceptor.NewClient(watchClient, interceptor.Funcs{
			Patch: func(ctx context.Context, delegate client.WithWatch, obj client.Object, repair client.Patch, opts ...client.PatchOption) error {
				if client.ObjectKeyFromObject(obj) == key && repair.Type() == types.StrategicMergePatchType {
					// Write the opt-out and new CPU limit after the controller reads managed=true.
					optOut := client.RawPatch(types.StrategicMergePatchType, []byte(`{"metadata":{"annotations":{"opendatahub.io/managed":"false"}},"spec":{"template":{"spec":{"containers":[{"name":"dashboard","resources":{"limits":{"cpu":"1500m"}}}]}}}}`))
					if err := k8sClient.Patch(ctx, getDeployment(t), optOut, client.FieldOwner(ssaDriftExternalManager)); err != nil {
						return err
					}
				}
				return delegate.Patch(ctx, obj, repair, opts...)
			},
		})
		_, err = concurrentReconciler.Reconcile(ctx, ctrl.Request{NamespacedName: client.ObjectKeyFromObject(dashboard)})
		require.True(t, k8serrors.IsConflict(err), "expected stale repair patch to conflict, got %v", err)
		assert.Equal(t, "DeploymentDriftRepairFailed", conditionReason(getDashboard(t), "ProvisioningSucceeded"))

		reconcile(t, r)
		live := getDeployment(t)
		assert.Equal(t, "false", live.Annotations["opendatahub.io/managed"])
		assert.Equal(t, int64(1500), live.Spec.Template.Spec.Containers[0].Resources.Limits.Cpu().MilliValue())
	})
}

// TestIntegration_DeploysResources verifies that a Managed Dashboard renders and
// applies the core manifests plus the standalone module Deployments/Services for
// every enabled module, and that the federation ConfigMap lists them. (RHOAIENG-83645)
func TestIntegration_DeploysResources(t *testing.T) {
	manifests := createIntegrationManifests(t, []string{"gen-ai", "maas"})
	r := newManifestReconciler(manifests)

	dashboard := newDashboard(v1alpha1.DashboardSpec{
		Gateway: &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Modules: disableAllModulesExcept("genAi", "maas"),
	})

	ctx := context.Background()
	require.NoError(t, k8sClient.Create(ctx, dashboard))

	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupModuleResources(t)
	})

	reconcile(t, r)
	reconcile(t, r)

	// Core manifests: the dashboard-core-config ConfigMap should exist, labeled
	// as part-of the dashboard (applied via SSA by the deployer).
	coreCM := &corev1.ConfigMap{}
	require.NoError(t, k8sClient.Get(ctx, types.NamespacedName{
		Name:      "dashboard-core-config",
		Namespace: integrationNamespace,
	}, coreCM))
	assert.Equal(t, "dashboard", coreCM.Labels[labels.PlatformPartOf],
		"core ConfigMap should carry the part-of=dashboard label")

	// Each enabled module has exactly one Deployment and one Service.
	for _, slug := range []string{"gen-ai", "maas"} {
		assert.Len(t, listDeployments(t, slug), 1, "expected one Deployment for %s", slug)
		assert.Len(t, listServices(t, slug), 1, "expected one Service for %s", slug)
	}

	// Federation ConfigMap lists both modules plus the always-present coreBff entry.
	entries := parseFederationEntries(t, getConfigMap(t, "federation-config"))
	assert.NotNil(t, findFederationEntry(entries, "genAi"), "genAi should be in federation config")
	assert.NotNil(t, findFederationEntry(entries, "maas"), "maas should be in federation config")
	assert.NotNil(t, findFederationEntry(entries, "coreBff"), "coreBff should always be in federation config")
}

// TestIntegration_ModuleStatusesPopulated verifies the reconciler records a status
// entry for every registered module — enabled ones as deployed/degraded, and
// explicitly disabled ones as Disabled with the ExplicitOverride reason. (RHOAIENG-83645)
func TestIntegration_ModuleStatusesPopulated(t *testing.T) {
	manifests := createIntegrationManifests(t, []string{"gen-ai"})
	r := newManifestReconciler(manifests)

	dashboard := newDashboard(v1alpha1.DashboardSpec{
		Gateway: &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Modules: disableAllModulesExcept("genAi"),
	})

	ctx := context.Background()
	require.NoError(t, k8sClient.Create(ctx, dashboard))

	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupModuleResources(t)
	})

	reconcile(t, r)
	reconcile(t, r)

	dashboard = getDashboard(t)
	require.Len(t, dashboard.Status.ModuleStatuses, len(ctrlpkg.ModuleNames()),
		"every registered module should have a status entry")

	genAi := dashboard.Status.ModuleStatuses["genAi"]
	assert.NotEqual(t, v1alpha1.ModulePhaseDisabled, genAi.Phase, "genAi should be enabled")
	assert.NotEqual(t, v1alpha1.ModulePhaseNotDeployed, genAi.Phase, "genAi should be deployed or degraded")

	// modelRegistry is disabled via spec override; Components is nil so the DSC
	// gate is skipped and the reason is the explicit override, not a missing component.
	modelRegistry := dashboard.Status.ModuleStatuses["modelRegistry"]
	assert.Equal(t, v1alpha1.ModulePhaseDisabled, modelRegistry.Phase)
	assert.Equal(t, "ExplicitOverride", modelRegistry.Reason)
}
