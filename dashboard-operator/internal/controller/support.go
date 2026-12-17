package controller

import (
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"

	"github.com/distribution/reference"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/render"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

var sectionTitle = map[cluster.Platform]string{
	cluster.SelfManagedRhoai: "OpenShift Self Managed Services",
	cluster.OpenDataHub:      "OpenShift Open Data Hub",
}

var platformPaths = map[cluster.Platform]string{
	cluster.SelfManagedRhoai: "/rhoai",
	cluster.OpenDataHub:      "/odh",
}

var imagesMap = map[string]string{
	"odh-dashboard-image":            "RELATED_IMAGE_ODH_DASHBOARD_IMAGE",
	"rhaii-dashboard-image":          "RELATED_IMAGE_ODH_RHAII_DASHBOARD_IMAGE",
	"kube-rbac-proxy":                "RELATED_IMAGE_ODH_KUBE_RBAC_PROXY_IMAGE",
	"images-jobs-async-upload":       "RELATED_IMAGE_ODH_MODEL_REGISTRY_JOB_ASYNC_UPLOAD_IMAGE",
	"automl-pipeline-runtime-image":  "RELATED_IMAGE_ODH_AUTOML_IMAGE",
	"autorag-pipeline-runtime-image": "RELATED_IMAGE_ODH_AUTORAG_IMAGE",
	"core-bff-image":                 "RELATED_IMAGE_ODH_CORE_BFF_IMAGE",
	"ogx-core-image":                 "RELATED_IMAGE_ODH_OGX_CORE_IMAGE",
	"pgvector-image":                 "RELATED_IMAGE_POSTGRESQL_16_IMAGE",
	"nginx-126-image":                "RELATED_IMAGE_NGINX_126_IMAGE",
}

func init() {
	for _, mod := range moduleRegistry {
		paramKey := mod.ManifestSlug + "-ui-image"
		imagesMap[paramKey] = mod.ImageEnvVar
	}
}

// openShiftManifestInfo identifies the core dashboard overlay for an
// OpenShift lifecycle. XKS selects its RHAII distribution separately.
func openShiftManifestInfo(basePath string, platform cluster.Platform) render.ManifestInfo {
	return render.ManifestInfo{
		Path:       basePath,
		ContextDir: "",
		SourcePath: openShiftSourcePath(platform),
	}
}

// rhaiiManifestInfo identifies the standalone RHAII dashboard bundle. It is
// intentionally separate from the OpenShift dashboard overlays: XKS deploys
// the self-contained RHAII shell and does not deploy the OpenShift core pod or
// its modular BFF operands.
func rhaiiManifestInfo(basePath string) render.ManifestInfo {
	return render.ManifestInfo{
		Path:       basePath,
		ContextDir: "distributions",
		SourcePath: "rhaii",
	}
}

func openShiftObservabilityManifestInfo(basePath string, platform cluster.Platform) render.ManifestInfo {
	return render.ManifestInfo{
		Path:       basePath,
		ContextDir: "observability",
		SourcePath: openShiftSourcePath(platform),
	}
}

func openShiftSourcePath(platform cluster.Platform) string {
	if sourcePath, ok := platformPaths[platform]; ok {
		return sourcePath
	}
	return platformPaths[cluster.OpenDataHub]
}

func computeKustomizeVariables(dashboard *v1alpha1.Dashboard, platform cluster.Platform) map[string]string {
	params := map[string]string{}

	title, ok := sectionTitle[platform]
	if ok {
		params["section-title"] = title
	}

	if dashboard.Spec.Gateway != nil && dashboard.Spec.Gateway.Domain != "" {
		params["gateway-domain"] = dashboard.Spec.Gateway.Domain
		params["dashboard-url"] = fmt.Sprintf("https://%s/", dashboard.Spec.Gateway.Domain)
	}

	return params
}

func validateOCIBaseImage(image string) error {
	if image == "" {
		return nil
	}
	if image != strings.TrimSpace(image) || strings.ContainsAny(image, "\r\n") {
		return fmt.Errorf("spec.modelRegistryOCIBaseImage must be a registry-qualified image reference without whitespace")
	}
	registry, repository, hasRegistry := strings.Cut(image, "/")
	if !hasRegistry || repository == "" ||
		(registry != "localhost" && !strings.ContainsAny(registry, ".:")) {
		return fmt.Errorf("spec.modelRegistryOCIBaseImage must include a registry hostname, for example mirror.example.com/library/busybox")
	}
	if _, err := reference.ParseNamed(image); err != nil {
		return fmt.Errorf("spec.modelRegistryOCIBaseImage is not a valid image reference: %w", err)
	}
	return nil
}

func readExistingParams(path string) map[string]string {
	params := map[string]string{}
	data, err := os.ReadFile(path)
	if err != nil {
		return params
	}
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if k, v, ok := strings.Cut(line, "="); ok {
			params[k] = v
		}
	}
	return params
}

// checkRelatedImages validates the process environment before the controller starts.
// Allow tag-based development installs and registry mirrors, but surface every
// override whose content can change without an operator rollout.
func checkRelatedImages() ([]string, error) {
	var unpinned []string
	for _, envVar := range slices.Sorted(maps.Values(imagesMap)) {
		value := os.Getenv(envVar)
		if value == "" {
			continue
		}
		image, err := reference.ParseNormalizedNamed(value)
		if err != nil {
			return nil, fmt.Errorf("invalid image reference in %s: %w", envVar, err)
		}
		if _, pinned := image.(reference.Digested); !pinned {
			unpinned = append(unpinned, envVar)
		}
	}
	return unpinned, nil
}

func resolveImageParams() map[string]string {
	params := map[string]string{}
	for paramKey, envVar := range imagesMap {
		if value := os.Getenv(envVar); value != "" {
			params[paramKey] = value
		}
	}
	return params
}

func writeParamsEnv(manifestPath string, params map[string]string) error {
	keys := make([]string, 0, len(params))
	for k := range params {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	var sb strings.Builder
	for _, k := range keys {
		sb.WriteString(k)
		sb.WriteString("=")
		sb.WriteString(params[k])
		sb.WriteString("\n")
	}
	return os.WriteFile(filepath.Join(manifestPath, "params.env"), []byte(sb.String()), 0600)
}
