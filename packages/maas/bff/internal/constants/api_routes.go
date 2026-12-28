package constants

const (
	ApiPathPrefix = "/api/v1"

	// API Keys routes
	APIKeyCreatePath       = ApiPathPrefix + "/api-keys"
	APIKeySearchPath       = ApiPathPrefix + "/api-keys/search"
	APIKeyTenantSearchPath = ApiPathPrefix + "/api-keys/search/tenant"
	APIKeyBulkRevokePath   = ApiPathPrefix + "/api-keys/bulk-revoke"
	APIKeyByIDPath         = ApiPathPrefix + "/api-keys/:id"
	// APIKeyConfigPath is a sibling of /api-keys (not /api-keys/config) so it does not
	// conflict with httprouter's GET /api-keys/:id registration.
	APIKeyConfigPath = ApiPathPrefix + "/api-keys-config"

	// Access review
	IsMaasAdminPath     = ApiPathPrefix + "/is-maas-admin"
	WhoAmIPath          = ApiPathPrefix + "/whoami"
	UsageDashboardsPath = ApiPathPrefix + "/usage-dashboards"

	// Gateway discovery
	MaaSGatewayURLPath = ApiPathPrefix + "/gateway-url"
	GatewayListPath    = ApiPathPrefix + "/gateways"
	TenantsPath        = ApiPathPrefix + "/tenants"

	// Subscriptions passthrough (maas-api /v1/subscriptions)
	SubscriptionsPassthroughPath    = ApiPathPrefix + "/subscriptions"
	SubscriptionByIDPassthroughPath = ApiPathPrefix + "/subscriptions/:id"

	// Subscription routes
	SubscriptionListPath      = ApiPathPrefix + "/all-subscriptions"
	AdminSubscriptionListPath = ApiPathPrefix + "/admin-subscriptions"
	SubscriptionInfoPath      = ApiPathPrefix + "/subscription-info/:name"
	SubscriptionCreatePath    = ApiPathPrefix + "/new-subscription"
	SubscriptionUpdatePath    = ApiPathPrefix + "/update-subscription/:name"
	SubscriptionDeletePath    = ApiPathPrefix + "/subscription/:name"

	// Policy routes
	PolicyListPath   = ApiPathPrefix + "/all-policies"
	PolicyViewPath   = ApiPathPrefix + "/view-policy/:name"
	PolicyCreatePath = ApiPathPrefix + "/new-policy"
	PolicyUpdatePath = ApiPathPrefix + "/update-policy/:name"
	PolicyDeletePath = ApiPathPrefix + "/delete-policy/:name"

	// MaaSModelRef routes
	MaaSModelRefListPath   = ApiPathPrefix + "/all-maas-models"
	MaaSModelRefCreatePath = ApiPathPrefix + "/maasmodel"
	MaaSModelRefUpdatePath = ApiPathPrefix + "/maasmodel/:namespace/:name"
	MaaSModelRefDeletePath = ApiPathPrefix + "/maasmodel/:namespace/:name"

	// Groups
	GroupsListPath = ApiPathPrefix + "/all-groups"

	// YAML export
	YamlPath = ApiPathPrefix + "/yaml"

	// ExternalModel routes
	ExternalModelListPath   = ApiPathPrefix + "/externalmodel"
	ExternalModelCreatePath = ApiPathPrefix + "/externalmodel"
	ExternalModelUpdatePath = ApiPathPrefix + "/externalmodel/:namespace/:name"
	ExternalModelDeletePath = ApiPathPrefix + "/externalmodel/:namespace/:name"

	// ExternalProvider routes
	ExternalProviderListPath   = ApiPathPrefix + "/externalprovider"
	ExternalProviderCreatePath = ApiPathPrefix + "/externalprovider"
	ExternalProviderUpdatePath = ApiPathPrefix + "/externalprovider/:namespace/:name"
	ExternalProviderDeletePath = ApiPathPrefix + "/externalprovider/:namespace/:name"

	// Secret routes
	SecretListPath   = ApiPathPrefix + "/secrets"
	SecretCreatePath = ApiPathPrefix + "/secrets"

	// Service template routes (mock HTTP mode only)
	ServiceTemplateListPath   = ApiPathPrefix + "/service-templates"
	ServiceTemplateGetPath    = ApiPathPrefix + "/service-templates/:id"
	ServiceTemplateCreatePath = ApiPathPrefix + "/service-templates"
	ServiceTemplateUpdatePath = ApiPathPrefix + "/service-templates/:id"
	ServiceTemplateDeletePath = ApiPathPrefix + "/service-templates/:id"

	// Service template routes for the organization admin (mock HTTP mode only)
	OrganizationServiceTemplateListPath    = ApiPathPrefix + "/organization-service-templates"
	OrganizationServiceTemplateEnablePath  = ApiPathPrefix + "/organization-service-templates/:id/enable"
	OrganizationServiceTemplateGroupsPath  = ApiPathPrefix + "/organization-service-templates/:id/groups"
	OrganizationServiceTemplateDisablePath = ApiPathPrefix + "/organization-service-templates/:id/disable"
)
