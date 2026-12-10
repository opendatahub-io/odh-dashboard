package repositories

import (
	"context"

	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

type modelCatalogKubernetesClient struct {
	k8s.KubernetesClientInterface
	serviceDetails k8s.ServiceDetails
}

func (client *modelCatalogKubernetesClient) GetServiceDetailsByName(sessionCtx context.Context, namespace string, serviceName string, serviceType string) (k8s.ServiceDetails, error) {
	return client.serviceDetails, nil
}

var _ = Describe("ModelCatalogRepository", func() {
	It("ignores ExternalAddressRest in favour of the in-cluster service DNS name", func() {
		client := &modelCatalogKubernetesClient{
			serviceDetails: k8s.ServiceDetails{
				Name:                "model-catalog",
				ClusterIP:           "10.0.0.15",
				ServiceDNSName:      "model-catalog.rhoai-model-registries.svc",
				HTTPPort:            8443,
				IsHTTPS:             true,
				ExternalAddressRest: "rh-ai.apps.example.com/catalog",
			},
		}

		modelCatalog, err := NewCatalogRepository().GetModelCatalog(ctx, client, "rhoai-model-registries")

		Expect(err).NotTo(HaveOccurred())
		Expect(modelCatalog.ServerAddress).To(Equal("https://model-catalog.rhoai-model-registries.svc:8443/api/model_catalog/v1alpha1"))
		Expect(modelCatalog.ExternalServerAddress).To(Equal("https://rh-ai.apps.example.com/catalog/api/model_catalog/v1alpha1"))
	})

	It("resolves all catalog API paths", func() {
		repository := NewCatalogRepository()

		Expect(repository.ResolveServerAddress("model-catalog.test.svc.cluster.local", 8443, true, ModelCatalogAPIPath)).
			To(Equal("https://model-catalog.test.svc.cluster.local:8443/api/model_catalog/v1alpha1"))
		Expect(repository.ResolveServerAddress("model-catalog.test.svc.cluster.local", 8443, true, McpCatalogAPIPath)).
			To(Equal("https://model-catalog.test.svc.cluster.local:8443/api/mcp_catalog/v1alpha1"))
		Expect(repository.ResolveServerAddress("model-catalog.test.svc.cluster.local", 8443, true, AgentCatalogAPIPath)).
			To(Equal("https://model-catalog.test.svc.cluster.local:8443/api/agent_catalog/v1alpha1"))
		Expect(repository.ResolveServerAddress("model-catalog.test.svc.cluster.local", 8443, true, ModelCatalogV1APIPath)).
			To(Equal("https://model-catalog.test.svc.cluster.local:8443/api/model_catalog/v1"))
		Expect(repository.ResolveServerAddress("model-catalog.test.svc.cluster.local", 8443, true, ServingRuntimeCatalogAPIPath)).
			To(Equal("https://model-catalog.test.svc.cluster.local:8443/api/serving_runtime_catalog/v1"))
	})

	It("falls back to the portable service DNS suffix", func() {
		client := &modelCatalogKubernetesClient{
			serviceDetails: k8s.ServiceDetails{
				Name:     "model-catalog",
				HTTPPort: 8443,
				IsHTTPS:  true,
			},
		}

		modelCatalog, err := NewCatalogRepository().GetModelCatalog(ctx, client, "rhoai-model-registries")

		Expect(err).NotTo(HaveOccurred())
		Expect(modelCatalog.ServerAddress).To(Equal("https://model-catalog.rhoai-model-registries.svc:8443/api/model_catalog/v1alpha1"))
		Expect(modelCatalog.ExternalServerAddress).To(BeEmpty())
	})
})

var _ = Describe("SelectCatalogBaseURL", func() {
	const (
		inCluster = "https://model-catalog.rhoai-model-registries.svc:8443/api/model_catalog/v1alpha1"
		external  = "https://rh-ai.apps.example.com/catalog/api/model_catalog/v1alpha1"
		localhost = "https://localhost:8086/api/model_catalog/v1alpha1"
	)

	It("keeps in-cluster DNS when the BFF is not in dev mode", func() {
		Expect(SelectCatalogBaseURL(false, true, inCluster, external, localhost)).To(Equal(inCluster))
	})

	It("uses the port-forward for local dev", func() {
		Expect(SelectCatalogBaseURL(true, false, inCluster, external, localhost)).To(Equal(localhost))
	})

	It("uses the external route for cluster-backed Cypress", func() {
		Expect(SelectCatalogBaseURL(true, true, inCluster, external, localhost)).To(Equal(external))
	})

	It("uses the port-forward when Cypress has no external route", func() {
		Expect(SelectCatalogBaseURL(true, true, inCluster, "", localhost)).To(Equal(localhost))
	})
})
