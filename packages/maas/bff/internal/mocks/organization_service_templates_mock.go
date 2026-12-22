package mocks

import "github.com/opendatahub-io/maas-library/bff/internal/models"

// MockOrganization is the organization of every caller.
const MockOrganization = "example-organization"

// GetMockOrganizationServiceTemplateAccess returns what the mock organization has at the start, by
// tenant name and service template ID. A template that is not listed was never enabled.
// The Enabled entries of the default tenant are also in the fake MaaS API's subscriptions-list.json.
func GetMockOrganizationServiceTemplateAccess() map[string]map[string]models.OrganizationServiceTemplateAccess {
	return map[string]map[string]models.OrganizationServiceTemplateAccess{
		MockDefaultTenant: {
			"premium-granite-3-8b": {
				Status:           models.ServiceTemplateEnabled,
				Groups:           []string{"data-science", "ml-engineers"},
				SubscriptionName: MockOrganization + "-premium-granite-3-8b",
			},
			"standard-flan-t5-small": {
				Status:           models.ServiceTemplatePending,
				StatusReason:     "The subscription is being created",
				Groups:           []string{"data-science"},
				SubscriptionName: MockOrganization + "-standard-flan-t5-small",
			},
			"batch-gemma-7b": {
				Status:           models.ServiceTemplateEnabled,
				StatusReason:     "The inference priority could not be applied",
				Groups:           []string{"data-science"},
				SubscriptionName: MockOrganization + "-batch-gemma-7b",
			},
			"external-gpt-4o": {
				Status:           models.ServiceTemplateFailed,
				StatusReason:     "The model is no longer available",
				Groups:           []string{"app-developers"},
				SubscriptionName: MockOrganization + "-external-gpt-4o",
			},
		},
		MockSecondTenant: {
			"research-gemma-7b": {
				Status:           models.ServiceTemplateEnabled,
				Groups:           []string{"research"},
				SubscriptionName: MockOrganization + "-research-gemma-7b",
			},
		},
	}
}

// GetMockOrganizationSubscribedModels returns the models for which the mock organization has a
// subscription that does not come from a service template, by tenant name. These are the models of
// the other subscriptions with organization groups in the fake MaaS API's subscriptions-list.json.
func GetMockOrganizationSubscribedModels() map[string][]models.ModelRef {
	return map[string][]models.ModelRef{
		MockDefaultTenant: {
			{Name: "granite-3-8b-instruct", Namespace: "maas-models"},
			{Name: "flan-t5-small", Namespace: "maas-models"},
			{Name: "llama-3-70b-instruct", Namespace: "maas-models"},
		},
	}
}
