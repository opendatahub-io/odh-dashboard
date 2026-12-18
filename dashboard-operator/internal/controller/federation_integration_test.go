//go:build integration

package controller_test

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/types"

	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
	ctrlpkg "github.com/opendatahub-io/odh-dashboard/dashboard-operator/internal/controller"
)

// allModuleSlugs lists every module's ManifestSlug — used to build a full manifest
// tree for the all-modules-enabled federation test.
var allModuleSlugs = []string{
	"model-registry", "gen-ai", "mlflow", "maas", "eval-hub",
	"automl", "autorag", "agent-ops", "notebooks", "data-registry", "data-connect-hub",
}

// TestIntegration_AddInterBFFParams verifies the reconciler injects service-discovery
// env vars into a module's params.env for its inter-BFF dependencies: gen-ai depends
// on maas, so gen-ai's params.env must gain BFF_MAAS_SERVICE_NAME/PORT while maas —
// which has no such dependency — must not.
//
// This asserts on the operator's rendered params.env (the source the module's
// ConfigMap is generated from), not on a running pod's environment — envtest schedules
// no kubelet. It exercises the addInterBFFParams write/clear path only; whether a
// module actually consumes those keys is up to that module's kustomization. (RHOAIENG-83649)
func TestIntegration_AddInterBFFParams(t *testing.T) {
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

	// gen-ai depends on maas — its params.env gets the maas service coordinates.
	genAiParams := readParamsEnv(t, filepath.Join(manifests, "modules", "gen-ai", "params.env"))
	assert.Equal(t, "odh-dashboard-maas-ui", genAiParams["BFF_MAAS_SERVICE_NAME"])
	assert.Equal(t, "8243", genAiParams["BFF_MAAS_SERVICE_PORT"])
	genAiDeployments := listDeployments(t, "gen-ai")
	require.Len(t, genAiDeployments, 1)
	enabledHash := genAiDeployments[0].Spec.Template.Annotations[ctrlpkg.InterBFFHashAnnotation]
	require.NotEmpty(t, enabledHash)
	maasDeployments := listDeployments(t, "maas")
	require.Len(t, maasDeployments, 1)
	assert.NotContains(t, maasDeployments[0].Spec.Template.Annotations, ctrlpkg.InterBFFHashAnnotation)

	// maas has no inter-BFF dependency — no BFF_MAAS_* keys should be written.
	maasParams := readParamsEnv(t, filepath.Join(manifests, "modules", "maas", "params.env"))
	assert.NotContains(t, maasParams, "BFF_MAAS_SERVICE_NAME")
	assert.NotContains(t, maasParams, "BFF_MAAS_SERVICE_PORT")

	// Disable maas and reconcile again. gen-ai stays deployed (it has no hard
	// dependency on maas), so its params.env is rewritten — the now-stale maas
	// service coordinates must be removed rather than lingering.
	dashboard = getDashboard(t)
	dashboard.Spec.Modules = disableAllModulesExcept("genAi")
	require.NoError(t, k8sClient.Update(ctx, dashboard))

	reconcile(t, r)

	genAiParams = readParamsEnv(t, filepath.Join(manifests, "modules", "gen-ai", "params.env"))
	assert.NotContains(t, genAiParams, "BFF_MAAS_SERVICE_NAME",
		"stale maas coordinates should be removed once maas is disabled")
	assert.NotContains(t, genAiParams, "BFF_MAAS_SERVICE_PORT",
		"stale maas coordinates should be removed once maas is disabled")
	genAiDeployments = listDeployments(t, "gen-ai")
	require.Len(t, genAiDeployments, 1)
	assert.NotEqual(t, enabledHash, genAiDeployments[0].Spec.Template.Annotations[ctrlpkg.InterBFFHashAnnotation])
}

