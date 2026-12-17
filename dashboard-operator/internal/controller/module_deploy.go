package controller

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	networkingv1 "k8s.io/api/networking/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/log"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/deploy"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/metadata/labels"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/render/kustomize"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

const (
	federationConfigMapName      = "federation-config"
	federationConfigKey          = "module-federation-config.json"
	dashboardFederationConfigKey = "dashboard-federation-config.json"
	communityFederationConfigKey = "community-federation-config.json"
	runtimeFederationConfigKey   = federationConfigKey
	moduleComponentLabel         = "app.kubernetes.io/component"
	dataConnectHubModuleName     = "dataConnectHub"
)

var moduleFederationRemoteName = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$]*$`)

// --- Service discovery env vars (inter-BFF injection) ---

type interBFFDependency struct {
	EnvServiceName string
	EnvServicePort string
	TargetModule   string
}

// --- Platform-aware service name resolution ---

// Platform app.kubernetes.io/part-of values for the main dashboard Deployment/Service
// and Perses dashboard-perses-access NetworkPolicy peers.
const (
	rhoaiDashboardPartOf = "rhods-dashboard"
	odhDashboardPartOf   = "odh-dashboard"
)

// standaloneServiceName returns the Kubernetes Service name for a standalone module pod.
// Module manifests (manifests/modules/*/service.yaml) always use the odh-dashboard- prefix
// regardless of platform, so we do the same here for consistency.
func standaloneServiceName(_ cluster.Platform, slug string) string {
	return "odh-dashboard-" + slug + "-ui"
}

// clusterRBACName is the name shared by a module's ClusterRole and ClusterRoleBinding.
func (mod ModuleDefinition) clusterRBACName() string {
	switch mod.ManifestSlug {
	case "data-connect-hub", "data-registry":
		return "odh-dashboard-" + mod.ManifestSlug + "-ui"
	default:
		return "odh-dashboard-" + mod.ManifestSlug
	}
}

func mainDashboardDeploymentName(platform cluster.Platform) string {
	if platform == cluster.SelfManagedRhoai {
		return rhoaiDashboardPartOf
	}
	return odhDashboardPartOf
}

// --- Federation config hash for rolling restart ---

const federationHashAnnotation = "dashboard.opendatahub.io/federation-config-hash"
const interBFFHashAnnotation = "dashboard.opendatahub.io/inter-bff-config-hash"

func computeFederationConfigHash(data string) string {
	h := sha256.Sum256([]byte(data))
	return hex.EncodeToString(h[:])
}

func (r *DashboardReconciler) patchDeploymentFederationHash(
	ctx context.Context,
	configData string,
) error {
	hash := computeFederationConfigHash(configData)

	deployName := mainDashboardDeploymentName(r.Platform)
	var deploy appsv1.Deployment
	key := client.ObjectKey{Name: deployName, Namespace: r.ApplicationsNamespace}
	if err := r.Get(ctx, key, &deploy); err != nil {
		if apierrors.IsNotFound(err) {
			log.FromContext(ctx).Info("Dashboard deployment not found, skipping federation hash patch", "deployment", deployName)
			return nil
		}
		return fmt.Errorf("getting deployment %s: %w", deployName, err)
	}

	current := ""
	if deploy.Spec.Template.Annotations != nil {
		current = deploy.Spec.Template.Annotations[federationHashAnnotation]
	}
	if current == hash {
		return nil
	}

	patch := client.MergeFrom(deploy.DeepCopy())
	if deploy.Spec.Template.Annotations == nil {
		deploy.Spec.Template.Annotations = map[string]string{}
	}
	deploy.Spec.Template.Annotations[federationHashAnnotation] = hash

	if err := r.Patch(ctx, &deploy, patch); err != nil {
		return fmt.Errorf("patching deployment %s with federation hash: %w", deployName, err)
	}

	log.FromContext(ctx).Info("Patched federation config hash on deployment",
		"deployment", deployName, "hash", hash)
	return nil
}

// --- Deploy individual module manifests ---

func (r *DashboardReconciler) deployModuleManifests(
	ctx context.Context,
	dashboard *v1alpha1.Dashboard,
	statuses map[string]v1alpha1.ModuleStatus,
) error {
	logger := log.FromContext(ctx)

	computed := computeKustomizeVariables(dashboard, r.Platform)
	maps.Copy(computed, resolveImageParams())

	for name, mod := range moduleRegistry {
		status := statuses[name]
		if status.Phase != v1alpha1.ModulePhaseDeployed {
			continue
		}

		modulePath := filepath.Join(r.ManifestsBasePath, "modules", mod.ManifestSlug)

		if _, err := os.Stat(modulePath); os.IsNotExist(err) {
			logger.Info("Module manifest directory not found, skipping standalone deployment", "module", name, "path", modulePath)
			continue
		}

		if name == dataConnectHubModuleName {
			activeRBACName, _ := dataConnectHubGatewayRBACForPlatform(r.Platform)
			if err := r.cleanupDataConnectHubGatewayRBAC(ctx, activeRBACName); err != nil {
				return fmt.Errorf("cleaning up inactive DCH gateway RBAC: %w", err)
			}
		}

		params := readExistingParams(filepath.Join(modulePath, "params.env"))
		maps.Copy(params, computed)
		addInterBFFParams(params, name, statuses, r.Platform)
		if name == "maas" {
			params["perses-namespace"] = r.maasPortalPersesNamespace(dashboard)
		}
		if err := writeParamsEnv(modulePath, params); err != nil {
			return fmt.Errorf("failed to write params.env for module %s: %w", name, err)
		}

		engine := kustomize.NewEngine()
		rendered, err := engine.Render(modulePath, kustomize.WithNamespace(r.ApplicationsNamespace))
		if err != nil {
			logger.Error(err, "Failed to render module manifests", "module", name)
			return fmt.Errorf("failed to render manifests for module %s: %w", name, err)
		}
		remapRayDashboardGatewayRBAC(rendered)
		rendered = filterAndRemapDataConnectHubGatewayRBAC(rendered, r.ApplicationsNamespace, r.Platform)
		if maasPortalSupportedPlatform(r.Platform) && mod.RequiredByMaaSPortal {
			if err := preserveLegacyMaaSPortalNetworkAccess(ctx, r.apiReader(), rendered, r.ApplicationsNamespace); err != nil {
				return err
			}
		}
		if err := revertServicePortDrift(ctx, r.apiReader(), r.Client, rendered); err != nil {
			return fmt.Errorf("repairing Service port drift for module %s: %w", name, err)
		}
		if len(mod.InterBFFDeps) > 0 {
			hash := interBFFConfigHash(mod.InterBFFDeps, params)
			if err := annotateModuleDeploymentInterBFFHash(rendered, hash); err != nil {
				return fmt.Errorf("annotating inter-BFF config hash for module %s: %w", name, err)
			}
		}

		deployer := deploy.NewDeployer(
			deploy.WithFieldOwner("dashboard-operator"),
			deploy.WithLabel(labels.PlatformPartOf, strings.ToLower(v1alpha1.DashboardKind)),
			deploy.WithLabel(moduleComponentLabel, mod.ManifestSlug),
			deploy.WithApplyOrder(),
			deploy.WithMergeStrategy(deploymentGVK, deploy.MergeDeployments),
		)

		if err := deployer.Deploy(ctx, deploy.DeployInput{
			Client:    r.Client,
			Owner:     dashboard,
			Release:   deploy.ReleaseInfo{Type: string(r.Platform)},
			Resources: rendered,
		}); err != nil {
			return fmt.Errorf("failed to deploy module %s: %w", name, err)
		}

		logger.Info("Deployed module", "module", name, "slug", mod.ManifestSlug)
	}

	return nil
}

// --- Delete disabled module resources ---

func (r *DashboardReconciler) deleteModuleResources(
	ctx context.Context,
	statuses map[string]v1alpha1.ModuleStatus,
) error {
	logger := log.FromContext(ctx)
	var errs []error

	for name, mod := range moduleRegistry {
		status := statuses[name]
		if status.Phase == v1alpha1.ModulePhaseDeployed || status.Phase == v1alpha1.ModulePhaseDegraded {
			continue
		}

		if name == dataConnectHubModuleName {
			if err := r.cleanupDataConnectHubGatewayRBAC(ctx, ""); err != nil {
				errs = append(errs, fmt.Errorf("cleaning up DCH gateway RBAC: %w", err))
			}
		}

		matchLabels := client.MatchingLabels{
			labels.PlatformPartOf: strings.ToLower(v1alpha1.DashboardKind),
			moduleComponentLabel:  mod.ManifestSlug,
		}
		inNamespace := client.InNamespace(r.ApplicationsNamespace)

		deleted := false

		var deployments appsv1.DeploymentList
		if err := r.List(ctx, &deployments, matchLabels, inNamespace); err != nil {
			errs = append(errs, fmt.Errorf("listing deployments for module %s: %w", name, err))
		} else {
			for i := range deployments.Items {
				if err := r.Delete(ctx, &deployments.Items[i]); client.IgnoreNotFound(err) != nil {
					errs = append(errs, fmt.Errorf("deleting deployment for module %s: %w", name, err))
				} else {
					deleted = true
				}
			}
		}

		var configMaps corev1.ConfigMapList
		if err := r.apiReader().List(ctx, &configMaps, matchLabels, inNamespace); err != nil {
			errs = append(errs, fmt.Errorf("listing configmaps for module %s: %w", name, err))
		} else {
			for i := range configMaps.Items {
				if err := r.Delete(ctx, &configMaps.Items[i]); client.IgnoreNotFound(err) != nil {
					errs = append(errs, fmt.Errorf("deleting configmap for module %s: %w", name, err))
				} else {
					deleted = true
				}
			}
		}

		var services corev1.ServiceList
		if err := r.List(ctx, &services, matchLabels, inNamespace); err != nil {
			errs = append(errs, fmt.Errorf("listing services for module %s: %w", name, err))
		} else {
			for i := range services.Items {
				if err := r.Delete(ctx, &services.Items[i]); client.IgnoreNotFound(err) != nil {
					errs = append(errs, fmt.Errorf("deleting service for module %s: %w", name, err))
				} else {
					deleted = true
				}
			}
		}

		// ServiceAccounts are cached as metadata-only; list them via the metadata
		// informer to avoid starting a second full-object informer.
		serviceAccounts := newMetadataList(serviceAccountListGVK)
		if err := r.List(ctx, serviceAccounts, matchLabels, inNamespace); err != nil {
			errs = append(errs, fmt.Errorf("listing serviceaccounts for module %s: %w", name, err))
		} else {
			for i := range serviceAccounts.Items {
				if err := r.Delete(ctx, &serviceAccounts.Items[i]); client.IgnoreNotFound(err) != nil {
					errs = append(errs, fmt.Errorf("deleting serviceaccount for module %s: %w", name, err))
				} else {
					deleted = true
				}
			}
		}

		var netpols networkingv1.NetworkPolicyList
		if err := r.List(ctx, &netpols, matchLabels, inNamespace); err != nil {
			errs = append(errs, fmt.Errorf("listing networkpolicies for module %s: %w", name, err))
		} else {
			for i := range netpols.Items {
				if err := r.Delete(ctx, &netpols.Items[i]); client.IgnoreNotFound(err) != nil {
					errs = append(errs, fmt.Errorf("deleting networkpolicy for module %s: %w", name, err))
				} else {
					deleted = true
				}
			}
		}

		var clusterRoles rbacv1.ClusterRoleList
		if err := r.List(ctx, &clusterRoles, matchLabels); err != nil {
			errs = append(errs, fmt.Errorf("listing clusterroles for module %s: %w", name, err))
		} else {
			for i := range clusterRoles.Items {
				if clusterRoles.Items[i].Name != mod.clusterRBACName() {
					continue
				}
				if err := r.Delete(ctx, &clusterRoles.Items[i]); client.IgnoreNotFound(err) != nil {
					errs = append(errs, fmt.Errorf("deleting clusterrole for module %s: %w", name, err))
				} else {
					deleted = true
				}
			}
		}

		var clusterRoleBindings rbacv1.ClusterRoleBindingList
		if err := r.List(ctx, &clusterRoleBindings, matchLabels); err != nil {
			errs = append(errs, fmt.Errorf("listing clusterrolebindings for module %s: %w", name, err))
		} else {
			for i := range clusterRoleBindings.Items {
				if clusterRoleBindings.Items[i].Name != mod.clusterRBACName() {
					continue
				}
				if err := r.Delete(ctx, &clusterRoleBindings.Items[i]); client.IgnoreNotFound(err) != nil {
					errs = append(errs, fmt.Errorf("deleting clusterrolebinding for module %s: %w", name, err))
				} else {
					deleted = true
				}
			}
		}

		if deleted {
			logger.Info("Cleaned up resources for disabled module", "module", name)
		}
	}

	return errors.Join(errs...)
}

// --- Inter-BFF env var params ---

// addInterBFFParams writes each inter-BFF dependency's service coordinates into the
// module's params.env (rendered into that module's generated <slug>-params ConfigMap).
//
// These BFF_*_SERVICE_NAME/PORT keys are operator-owned: the operator adds them only when
// the target module is deployed and clears them when it is not, so their presence in the
// ConfigMap is not stable across reconciles. A consuming module MUST therefore:
//   - NOT ship static defaults for these keys in its own params.env (the operator overwrites
//     or deletes them), and
//   - consume them at runtime via envFrom on the generated <slug>-params ConfigMap, NOT via a
//     build-time kustomize `replacement` sourcing one of these keys — a replacement referencing
//     a key that has been cleared (dependency disabled) fails manifest rendering.
//
// gen-ai, the only current consumer, still hardcodes the maas coordinates in its Deployment, so
// these keys are inert for it today; keeping the write/clear logic correct means the ConfigMap is
// right whenever a module starts consuming it via envFrom.
func interBFFConfigHash(deps []interBFFDependency, params map[string]string) string {
	var b strings.Builder
	for _, dep := range deps {
		fmt.Fprintf(&b, "%s=%s\n%s=%s\n", dep.EnvServiceName, params[dep.EnvServiceName], dep.EnvServicePort, params[dep.EnvServicePort])
	}
	return computeFederationConfigHash(b.String())
}

// annotateModuleDeploymentInterBFFHash stamps the rendered module Deployment pod
// template so a change to operator-injected inter-BFF coordinates triggers a
// rollout. The generated params ConfigMap has disableNameSuffixHash enabled, and
// changing a ConfigMap key referenced through env does not update a running pod.
func annotateModuleDeploymentInterBFFHash(resources []unstructured.Unstructured, hash string) error {
	for i := range resources {
		if resources[i].GetKind() != "Deployment" {
			continue
		}
		annotations, _, err := unstructured.NestedStringMap(resources[i].Object, "spec", "template", "metadata", "annotations")
		if err != nil {
			return fmt.Errorf("reading pod template annotations: %w", err)
		}
		if annotations == nil {
			annotations = map[string]string{}
		}
		annotations[interBFFHashAnnotation] = hash
		if err := unstructured.SetNestedStringMap(resources[i].Object, annotations, "spec", "template", "metadata", "annotations"); err != nil {
			return fmt.Errorf("setting pod template annotations: %w", err)
		}
	}
	return nil
}

func addInterBFFParams(params map[string]string, moduleName string, statuses map[string]v1alpha1.ModuleStatus, platform cluster.Platform) {
	mod := moduleRegistry[moduleName]
	if mod.InterBFFDeps == nil {
		return
	}
	for _, dep := range mod.InterBFFDeps {
		// Clear any previously written coordinates first. params.env persists across
		// reconciles, so a dependency that is no longer deployed must not leave stale
		// service coordinates behind.
		delete(params, dep.EnvServiceName)
		delete(params, dep.EnvServicePort)

		targetMod, ok := moduleRegistry[dep.TargetModule]
		if !ok {
			continue
		}
		ts := statuses[dep.TargetModule]
		if ts.Phase != v1alpha1.ModulePhaseDeployed && ts.Phase != v1alpha1.ModulePhaseDegraded {
			continue
		}
		svcName := standaloneServiceName(platform, targetMod.ManifestSlug)
		params[dep.EnvServiceName] = svcName
		params[dep.EnvServicePort] = fmt.Sprintf("%d", targetMod.Port)
	}
}

func (r *DashboardReconciler) buildFederationConfigMap(
	ctx context.Context,
	statuses map[string]v1alpha1.ModuleStatus,
	dashboard *v1alpha1.Dashboard,
) (*corev1.ConfigMap, error) {
	dashboardEntries := r.dashboardFederationEntries(statuses, dashboard)

	communityEntries, err := communityFederationEntries(ctx, r.apiReader())
	if err != nil {
		// The community source is optional. Retain its last-known-good entries so
		// a read failure cannot block Dashboard federation updates or cause a
		// transient disappearance of every accepted community plugin.
		log.FromContext(ctx).Error(err, "Unable to read community plugin federation entries; retaining last-known-good entries")
		communityEntries, err = r.lastKnownGoodCommunityFederationEntries(ctx)
		if err != nil {
			log.FromContext(ctx).Error(err, "Unable to retain last-known-good community plugin federation entries")
			communityEntries = nil
		}
	}

	dashboardData, err := marshalFederationEntries(dashboardEntries)
	if err != nil {
		return nil, fmt.Errorf("marshalling Dashboard federation config: %w", err)
	}
	communityData, err := marshalFederationEntries(communityEntries)
	if err != nil {
		return nil, fmt.Errorf("marshalling community federation config: %w", err)
	}
	runtimeEntries := append(append([]federationEntry{}, dashboardEntries...), communityEntries...)
	runtimeData, err := marshalFederationEntries(runtimeEntries)
	if err != nil {
		return nil, fmt.Errorf("marshalling runtime federation config: %w", err)
	}

	cm := &corev1.ConfigMap{
		TypeMeta: metav1.TypeMeta{
			APIVersion: "v1",
			Kind:       "ConfigMap",
		},
		ObjectMeta: metav1.ObjectMeta{
			Name:      federationConfigMapName,
			Namespace: r.ApplicationsNamespace,
		},
		Data: map[string]string{
			dashboardFederationConfigKey: string(dashboardData),
			communityFederationConfigKey: string(communityData),
			runtimeFederationConfigKey:   string(runtimeData),
		},
	}

	return cm, nil
}

// --- Standalone readiness overlay ---

func (r *DashboardReconciler) overlayStandaloneReadiness(
	ctx context.Context,
	statuses map[string]v1alpha1.ModuleStatus,
) {
	now := metav1.Now()

	for name, mod := range moduleRegistry {
		s, ok := statuses[name]
		if !ok || s.Phase != v1alpha1.ModulePhaseDeployed {
			continue
		}

		var deployList appsv1.DeploymentList
		if err := r.List(ctx, &deployList,
			client.InNamespace(r.ApplicationsNamespace),
			client.MatchingLabels{
				labels.PlatformPartOf: strings.ToLower(v1alpha1.DashboardKind),
				moduleComponentLabel:  mod.ManifestSlug,
			},
		); err != nil {
			statuses[name] = v1alpha1.ModuleStatus{
				Phase:              v1alpha1.ModulePhaseDegraded,
				Reason:             "ListFailed",
				Message:            fmt.Sprintf("Failed to list deployments for module %s: %v", name, err),
				LastTransitionTime: now,
			}
			continue
		}

		if len(deployList.Items) == 0 {
			statuses[name] = v1alpha1.ModuleStatus{
				Phase:              v1alpha1.ModulePhaseNotDeployed,
				Reason:             "DeploymentNotFound",
				Message:            fmt.Sprintf("No Deployment found for module %s", name),
				LastTransitionTime: now,
			}
			continue
		}

		for _, dep := range deployList.Items {
			desired := int32(1)
			if dep.Spec.Replicas != nil {
				desired = *dep.Spec.Replicas
			}

			if dep.Status.ReadyReplicas < desired {
				reason := "ReplicasNotReady"
				msg := fmt.Sprintf("Module %s: %d/%d replicas ready", name, dep.Status.ReadyReplicas, desired)

				for _, cond := range dep.Status.Conditions {
					if cond.Type == appsv1.DeploymentAvailable && cond.Status != "True" {
						reason = cond.Reason
						msg = cond.Message
						break
					}
				}

				statuses[name] = v1alpha1.ModuleStatus{
					Phase:              v1alpha1.ModulePhaseDegraded,
					Reason:             reason,
					Message:            msg,
					LastTransitionTime: now,
				}
				break
			}
		}
	}
}

// --- Deploy federation ConfigMap ---

func (r *DashboardReconciler) deployFederationConfigMap(
	ctx context.Context,
	statuses map[string]v1alpha1.ModuleStatus,
	dashboard *v1alpha1.Dashboard,
	observabilityKnown bool,
) (string, error) {
	fedCM, err := r.buildFederationConfigMap(ctx, statuses, dashboard)
	if err != nil {
		return "", fmt.Errorf("building federation ConfigMap: %w", err)
	}
	if !observabilityKnown {
		if err := r.preservePersesFederationEntry(ctx, fedCM); err != nil {
			return "", err
		}
	}

	fedResources, err := configMapToUnstructured(fedCM)
	if err != nil {
		return "", fmt.Errorf("converting federation ConfigMap: %w", err)
	}

	fedDeployer := deploy.NewDeployer(
		deploy.WithFieldOwner("dashboard-operator"),
		deploy.WithLabel(labels.PlatformPartOf, strings.ToLower(v1alpha1.DashboardKind)),
	)

	if err := fedDeployer.Deploy(ctx, deploy.DeployInput{
		Client:    r.Client,
		Owner:     dashboard,
		Release:   deploy.ReleaseInfo{Type: string(r.Platform)},
		Resources: []unstructured.Unstructured{fedResources},
	}); err != nil {
		return "", fmt.Errorf("deploying federation ConfigMap: %w", err)
	}

	return fedCM.Data[runtimeFederationConfigKey], nil
}

// preservePersesFederationEntry retains the last-known-good Perses entry while
// detection is unavailable. Other entries come from the current module demand;
// an absent ConfigMap does not prevent a first installation from starting.
func (r *DashboardReconciler) preservePersesFederationEntry(ctx context.Context, desired *corev1.ConfigMap) error {
	existing := &corev1.ConfigMap{}
	if err := r.apiReader().Get(ctx, client.ObjectKeyFromObject(desired), existing); err != nil {
		if apierrors.IsNotFound(err) {
			return nil
		}
		return fmt.Errorf("reading federation ConfigMap %s: %w", desired.Name, err)
	}
	var existingEntries []json.RawMessage
	if err := json.Unmarshal([]byte(existing.Data[federationConfigKey]), &existingEntries); err != nil {
		return fmt.Errorf("reading federation entries from %s: %w", desired.Name, err)
	}
	for _, entry := range existingEntries {
		var identity struct {
			Name string `json:"name"`
		}
		if err := json.Unmarshal(entry, &identity); err != nil {
			return fmt.Errorf("reading federation entry from %s: %w", desired.Name, err)
		}
		if identity.Name != persesFederationName {
			continue
		}
		var desiredEntries []json.RawMessage
		if err := json.Unmarshal([]byte(desired.Data[federationConfigKey]), &desiredEntries); err != nil {
			return fmt.Errorf("reading desired federation entries: %w", err)
		}
		data, err := json.MarshalIndent(append(desiredEntries, entry), "    ", "  ")
		if err != nil {
			return fmt.Errorf("preserving Perses federation entry: %w", err)
		}
		desired.Data[federationConfigKey] = string(data)
		return nil
	}
	return nil
}

// workbenchesV2Managed reads the DSC singleton directly. Older platforms can
// omit the v3 API or the optional nested field.
func (r *DashboardReconciler) workbenchesV2Managed(ctx context.Context, spec *v1alpha1.DashboardSpec) (bool, error) {
	if spec.ManagementState == common.Removed || spec.Modules["notebooks"].State == v1alpha1.ModuleDisabled {
		return false, nil
	}
	clusters := &unstructured.UnstructuredList{}
	clusters.SetGroupVersionKind(dscGVK.GroupVersion().WithKind("DataScienceClusterList"))
	if err := r.apiReader().List(ctx, clusters); err != nil {
		if meta.IsNoMatchError(err) || apierrors.IsNotFound(err) || apierrors.IsForbidden(err) {
			return false, nil
		}
		return false, fmt.Errorf("reading DataScienceCluster for notebooks: %w", err)
	}
	if len(clusters.Items) == 0 {
		return false, nil
	}
	state, _, err := unstructured.NestedString(clusters.Items[0].Object, "spec", "components", "workbenches", "workbenchesV2", "managementState")
	return state == "Managed", err
}

// reconcileModuleDemand deploys and removes shared BFFs based on both operand
// lifecycles. Shared modules retain the dashboard ownership label because they
// are common dependencies rather than resources owned by a single operand.
func (r *DashboardReconciler) reconcileModuleDemand(ctx context.Context, dashboard *v1alpha1.Dashboard) (map[string]v1alpha1.ModuleStatus, error) {
	managed, err := r.workbenchesV2Managed(ctx, &dashboard.Spec)
	if err != nil {
		return nil, err
	}
	statuses := resolveModuleStatuses(&dashboard.Spec, managed)
	// The MaaS Portal is a RHOAI-only operand. Do not let an unsupported
	// MaaS Portal request create MaaS/GenAI demand when the core dashboard is removed.
	portal := effectiveMaaSPortal(dashboard.Spec)
	if !maasPortalSupportedPlatform(r.Platform) && dashboard.Spec.ManagementState == "Removed" && portal != nil && portal.ManagementState == "Managed" {
		for _, name := range maasPortalRequiredModuleNames() {
			if statuses[name].Reason != "ExplicitOverride" {
				statuses[name] = v1alpha1.ModuleStatus{Phase: v1alpha1.ModulePhaseNotDeployed, Reason: "UnsupportedPlatform", Message: "MaaS Portal is supported only on RHOAI", LastTransitionTime: metav1.Now()}
			}
		}
	}
	if err := r.deployModuleManifests(ctx, dashboard, statuses); err != nil {
		return nil, err
	}
	if err := r.deleteModuleResources(ctx, statuses); err != nil {
		return nil, err
	}
	r.overlayStandaloneReadiness(ctx, statuses)
	return statuses, nil
}

// --- Helper: ConfigMap to Unstructured ---

func configMapToUnstructured(cm *corev1.ConfigMap) (unstructured.Unstructured, error) {
	data, err := json.Marshal(cm)
	if err != nil {
		return unstructured.Unstructured{}, fmt.Errorf("failed to marshal ConfigMap: %w", err)
	}
	var obj map[string]interface{}
	if err := json.Unmarshal(data, &obj); err != nil {
		return unstructured.Unstructured{}, fmt.Errorf("failed to unmarshal ConfigMap: %w", err)
	}
	return unstructured.Unstructured{Object: obj}, nil
}
