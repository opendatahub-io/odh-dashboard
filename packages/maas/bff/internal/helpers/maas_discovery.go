package helper

import (
	"context"
	"crypto/x509"
	"fmt"
	"log/slog"
	"net/url"
	"strings"
	"time"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas/tenantdiscovery"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/client-go/dynamic"
	clientRest "k8s.io/client-go/rest"
)

const (
	maasAPIServiceName     = "maas-api"
	maasAPIServicePort     = 8443
	maasDefaultGatewayName = "maas-default-gateway"

	// Bound for a single discovery attempt (DSC lookup + /v1/tenants HTTP).
	MaasDiscoveryAttemptTimeout = 15 * time.Second

	// OdhPlatformType values mirrored from the dashboard backend (status.release.name).
	releaseOpenDataHub      = "Open Data Hub"
	releaseSelfManagedRHOAI = "OpenShift AI Self-Managed"
	releaseManagedRHOAI     = "OpenShift AI Cloud Service"

	infraNamespaceODH   = "odh-ai-gateway-infra"
	infraNamespaceRHOAI = "redhat-ai-gateway-infra"
)

// InfraNamespaceFromReleaseName maps DSC status.release.name to the maas-api infra namespace.
// The bool is false when the release name is unrecognized.
func InfraNamespaceFromReleaseName(releaseName string) (string, bool) {
	switch strings.TrimSpace(releaseName) {
	case releaseSelfManagedRHOAI, releaseManagedRHOAI:
		return infraNamespaceRHOAI, true
	case releaseOpenDataHub:
		return infraNamespaceODH, true
	default:
		return "", false
	}
}

// FetchDSCReleaseName lists DataScienceClusters (cluster-scoped), takes the first item,
// and returns status.release.name.
func FetchDSCReleaseName(ctx context.Context, client dynamic.Interface) (string, error) {
	list, err := client.Resource(constants.DataScienceClusterGvr).List(ctx, metav1.ListOptions{})
	if err != nil {
		return "", fmt.Errorf("list DataScienceClusters: %w", err)
	}
	if len(list.Items) == 0 {
		return "", fmt.Errorf("no DataScienceCluster found")
	}

	name, found, err := unstructured.NestedString(list.Items[0].Object, "status", "release", "name")
	if err != nil {
		return "", fmt.Errorf("read status.release.name: %w", err)
	}
	if !found || strings.TrimSpace(name) == "" {
		return "", fmt.Errorf("DataScienceCluster has empty status.release.name")
	}
	return name, nil
}

// ResolveMaasApiNamespace resolves the maas-api infrastructure namespace.
// Order: cfg.MaasApiNamespace override, DSC status.release.name, then infraNamespaceRHOAI.
func ResolveMaasApiNamespace(ctx context.Context, cfg config.EnvConfig, logger *slog.Logger, dynClient dynamic.Interface) string {
	if cfg.MaasApiNamespace != "" {
		return cfg.MaasApiNamespace
	}

	if dynClient != nil {
		releaseName, err := FetchDSCReleaseName(ctx, dynClient)
		if err != nil {
			logger.Warn("Failed to read DSC product type for maas-api namespace; falling back to RHOAI infra namespace",
				"error", err,
				"namespace", infraNamespaceRHOAI)
		} else if ns, ok := InfraNamespaceFromReleaseName(releaseName); ok {
			logger.Info("Resolved maas-api namespace from DSC release",
				"release", releaseName,
				"namespace", ns)
			return ns
		} else {
			logger.Warn("Unrecognized DSC release.name; falling back to RHOAI infra namespace",
				"release", releaseName,
				"namespace", infraNamespaceRHOAI)
		}
	} else {
		logger.Warn("No dynamic client for DSC product type; falling back to RHOAI infra namespace",
			"namespace", infraNamespaceRHOAI)
	}

	return infraNamespaceRHOAI
}

// ResolveMaasApiInternalURL builds the internal maas-api Service base URL for /v1/tenants discovery.
func ResolveMaasApiInternalURL(cfg config.EnvConfig) (string, error) {
	if cfg.MaasApiInternalUrl != "" {
		return strings.TrimSuffix(cfg.MaasApiInternalUrl, "/"), nil
	}

	namespace := strings.TrimSpace(cfg.MaasApiNamespace)
	if namespace == "" {
		return "", fmt.Errorf("maas-api namespace is empty; set MAAS_API_NAMESPACE or MAAS_API_INTERNAL_URL")
	}

	return fmt.Sprintf("https://%s.%s.svc.cluster.local:%d", maasAPIServiceName, namespace, maasAPIServicePort), nil
}