func createTestDSC(t *testing.T, state string) *unstructured.Unstructured {
	t.Helper()
	dsc := &unstructured.Unstructured{Object: map[string]any{
		"apiVersion": "datasciencecluster.opendatahub.io/v3", "kind": "DataScienceCluster",
		"metadata": map[string]any{"name": "default-dsc"},
		"spec":     map[string]any{"components": map[string]any{"workbenches": map[string]any{"workbenchesV2": map[string]any{"managementState": state}}}},
	}}
	require.NoError(t, k8sClient.Create(context.Background(), dsc))
	t.Cleanup(func() { require.NoError(t, k8sClient.Delete(context.Background(), dsc)) })
	return dsc
}

// TestIntegration_InterBFFConfigHash_RollsDCHWhenDataRegistryChanges verifies
// the DCH pod template carries an inter-BFF config hash that changes when the
// Data Registry module is enabled or disabled, so the running pod is rolled to
// pick up the new service coordinates.
func TestIntegration_InterBFFConfigHash_RollsDCHWhenDataRegistryChanges(t *testing.T) {
	manifests := createIntegrationManifests(t, []string{"data-connect-hub", "data-registry"})
	// Exercise the production env references together with the params ConfigMap
	// and SSA pod-template annotation. Envtest does not run a kubelet or pods.
	deploymentManifest, err := os.ReadFile(filepath.Join("..", "..", "..", "manifests", "modules", "data-connect-hub", "deployment.yaml"))
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(filepath.Join(manifests, "modules", "data-connect-hub", "deployment.yaml"), deploymentManifest, 0644))
	r := newManifestReconciler(manifests)

	dashboard := newDashboard(v1alpha1.DashboardSpec{
		Gateway: &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Modules: disableAllModulesExcept("dataConnectHub", "dataRegistry"),
		Components: map[string]v1alpha1.ComponentAvailability{
			"dataRegistry": {ManagementState: "Managed"},
		},
	})
	ctx := context.Background()
	require.NoError(t, k8sClient.Create(ctx, dashboard))
	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupModuleResources(t)
	})

	reconcile(t, r)
	reconcile(t, r)

	assertCoordinates := func(configured bool) appsv1.Deployment {
		t.Helper()
		deployments := listDeployments(t, "data-connect-hub")
		require.Len(t, deployments, 1)
		var params corev1.ConfigMap
		require.NoError(t, k8sClient.Get(ctx, types.NamespacedName{
			Namespace: integrationNamespace, Name: "data-connect-hub-params",
		}, &params))
		for key, expected := range map[string]string{
			"BFF_DATA_REGISTRY_SERVICE_NAME": "odh-dashboard-data-registry-ui",
			"BFF_DATA_REGISTRY_SERVICE_PORT": "9143",
		} {
			if configured {
				assert.Equal(t, expected, params.Data[key])
			} else {
				assert.NotContains(t, params.Data, key)
			}
			var ref *corev1.ConfigMapKeySelector
			for _, env := range deployments[0].Spec.Template.Spec.Containers[0].Env {
				if env.Name == key && env.ValueFrom != nil {
					ref = env.ValueFrom.ConfigMapKeyRef
				}
			}
			require.NotNil(t, ref, "deployment must consume %s", key)
			assert.Equal(t, params.Name, ref.Name)
			assert.Equal(t, key, ref.Key)
			require.NotNil(t, ref.Optional)
			assert.True(t, *ref.Optional)
		}
		return deployments[0]
	}

	enabledDeployment := assertCoordinates(true)
	enabledHash := enabledDeployment.Spec.Template.Annotations[ctrlpkg.InterBFFHashAnnotation]
	require.NotEmpty(t, enabledHash)
	reconcile(t, r)
	stableDeployment := assertCoordinates(true)
	assert.Equal(t, enabledDeployment.Generation, stableDeployment.Generation)
	assert.Equal(t, enabledHash, stableDeployment.Spec.Template.Annotations[ctrlpkg.InterBFFHashAnnotation])

	dashboard = getDashboard(t)
	dashboard.Spec.Components = map[string]v1alpha1.ComponentAvailability{
		"dataRegistry": {ManagementState: "Removed"},
	}
	require.NoError(t, k8sClient.Update(ctx, dashboard))
	reconcile(t, r)
	reconcile(t, r)

	disabledDeployment := assertCoordinates(false)
	disabledHash := disabledDeployment.Spec.Template.Annotations[ctrlpkg.InterBFFHashAnnotation]
	require.NotEmpty(t, disabledHash)
	assert.NotEqual(t, enabledHash, disabledHash)
	assert.Greater(t, disabledDeployment.Generation, stableDeployment.Generation)

	dashboard = getDashboard(t)
	dashboard.Spec.Components = map[string]v1alpha1.ComponentAvailability{
		"dataRegistry": {ManagementState: "Managed"},
	}
	require.NoError(t, k8sClient.Update(ctx, dashboard))
	reconcile(t, r)
	reconcile(t, r)

	reenabledDeployment := assertCoordinates(true)
	reenabledHash := reenabledDeployment.Spec.Template.Annotations[ctrlpkg.InterBFFHashAnnotation]
	require.NotEmpty(t, reenabledHash)
	assert.NotEqual(t, disabledHash, reenabledHash)
	assert.Equal(t, enabledHash, reenabledHash)
}

