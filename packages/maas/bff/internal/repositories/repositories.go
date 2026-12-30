package repositories

import (
	"context"
	"log/slog"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

// SubscriptionsRepositoryInterface defines the contract for subscription operations.
type SubscriptionsRepositoryInterface interface {
	ListSubscriptions(ctx context.Context) ([]models.MaaSSubscription, error)
	GetSubscription(ctx context.Context, name string) (*models.MaaSSubscription, error)
	CreateSubscription(ctx context.Context, request models.CreateSubscriptionRequest) (*models.CreateSubscriptionResponse, error)
	UpdateSubscription(ctx context.Context, name string, request models.UpdateSubscriptionRequest) (*models.CreateSubscriptionResponse, error)
	DeleteSubscription(ctx context.Context, name string) error
	ListGroups(ctx context.Context) ([]string, error)
	GetAuthPoliciesForSubscription(ctx context.Context, subscriptionName string) ([]models.MaaSAuthPolicy, error)
	GetModelRefSummaries(ctx context.Context, refs []models.ModelSubscriptionRef) ([]models.MaaSModelRefSummary, error)
}

// PoliciesRepositoryInterface defines the contract for policy operations.
type PoliciesRepositoryInterface interface {
	ListPolicies(ctx context.Context) ([]models.MaaSAuthPolicy, error)
	GetPolicy(ctx context.Context, name string) (*models.MaaSAuthPolicy, error)
	CreatePolicy(ctx context.Context, request models.CreatePolicyRequest) (*models.MaaSAuthPolicy, error)
	UpdatePolicy(ctx context.Context, name string, request models.UpdatePolicyRequest) (*models.MaaSAuthPolicy, error)
	DeletePolicy(ctx context.Context, name string) error
}

// MaaSModelRefsRepositoryInterface defines the contract for MaaSModelRef operations.
type MaaSModelRefsRepositoryInterface interface {
	ListMaaSModelRefs(ctx context.Context) ([]models.MaaSModelRefSummary, error)
	CreateMaaSModelRef(ctx context.Context, request models.CreateMaaSModelRefRequest, dryRun bool) (*models.MaaSModelRefSummary, error)
	UpdateMaaSModelRef(ctx context.Context, namespace, name string, request models.UpdateMaaSModelRefRequest, dryRun bool) (*models.MaaSModelRefSummary, error)
	DeleteMaaSModelRef(ctx context.Context, namespace, name string, dryRun bool) error
}

// ExternalModelsRepositoryInterface defines the contract for ExternalModel operations.
type ExternalModelsRepositoryInterface interface {
	ListExternalModels(ctx context.Context, namespace string) ([]models.ExternalModelSummary, error)
	CreateExternalModel(ctx context.Context, request models.CreateExternalModelRequest) (*models.ExternalModelSummary, error)
	UpdateExternalModel(ctx context.Context, namespace, name string, request models.UpdateExternalModelRequest) (*models.ExternalModelSummary, error)
	DeleteExternalModel(ctx context.Context, namespace, name string) error
}

// ExternalProvidersRepositoryInterface defines the contract for ExternalProvider operations.
type ExternalProvidersRepositoryInterface interface {
	ListExternalProviders(ctx context.Context, namespace string) ([]models.ExternalProviderSummary, error)
	CreateExternalProvider(ctx context.Context, request models.CreateExternalProviderRequest) (*models.ExternalProviderSummary, error)
	UpdateExternalProvider(ctx context.Context, namespace, name string, request models.UpdateExternalProviderRequest) (*models.ExternalProviderSummary, error)
	DeleteExternalProvider(ctx context.Context, namespace, name string) error
}

// SecretsRepositoryInterface defines the contract for Secret operations.
type SecretsRepositoryInterface interface {
	ListSecrets(ctx context.Context, namespace string) ([]models.SecretSummary, error)
	CreateSecret(ctx context.Context, request models.CreateSecretRequest) (*models.CreateSecretResponse, error)
}

// ServiceTemplatesRepositoryInterface defines the contract for service template operations.
type ServiceTemplatesRepositoryInterface interface {
	ListServiceTemplates(ctx context.Context, tenant string) ([]models.ServiceTemplate, error)
	GetServiceTemplate(ctx context.Context, tenant, id string) (*models.ServiceTemplate, error)
	CreateServiceTemplate(ctx context.Context, tenant string, request models.CreateServiceTemplateRequest) (*models.ServiceTemplate, error)
	UpdateServiceTemplate(ctx context.Context, tenant, id string, request models.UpdateServiceTemplateRequest) (*models.ServiceTemplate, error)
	DeleteServiceTemplate(ctx context.Context, tenant, id string) error

	// The calls below work on the caller's organization.
	ListOrganizationServiceTemplates(ctx context.Context, tenant string) ([]models.OrganizationServiceTemplate, error)
	EnableServiceTemplate(ctx context.Context, tenant, id string, groups []string) (*models.OrganizationServiceTemplate, error)
	UpdateServiceTemplateGroups(ctx context.Context, tenant, id string, groups []string) (*models.OrganizationServiceTemplate, error)
	DisableServiceTemplate(ctx context.Context, tenant, id string) (*models.OrganizationServiceTemplate, error)
}

type UsageDashboardsRepositoryInterface interface {
	List(ctx context.Context, whoAmI *models.MaaSWhoAmI) ([]map[string]any, error)
}

// Repositories struct is a single convenient container to hold and represent all our repositories.
type Repositories struct {
	HealthCheck       *HealthCheckRepository
	User              *UserRepository
	Namespace         *NamespaceRepository
	APIKeys           *APIKeysRepository
	Models            *ModelsRepository
	Subscriptions     SubscriptionsRepositoryInterface
	Policies          PoliciesRepositoryInterface
	MaaSModelRefs     MaaSModelRefsRepositoryInterface
	ExternalModels    ExternalModelsRepositoryInterface
	ExternalProviders ExternalProvidersRepositoryInterface
	Secrets           SecretsRepositoryInterface
	UsageDashboards   UsageDashboardsRepositoryInterface
	Yaml              YamlRepositoryInterface
	AITenants         *AITenantsRepository
	// ServiceTemplates is nil outside the mock HTTP mode.
	ServiceTemplates ServiceTemplatesRepositoryInterface
}

func NewRepositories(
	logger *slog.Logger,
	k8sFactory kubernetes.KubernetesClientFactory,
	config config.EnvConfig,
	subscriptions SubscriptionsRepositoryInterface,
	policies PoliciesRepositoryInterface,
	maasModelRefs MaaSModelRefsRepositoryInterface,
	externalModels ExternalModelsRepositoryInterface,
	externalProviders ExternalProvidersRepositoryInterface,
	secrets SecretsRepositoryInterface,
	yamlRepo YamlRepositoryInterface,
) (*Repositories, error) {
	apiKeysRepo, err := NewAPIKeysRepository(logger, config.MaasApiUrl)
	if err != nil {
		return nil, err
	}

	modelsRepo, err := NewModelsRepository(logger, config.MaasApiUrl)
	if err != nil {
		return nil, err
	}

	var serviceTemplates ServiceTemplatesRepositoryInterface
	if config.MockHTTPClient {
		serviceTemplates = NewMockServiceTemplatesRepository(logger, maasModelRefs)
	}

	return &Repositories{
		HealthCheck:       NewHealthCheckRepository(),
		User:              NewUserRepository(),
		Namespace:         NewNamespaceRepository(),
		APIKeys:           apiKeysRepo,
		Models:            modelsRepo,
		Subscriptions:     subscriptions,
		Policies:          policies,
		MaaSModelRefs:     maasModelRefs,
		ExternalModels:    externalModels,
		ExternalProviders: externalProviders,
		Secrets:           secrets,
		UsageDashboards:   NewUsageDashboardsRepository(logger, config.PersesNamespace, config.MockK8Client),
		Yaml:              yamlRepo,
		AITenants:         NewAITenantsRepository(config.AITenantNamespace, newServiceAccountClient),
		ServiceTemplates:  serviceTemplates,
	}, nil
}