// NewTenantDiscoveryClient creates the tenant discovery client used to proxy
// caller-token tenant-list requests. It resolves the maas-api namespace using
// the same rules as MaaS API URL discovery.
func NewTenantDiscoveryClient(ctx context.Context, cfg config.EnvConfig, logger *slog.Logger, rootCAs *x509.CertPool) (tenantdiscovery.APIClient, error) {
	if cfg.MaasApiInternalUrl == "" && cfg.MaasApiNamespace == "" && cfg.MaasApiUrl != "" {
		return tenantdiscovery.NewMaasTenantDiscoveryAPIClient(cfg.MaasApiUrl, rootCAs, cfg.DevMode && cfg.InsecureSkipVerify)
	}

	if cfg.MaasApiInternalUrl == "" && cfg.MaasApiNamespace == "" {
		restCfg, err := clientRest.InClusterConfig()
		if err != nil {
			return nil, fmt.Errorf("load in-cluster config for maas-api namespace resolution: %w", err)
		}

		dynClient, dynErr := dynamic.NewForConfig(restCfg)
		if dynErr != nil {
			logger.Warn("Failed to create dynamic client for DSC product type; falling back to RHOAI infra namespace",
				"error", dynErr,
				"namespace", infraNamespaceRHOAI)
			cfg.MaasApiNamespace = ResolveMaasApiNamespace(ctx, cfg, logger, nil)
		} else {
			cfg.MaasApiNamespace = ResolveMaasApiNamespace(ctx, cfg, logger, dynClient)
		}
	}

	internalURL, err := ResolveMaasApiInternalURL(cfg)
	if err != nil {
		return nil, err
	}

	return tenantdiscovery.NewMaasTenantDiscoveryAPIClient(internalURL, rootCAs, cfg.DevMode && cfg.InsecureSkipVerify)
}

// NewTenantDiscoveryCacheClient creates the internal client used by the
// service-account-backed tenant cache. In production it never falls back to the
// externally reachable MAAS_API_URL; development mode preserves that override so
// the cache can be exercised against a locally selected gateway.
func NewTenantDiscoveryCacheClient(ctx context.Context, cfg config.EnvConfig, logger *slog.Logger, rootCAs *x509.CertPool) (tenantdiscovery.APIClient, error) {
	if cfg.DevMode && cfg.MaasApiInternalUrl == "" && cfg.MaasApiNamespace == "" && cfg.MaasApiUrl != "" {
		return NewTenantDiscoveryClient(ctx, cfg, logger, rootCAs)
	}
	cacheConfig := cfg
	cacheConfig.MaasApiUrl = ""
	return NewTenantDiscoveryClient(ctx, cacheConfig, logger, rootCAs)
}

// DiscoverMaasApiURL calls GET /v1/tenants on the internal maas-api Service. It returns
// the external gateway URL for passthrough calls and the internal URL used for
// caller-token tenant discovery.
func DiscoverMaasApiURL(ctx context.Context, cfg config.EnvConfig, logger *slog.Logger, rootCAs *x509.CertPool) (MaasApiDiscoveryResult, error) {
	restCfg, err := clientRest.InClusterConfig()
	if err != nil {
		return MaasApiDiscoveryResult{}, fmt.Errorf("load in-cluster config for maas-api tenant discovery: %w", err)
	}
	if restCfg.BearerToken == "" {
		return MaasApiDiscoveryResult{}, fmt.Errorf("in-cluster config has no bearer token for maas-api tenant discovery")
	}

	// When internal URL/namespace are not overridden, resolve infra NS from DSC product type.
	if cfg.MaasApiInternalUrl == "" && cfg.MaasApiNamespace == "" {
		dynClient, dynErr := dynamic.NewForConfig(restCfg)
		if dynErr != nil {
			logger.Warn("Failed to create dynamic client for DSC product type; falling back to RHOAI infra namespace",
				"error", dynErr,
				"namespace", infraNamespaceRHOAI)
			cfg.MaasApiNamespace = ResolveMaasApiNamespace(ctx, cfg, logger, nil)
		} else {
			cfg.MaasApiNamespace = ResolveMaasApiNamespace(ctx, cfg, logger, dynClient)
		}
	}

	return discoverMaasApiURLWithToken(ctx, cfg, logger, rootCAs, restCfg.BearerToken)
}

