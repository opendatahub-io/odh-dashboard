package repositories

import (
	"context"
	"fmt"

	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
)

const (
	ModelCatalogServiceName      = "model-catalog"
	ModelCatalogAPIPath          = "/api/model_catalog/v1alpha1"
	ModelCatalogV1APIPath        = "/api/model_catalog/v1"
	McpCatalogAPIPath            = "/api/mcp_catalog/v1alpha1"
	AgentCatalogAPIPath          = "/api/agent_catalog/v1alpha1"
	ServingRuntimeCatalogAPIPath = "/api/serving_runtime_catalog/v1"
)

type ModelCatalogRepository struct {
}

func NewCatalogRepository() *ModelCatalogRepository {
	return &ModelCatalogRepository{}
}

func (m *ModelCatalogRepository) GetModelCatalog(sessionCtx context.Context, client k8s.KubernetesClientInterface, namespace string) (models.ModelCatalogModel, error) {

	s, err := client.GetServiceDetailsByName(sessionCtx, namespace, ModelCatalogServiceName, k8s.ComponentLabelValueCatalog)
	if err != nil {
		return models.ModelCatalogModel{}, fmt.Errorf("error fetching model catalog: %w", err)
	}

	// Resolve the catalog via its in-cluster service DNS name rather than s.ClusterIP
	// or s.ExternalAddressRest. Routing through the external address can hairpin
	// through an external NLB and be silently dropped on some platforms (e.g. ROSA
	// HCP), so those fields are intentionally not used for ServerAddress
	// (RHOAIENG-101859). Fall back to a namespace-scoped .svc name for older clients
	// that do not populate ServiceDNSName.
	//
	// ExternalServerAddress is kept for cluster-backed Cypress, which runs this BFF
	// outside the cluster. SelectCatalogBaseURL is the only caller that may use it.
	serviceHost := s.ServiceDNSName
	if serviceHost == "" {
		serviceHost = fmt.Sprintf("%s.%s.svc", ModelCatalogServiceName, namespace)
	}
	modelCatalog := models.ModelCatalogModel{
		Name:                  s.Name,
		Description:           s.Description,
		DisplayName:           s.DisplayName,
		ServerAddress:         m.ResolveServerAddress(serviceHost, s.HTTPPort, s.IsHTTPS, ModelCatalogAPIPath),
		ExternalServerAddress: m.ResolveExternalServerAddress(s.ExternalAddressRest, s.IsHTTPS, ModelCatalogAPIPath),
		IsHTTPS:               s.IsHTTPS,
	}
	return modelCatalog, nil
}

// ResolveExternalServerAddress builds the route URL used by an off-cluster BFF.
// An empty annotation returns an empty string so callers stay on service DNS.
func (m *ModelCatalogRepository) ResolveExternalServerAddress(externalAddressRest string, isHTTPS bool, apiPath string) string {
	if externalAddressRest == "" {
		return ""
	}
	protocol := "http"
	if isHTTPS {
		protocol = "https"
	}
	return fmt.Sprintf("%s://%s%s", protocol, externalAddressRest, apiPath)
}

// SelectCatalogBaseURL picks an address this BFF process can actually reach.
// In-cluster processes use service DNS. A local dev BFF uses the port-forward.
// Cluster-backed Cypress sets e2eUseProxy and has no port-forward, so it uses
// the external route, which the runner proxy can reach.
func SelectCatalogBaseURL(devMode, e2eUseProxy bool, inClusterAddress, externalAddress, localhostAddress string) string {
	if devMode && e2eUseProxy && externalAddress != "" {
		return externalAddress
	}
	if devMode {
		return localhostAddress
	}
	return inClusterAddress
}

func (m *ModelCatalogRepository) ResolveServerAddress(host string, port int32, isHTTPS bool, apiPath string) string {
	protocol := "http"
	if isHTTPS {
		protocol = "https"
	}
	return fmt.Sprintf("%s://%s:%d%s", protocol, host, port, apiPath)
}
