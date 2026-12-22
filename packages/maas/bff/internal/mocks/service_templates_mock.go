package mocks

import (
	"time"

	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

const (
	// MockDefaultTenant is the tenant used when a request names none.
	MockDefaultTenant = "models-as-a-service"
	// MockSecondTenant has other service templates than the default tenant.
	MockSecondTenant = "research-tenant"
	// MockForbiddenTenant refuses every service template call.
	MockForbiddenTenant = "restricted-tenant"
	// MockServiceTemplateLastVersion is the highest ResourceVersion in GetMockServiceTemplates.
	MockServiceTemplateLastVersion = 4
)

// GetMockServiceTemplates returns the initial service templates by tenant name.
// The models are the ones from GetMockMaaSModelRefSummaries.
func GetMockServiceTemplates() map[string][]models.ServiceTemplate {
	return map[string][]models.ServiceTemplate{
		MockDefaultTenant: {
			{
				ID:          "premium-granite-3-8b",
				DisplayName: "Granite Premium",
				Description: "High token limit and high priority for production workloads.",
				Models: []models.ServiceTemplateModel{{
					Name:            "granite-3-8b-instruct",
					Namespace:       "maas-models",
					DisplayName:     "Granite 3 8B Instruct",
					Kind:            "LLMInferenceService",
					TokenRateLimits: []models.TokenRateLimit{{Limit: 1000000, Window: "1h"}},
				}},
				InferencePriority:        int32Ptr(10),
				ResourceVersion:          "1",
				CreatedAt:                time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC),
				UpdatedAt:                time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC),
				EnabledOrganizationCount: 3,
			},
			{
				ID:          "standard-flan-t5-small",
				DisplayName: "Flan T5 Standard",
				Description: "Moderate token limits for everyday use.",
				Models: []models.ServiceTemplateModel{{
					Name:            "flan-t5-small",
					Namespace:       "maas-models",
					DisplayName:     "Flan T5 Small",
					Kind:            "LLMInferenceService",
					TokenRateLimits: []models.TokenRateLimit{{Limit: 10000, Window: "1m"}, {Limit: 500000, Window: "24h"}},
				}},
				ResourceVersion:          "4",
				CreatedAt:                time.Date(2026, 12, 2, 9, 30, 0, 0, time.UTC),
				UpdatedAt:                time.Date(2026, 12, 9, 14, 15, 0, 0, time.UTC),
				EnabledOrganizationCount: 1,
			},
			{
				ID:          "unlimited-llama-3-70b",
				DisplayName: "Llama 3 Unlimited",
				Description: "No token limit.",
				Models: []models.ServiceTemplateModel{{
					Name:        "llama-3-70b-instruct",
					Namespace:   "maas-models",
					DisplayName: "Llama 3 70B Instruct",
					Kind:        "LLMInferenceService",
					Unlimited:   true,
				}},
				ResourceVersion: "1",
				CreatedAt:       time.Date(2026, 12, 3, 11, 0, 0, 0, time.UTC),
				UpdatedAt:       time.Date(2026, 12, 3, 11, 0, 0, 0, time.UTC),
			},
			{
				ID:          "external-gpt-4o",
				DisplayName: "GPT-4o External",
				Description: "External model with a daily token limit.",
				Models: []models.ServiceTemplateModel{{
					Name:            "gpt-4o-external",
					Namespace:       "maas-models",
					DisplayName:     "GPT-4o External",
					Kind:            "ExternalModel",
					TokenRateLimits: []models.TokenRateLimit{{Limit: 50000, Window: "24h"}},
				}},
				ResourceVersion:          "2",
				CreatedAt:                time.Date(2026, 12, 4, 8, 0, 0, 0, time.UTC),
				UpdatedAt:                time.Date(2026, 12, 5, 8, 0, 0, 0, time.UTC),
				EnabledOrganizationCount: 1,
			},
			{
				ID:          "batch-gemma-7b",
				DisplayName: "Gemma Batch",
				Description: "Low priority for batch jobs.",
				Models: []models.ServiceTemplateModel{{
					Name:            "gemma-7b-it",
					Namespace:       "maas-models",
					DisplayName:     "Gemma 7B IT",
					Kind:            "LLMInferenceService",
					TokenRateLimits: []models.TokenRateLimit{{Limit: 2000000, Window: "24h"}},
				}},
				InferencePriority:        int32Ptr(-10),
				ResourceVersion:          "1",
				CreatedAt:                time.Date(2026, 12, 6, 15, 0, 0, 0, time.UTC),
				UpdatedAt:                time.Date(2026, 12, 6, 15, 0, 0, 0, time.UTC),
				EnabledOrganizationCount: 2,
			},
		},
		MockSecondTenant: {
			{
				ID:          "research-gemma-7b",
				DisplayName: "Gemma Research",
				Description: "Small token limit for experiments.",
				Models: []models.ServiceTemplateModel{{
					Name:            "gemma-7b-it",
					Namespace:       "maas-models",
					DisplayName:     "Gemma 7B IT",
					Kind:            "LLMInferenceService",
					TokenRateLimits: []models.TokenRateLimit{{Limit: 20000, Window: "1h"}},
				}},
				InferencePriority:        int32Ptr(-5),
				ResourceVersion:          "1",
				CreatedAt:                time.Date(2026, 12, 7, 13, 0, 0, 0, time.UTC),
				UpdatedAt:                time.Date(2026, 12, 7, 13, 0, 0, 0, time.UTC),
				EnabledOrganizationCount: 2,
			},
			{
				ID:          "research-flan-t5-small",
				DisplayName: "Flan T5 Research",
				Models: []models.ServiceTemplateModel{{
					Name:        "flan-t5-small",
					Namespace:   "maas-models",
					DisplayName: "Flan T5 Small",
					Kind:        "LLMInferenceService",
					Unlimited:   true,
				}},
				ResourceVersion: "1",
				CreatedAt:       time.Date(2026, 12, 8, 13, 0, 0, 0, time.UTC),
				UpdatedAt:       time.Date(2026, 12, 8, 13, 0, 0, 0, time.UTC),
			},
		},
	}
}