// TestIntegration_FederationConfigMap_AllModulesEnabled verifies that with all
// modules enabled (DSC gates satisfied), the federation ConfigMap lists every
// module plus the synthetic coreBff and mlflowEmbedded entries, and omits perses
// when observability is off. (RHOAIENG-83649)
func TestIntegration_FederationConfigMap_AllModulesEnabled(t *testing.T) {
	manifests := createIntegrationManifests(t, allModuleSlugs)
	r := newManifestReconciler(manifests)

	createTestDSC(t, "Managed")

	// Satisfy every module's RequiredDSCComponents so none are gated off.
	dashboard := newDashboard(v1alpha1.DashboardSpec{
		Gateway: &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Components: map[string]v1alpha1.ComponentAvailability{
			"modelregistry":  {ManagementState: "Managed"},
			"mlflowoperator": {ManagementState: "Managed"},
			"trustyai":       {ManagementState: "Managed"},
			"aipipelines":    {ManagementState: "Managed"},
			"dataRegistry":   {ManagementState: "Managed"},
		},
	})

	ctx := context.Background()
	require.NoError(t, k8sClient.Create(ctx, dashboard))

	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupModuleResources(t)
	})

	reconcile(t, r)
	reconcile(t, r)

	entries := parseFederationEntries(t, getConfigMap(t, "federation-config"))

	// Every registered module has a federation entry.
	for _, name := range ctrlpkg.ModuleNames() {
		assert.NotNil(t, findFederationEntry(entries, name), "module %s should be in federation config", name)
	}

	// Synthetic entries that always/conditionally accompany the modules.
	assert.NotNil(t, findFederationEntry(entries, "coreBff"), "coreBff entry should always be present")
	assert.NotNil(t, findFederationEntry(entries, "mlflowEmbedded"), "mlflowEmbedded should be present when mlflow is deployed")

	// Observability is off, so there must be no perses entry.
	assert.Nil(t, findFederationEntry(entries, "perses"), "perses should be absent when observability is disabled")
}

func TestIntegration_NotebooksWorkbenchesV2Transition(t *testing.T) {
	ctx := context.Background()
	r := newManifestReconciler(createIntegrationManifests(t, []string{"notebooks"}))
	dashboard := newDashboard(v1alpha1.DashboardSpec{
		Gateway: &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Modules: disableAllModulesExcept("notebooks"),
	})
	require.NoError(t, k8sClient.Create(ctx, dashboard))
	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupModuleResources(t)
	})

	dsc := createTestDSC(t, "Removed")
	for _, state := range []string{"Removed", "Managed", "Removed"} {
		require.NoError(t, unstructured.SetNestedField(dsc.Object, state, "spec", "components", "workbenches", "workbenchesV2", "managementState"))
		require.NoError(t, k8sClient.Update(ctx, dsc))
		reconcile(t, r)
		reconcile(t, r)

		entries := parseFederationEntries(t, getConfigMap(t, "federation-config"))
		enabled := state == "Managed"
		assert.Equal(t, enabled, findFederationEntry(entries, "notebooks") != nil)
		assert.Equal(t, enabled, len(listDeployments(t, "notebooks")) == 1)
		assert.Equal(t, enabled, len(listServices(t, "notebooks")) == 1)
	}
}