// InClusterBearerToken returns the current dashboard service-account token.
func InClusterBearerToken() (string, error) {
	restCfg, err := clientRest.InClusterConfig()
	if err != nil {
		return "", fmt.Errorf("load in-cluster config for tenant discovery cache: %w", err)
	}
	if restCfg.BearerToken == "" {
		return "", fmt.Errorf("in-cluster config has no bearer token for tenant discovery cache")
	}
	return restCfg.BearerToken, nil
}

// TenantDiscoveryBearerToken returns the dashboard service-account token in
// production. Development mode may use the current kubeconfig token so the
// shared cache can be exercised from a locally running BFF.
func TenantDiscoveryBearerToken(devMode bool) (string, error) {
	bearerToken, inClusterErr := InClusterBearerToken()
	if inClusterErr == nil {
		return bearerToken, nil
	}
	if !devMode {
		return "", inClusterErr
	}

	kubeconfig, err := GetKubeconfig()
	if err != nil {
		return "", fmt.Errorf("load local kubeconfig for tenant discovery cache: %w", err)
	}
	if strings.TrimSpace(kubeconfig.BearerToken) == "" {
		return "", fmt.Errorf("local kubeconfig has no bearer token for tenant discovery cache")
	}

	return kubeconfig.BearerToken, nil
}

// discoverMaasApiURLWithToken performs /v1/tenants discovery using an explicit bearer token.
// Separated from DiscoverMaasApiURL so unit tests can exercise the HTTP path without in-cluster config.
func discoverMaasApiURLWithToken(ctx context.Context, cfg config.EnvConfig, logger *slog.Logger, rootCAs *x509.CertPool, bearerToken string) (MaasApiDiscoveryResult, error) {
	internalURL, err := ResolveMaasApiInternalURL(cfg)
	if err != nil {
		return MaasApiDiscoveryResult{}, err
	}
	discoveryResult := MaasApiDiscoveryResult{TenantDiscoveryURL: internalURL}

	tenantClient, err := tenantdiscovery.NewMaasTenantDiscoveryAPIClient(internalURL, rootCAs, cfg.DevMode && cfg.InsecureSkipVerify)
	if err != nil {
		return MaasApiDiscoveryResult{}, err
	}

	logger.Info("Discovering MaaS API URL via /v1/tenants", "internalURL", internalURL)

	tenantsResp, err := tenantClient.GetTenants(ctx, bearerToken)
	if err != nil {
		return discoveryResult, err
	}

	tenant, maasApiURL, err := MaasApiURLFromTenantsResponse(models.TenantsResponse{Tenants: tenantsResp.Tenants})
	if err != nil {
		return discoveryResult, err
	}

	logger.Info("Discovered MaaS API URL from /v1/tenants",
		"tenant", tenant.Name,
		"gateway", tenant.Gateway.Name,
		"url", maasApiURL)

	discoveryResult.MaasApiURL = maasApiURL
	discoveryResult.Tenants = tenantsResp.Tenants
	return discoveryResult, nil
}

// MaasApiURLFromTenantsResponse finds the maas-default-gateway tenant and builds the passthrough MaaS API base URL.
func MaasApiURLFromTenantsResponse(resp models.TenantsResponse) (models.TenantInfo, string, error) {
	if len(resp.Tenants) == 0 {
		return models.TenantInfo{}, "", fmt.Errorf("maas-api /v1/tenants returned no tenants")
	}

	var matched *models.TenantInfo
	for i := range resp.Tenants {
		if resp.Tenants[i].Gateway.Name == maasDefaultGatewayName {
			matched = &resp.Tenants[i]
			break
		}
	}
	if matched == nil {
		return models.TenantInfo{}, "", fmt.Errorf("maas-api /v1/tenants returned no tenant with gateway %q", maasDefaultGatewayName)
	}

	externalURL := strings.TrimSpace(matched.Gateway.ExternalURL)
	if externalURL == "" {
		return models.TenantInfo{}, "", fmt.Errorf("maas-api /v1/tenants returned empty gateway.externalUrl for %q", maasDefaultGatewayName)
	}

	maasApiURL, err := url.JoinPath(externalURL, "maas-api")
	if err != nil {
		return models.TenantInfo{}, "", fmt.Errorf("build MaaS API URL from externalUrl %q: %w", externalURL, err)
	}

	return *matched, maasApiURL, nil
}
