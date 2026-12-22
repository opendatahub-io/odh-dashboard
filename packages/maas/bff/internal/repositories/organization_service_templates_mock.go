package repositories

import (
	"context"
	"fmt"
	"log/slog"
	"slices"

	"github.com/opendatahub-io/maas-library/bff/internal/mocks"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

// mockTemplateAccess is what the mock organization has for one service template.
type mockTemplateAccess struct {
	models.OrganizationServiceTemplateAccess
	// nextStatus is the status from the next list on. It is empty when no change is under way.
	nextStatus models.ServiceTemplateStatus
}

func newMockTemplateAccess() map[string]map[string]mockTemplateAccess {
	result := map[string]map[string]mockTemplateAccess{}
	for tenant := range mocks.GetMockServiceTemplates() {
		result[tenant] = map[string]mockTemplateAccess{}
	}
	for tenant, byID := range mocks.GetMockOrganizationServiceTemplateAccess() {
		for id, access := range byID {
			result[tenant][id] = mockTemplateAccess{OrganizationServiceTemplateAccess: access}
		}
	}
	return result
}

func (r *MockServiceTemplatesRepository) ListOrganizationServiceTemplates(_ context.Context, tenant string) ([]models.OrganizationServiceTemplate, error) {
	r.logger.Debug("Listing organization service templates (mock)", slog.String("tenant", tenant))
	r.mu.Lock()
	defer r.mu.Unlock()

	if err := r.checkTenant(tenant); err != nil {
		return nil, err
	}
	for id, access := range r.access[tenant] {
		switch access.nextStatus {
		case models.ServiceTemplateEnabled:
			access.Status, access.StatusReason, access.nextStatus = models.ServiceTemplateEnabled, "", ""
			r.access[tenant][id] = access
		case models.ServiceTemplateDisabled:
			delete(r.access[tenant], id)
		}
	}
	items := make([]models.OrganizationServiceTemplate, 0, len(r.templates[tenant]))
	for _, template := range r.templates[tenant] {
		items = append(items, r.organizationTemplate(tenant, template))
	}
	return items, nil
}

func (r *MockServiceTemplatesRepository) EnableServiceTemplate(_ context.Context, tenant, id string, groups []string) (*models.OrganizationServiceTemplate, error) {
	r.logger.Debug("Enabling service template (mock)", slog.String("tenant", tenant), slog.String("id", id))
	r.mu.Lock()
	defer r.mu.Unlock()

	index, err := r.findTemplate(tenant, id)
	if err != nil {
		return nil, err
	}
	template := &r.templates[tenant][index]
	access, exists := r.access[tenant][id]
	if access.nextStatus == models.ServiceTemplateDisabled {
		return nil, ErrServiceTemplateBeingRemoved
	}
	// A failed template stays as it is too: MaaS has no retry call and recovers by itself.
	if !exists {
		template.EnabledOrganizationCount++
		r.enableCount++
		r.access[tenant][id] = mockTemplateAccess{
			OrganizationServiceTemplateAccess: models.OrganizationServiceTemplateAccess{
				Status:           models.ServiceTemplatePending,
				StatusReason:     "The subscription is being created",
				Groups:           groups,
				SubscriptionName: fmt.Sprintf("%s-%s-%d", mocks.MockOrganization, id, r.enableCount),
			},
			nextStatus: models.ServiceTemplateEnabled,
		}
	}
	item := r.organizationTemplate(tenant, *template)
	return &item, nil
}

func (r *MockServiceTemplatesRepository) UpdateServiceTemplateGroups(_ context.Context, tenant, id string, groups []string) (*models.OrganizationServiceTemplate, error) {
	r.logger.Debug("Updating service template groups (mock)", slog.String("tenant", tenant), slog.String("id", id))
	r.mu.Lock()
	defer r.mu.Unlock()

	index, err := r.findTemplate(tenant, id)
	if err != nil {
		return nil, err
	}
	access, exists := r.access[tenant][id]
	if !exists || access.nextStatus == models.ServiceTemplateDisabled {
		return nil, ErrServiceTemplateNotEnabled
	}
	access.Groups = groups
	r.access[tenant][id] = access
	item := r.organizationTemplate(tenant, r.templates[tenant][index])
	return &item, nil
}

func (r *MockServiceTemplatesRepository) DisableServiceTemplate(_ context.Context, tenant, id string) (*models.OrganizationServiceTemplate, error) {
	r.logger.Debug("Disabling service template (mock)", slog.String("tenant", tenant), slog.String("id", id))
	r.mu.Lock()
	defer r.mu.Unlock()

	index, err := r.findTemplate(tenant, id)
	if err != nil {
		return nil, err
	}
	template := &r.templates[tenant][index]
	access, exists := r.access[tenant][id]
	if exists && access.nextStatus != models.ServiceTemplateDisabled {
		template.EnabledOrganizationCount--
		access.Status = models.ServiceTemplatePending
		access.StatusReason = "Access is being removed"
		access.nextStatus = models.ServiceTemplateDisabled
		r.access[tenant][id] = access
	}
	item := r.organizationTemplate(tenant, *template)
	return &item, nil
}

// organizationTemplate must be called with the lock held.
func (r *MockServiceTemplatesRepository) organizationTemplate(tenant string, template models.ServiceTemplate) models.OrganizationServiceTemplate {
	access, exists := r.access[tenant][template.ID]
	if !exists {
		access.Status = models.ServiceTemplateDisabled
		access.Groups = []string{}
	}
	model := template.Models[0]
	isSameModel := func(namespace, name string) bool {
		return namespace == model.Namespace && name == model.Name
	}
	hasOtherSubscription := slices.ContainsFunc(mocks.GetMockOrganizationSubscribedModels()[tenant], func(ref models.ModelRef) bool {
		return isSameModel(ref.Namespace, ref.Name)
	}) || slices.ContainsFunc(r.templates[tenant], func(other models.ServiceTemplate) bool {
		_, enabled := r.access[tenant][other.ID]
		return enabled && other.ID != template.ID && isSameModel(other.Models[0].Namespace, other.Models[0].Name)
	})
	return models.OrganizationServiceTemplate{
		ID:                                template.ID,
		DisplayName:                       template.DisplayName,
		Description:                       template.Description,
		Models:                            template.Models,
		InferencePriority:                 template.InferencePriority,
		CreatedAt:                         template.CreatedAt,
		UpdatedAt:                         template.UpdatedAt,
		OrganizationServiceTemplateAccess: access.OrganizationServiceTemplateAccess,
		HasOtherSubscription:              hasOtherSubscription,
	}
}