// TestIntegration_FederationConfigMap_HashAnnotation verifies the reconciler stamps
// the main dashboard Deployment's pod template with a federation-config hash and that
// the hash changes when the set of enabled modules changes — the mechanism that
// triggers a rolling restart when federation config drifts. (RHOAIENG-83649)
func TestIntegration_FederationConfigMap_HashAnnotation(t *testing.T) {
	manifests := createIntegrationManifests(t, []string{"model-registry"})
	r := newManifestReconciler(manifests)

	ctx := context.Background()

	// The main dashboard Deployment is not part of the minimal core manifests, so
	// pre-create it (labeled part-of=dashboard so cleanupModuleResources removes it).
	deployName := ctrlpkg.MainDashboardDeploymentName(cluster.OpenDataHub)
	mainDeploy := newMainDashboardDeployment(deployName)
	require.NoError(t, k8sClient.Create(ctx, mainDeploy))

	dashboard := newDashboard(v1alpha1.DashboardSpec{
		Gateway: &v1alpha1.GatewaySpec{Domain: "test.example.com"},
		Modules: disableAllModulesExcept("modelRegistry"),
	})
	require.NoError(t, k8sClient.Create(ctx, dashboard))

	t.Cleanup(func() {
		deleteDashboard(t)
		cleanupModuleResources(t)
	})

	reconcile(t, r)
	reconcile(t, r)

	hash1 := federationHashOf(t, deployName)
	require.NotEmpty(t, hash1, "federation hash annotation should be set after reconcile")

	// Disable all modules — the federation config (and thus its hash) must change.
	dashboard = getDashboard(t)
	dashboard.Spec.Modules = disableAllModulesExcept()
	require.NoError(t, k8sClient.Update(ctx, dashboard))

	reconcile(t, r)

	hash2 := federationHashOf(t, deployName)
	require.NotEmpty(t, hash2)
	assert.NotEqual(t, hash1, hash2, "federation hash should change when the enabled module set changes")
}

// newMainDashboardDeployment returns a minimal Deployment carrying the
// part-of=dashboard label so the reconciler can patch its federation-config hash.
func newMainDashboardDeployment(name string) *appsv1.Deployment {
	replicas := int32(1)
	labelSet := map[string]string{"app": name}

	return &appsv1.Deployment{
		ObjectMeta: metav1.ObjectMeta{
			Name:      name,
			Namespace: integrationNamespace,
			Labels:    dashboardManagementLabels(),
		},
		Spec: appsv1.DeploymentSpec{
			Replicas: &replicas,
			Selector: &metav1.LabelSelector{MatchLabels: labelSet},
			Template: corev1.PodTemplateSpec{
				ObjectMeta: metav1.ObjectMeta{Labels: labelSet},
				Spec: corev1.PodSpec{
					Containers: []corev1.Container{{
						Name:  name,
						Image: "registry.example.com/dashboard:latest",
					}},
				},
			},
		},
	}
}

// federationHashOf reads the federation-config hash annotation from a Deployment's
// pod template.
func federationHashOf(t *testing.T, name string) string {
	t.Helper()
	dep := &appsv1.Deployment{}
	require.NoError(t, k8sClient.Get(context.Background(), types.NamespacedName{
		Name:      name,
		Namespace: integrationNamespace,
	}, dep))

	return dep.Spec.Template.Annotations[ctrlpkg.FederationHashAnnotation]
}
