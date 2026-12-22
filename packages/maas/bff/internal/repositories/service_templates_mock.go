package repositories

import (
	"context"
	"fmt"
	"log/slog"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/opendatahub-io/maas-library/bff/internal/mocks"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

const (
	serviceTemplateInternalModelKind = "LLMInferenceService"
	serviceTemplateIDMaxLength       = 50
)

var nonServiceTemplateIDChars = regexp.MustCompile(`[^a-z0-9]+`)

// MockServiceTemplatesRepository keeps service templates in memory for development.
// Changes stay visible until the BFF restarts.
type MockServiceTemplatesRepository struct {
	logger        *slog.Logger
	modelRefsRepo MaaSModelRefsRepositoryInterface
	mu            sync.Mutex
	// templates holds the service templates by tenant name.
	templates map[string][]models.ServiceTemplate
	// lastVersion is shared by all templates, so that a template created again never gets an old version.
	lastVersion int
	// access holds what the mock organization has, by tenant name and service template ID.
	access map[string]map[string]mockTemplateAccess
	// enableCount makes every new subscription name different from the earlier ones.
	enableCount int
}

// NewMockServiceTemplatesRepository creates a new mock service templates repository.
func NewMockServiceTemplatesRepository(
	logger *slog.Logger,
	modelRefsRepo MaaSModelRefsRepositoryInterface,
) *MockServiceTemplatesRepository {
	return &MockServiceTemplatesRepository{
		logger:        logger,
		modelRefsRepo: modelRefsRepo,
		templates:     mocks.GetMockServiceTemplates(),
		lastVersion:   mocks.MockServiceTemplateLastVersion,
		access:        newMockTemplateAccess(),
	}
}

func (r *MockServiceTemplatesRepository) ListServiceTemplates(_ context.Context, tenant string) ([]models.ServiceTemplate, error) {
	r.logger.Debug("Listing service templates (mock)", slog.String("tenant", tenant))
	r.mu.Lock()
	defer r.mu.Unlock()

	if err := r.checkTenant(tenant); err != nil {
		return nil, err
	}
	return append([]models.ServiceTemplate{}, r.templates[tenant]...), nil
}

func (r *MockServiceTemplatesRepository) GetServiceTemplate(_ context.Context, tenant, id string) (*models.ServiceTemplate, error) {
	r.logger.Debug("Getting service template (mock)", slog.String("tenant", tenant), slog.String("id", id))
	r.mu.Lock()
	defer r.mu.Unlock()

	index, err := r.findTemplate(tenant, id)
	if err != nil {
		return nil, err
	}
	template := r.templates[tenant][index]
	return &template, nil
}

func (r *MockServiceTemplatesRepository) CreateServiceTemplate(ctx context.Context, tenant string, request models.CreateServiceTemplateRequest) (*models.ServiceTemplate, error) {
	r.logger.Debug("Creating service template (mock)", slog.String("tenant", tenant))

	r.mu.Lock()
	err := r.checkTenant(tenant)
	r.mu.Unlock()
	if err != nil {
		return nil, err
	}
	// The lookup can be a cluster call, so it runs without the lock.
	model, err := r.findModel(ctx, request.Models[0])
	if err != nil {
		return nil, err
	}
	if err := checkInferencePriority(model.Kind, request.InferencePriority); err != nil {
		return nil, err
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	now := time.Now().UTC().Truncate(time.Second)
	template := models.ServiceTemplate{
		ID:                r.newTemplateID(tenant, request.DisplayName),
		DisplayName:       request.DisplayName,
		Description:       request.Description,
		Models:            []models.ServiceTemplateModel{model},
		InferencePriority: request.InferencePriority,
		ResourceVersion:   r.nextVersion(),
		CreatedAt:         now,
		UpdatedAt:         now,
	}
	r.templates[tenant] = append(r.templates[tenant], template)
	return &template, nil
}

func (r *MockServiceTemplatesRepository) UpdateServiceTemplate(_ context.Context, tenant, id string, request models.UpdateServiceTemplateRequest) (*models.ServiceTemplate, error) {
	r.logger.Debug("Updating service template (mock)", slog.String("tenant", tenant), slog.String("id", id))
	r.mu.Lock()
	defer r.mu.Unlock()

	index, err := r.findTemplate(tenant, id)
	if err != nil {
		return nil, err
	}
	template := r.templates[tenant][index]
	if request.ResourceVersion != template.ResourceVersion {
		return nil, ErrServiceTemplateConflict
	}
	model := template.Models[0]
	if request.Models[0].Name != model.Name || request.Models[0].Namespace != model.Namespace {
		return nil, &ServiceTemplateInvalidError{Field: "models", Message: "the model of a service template cannot change"}
	}
	if err := checkInferencePriority(model.Kind, request.InferencePriority); err != nil {
		return nil, err
	}

	template.DisplayName = request.DisplayName
	template.Description = request.Description
	model.Unlimited = request.Models[0].Unlimited
	model.TokenRateLimits = request.Models[0].TokenRateLimits
	template.Models = []models.ServiceTemplateModel{model}
	template.InferencePriority = request.InferencePriority
	template.ResourceVersion = r.nextVersion()
	template.UpdatedAt = time.Now().UTC().Truncate(time.Second)
	r.templates[tenant][index] = template
	return &template, nil
}

func (r *MockServiceTemplatesRepository) DeleteServiceTemplate(_ context.Context, tenant, id string) error {
	r.logger.Debug("Deleting service template (mock)", slog.String("tenant", tenant), slog.String("id", id))
	r.mu.Lock()
	defer r.mu.Unlock()

	index, err := r.findTemplate(tenant, id)
	if err != nil {
		return err
	}
	r.templates[tenant] = slices.Delete(r.templates[tenant], index, index+1)
	delete(r.access[tenant], id)
	return nil
}

// checkTenant must be called with the lock held.
func (r *MockServiceTemplatesRepository) checkTenant(tenant string) error {
	if tenant == mocks.MockForbiddenTenant {
		return ErrServiceTemplateForbidden
	}
	if _, ok := r.templates[tenant]; !ok {
		return ErrTenantNotFound
	}
	return nil
}

// findTemplate returns the template's index in the tenant's list. It must be called with the lock held.
func (r *MockServiceTemplatesRepository) findTemplate(tenant, id string) (int, error) {
	if err := r.checkTenant(tenant); err != nil {
		return 0, err
	}
	index := slices.IndexFunc(r.templates[tenant], func(template models.ServiceTemplate) bool {
		return template.ID == id
	})
	if index < 0 {
		return 0, ErrServiceTemplateNotFound
	}
	return index, nil
}

// nextVersion must be called with the lock held.
func (r *MockServiceTemplatesRepository) nextVersion() string {
	r.lastVersion++
	return strconv.Itoa(r.lastVersion)
}

// newTemplateID derives a free ID from the display name. It must be called with the lock held.
func (r *MockServiceTemplatesRepository) newTemplateID(tenant, displayName string) string {
	base := nonServiceTemplateIDChars.ReplaceAllString(strings.ToLower(displayName), "-")
	base = strings.Trim(base[:min(len(base), serviceTemplateIDMaxLength)], "-")
	if base == "" {
		base = "service-template"
	}
	id := base
	for suffix := 2; ; suffix++ {
		if _, err := r.findTemplate(tenant, id); err != nil {
			return id
		}
		id = fmt.Sprintf("%s-%d", base, suffix)
	}
}

// findModel completes the requested model from its MaaSModelRef. The phase does not matter: a model
// stays Pending until a subscription covers it.
func (r *MockServiceTemplatesRepository) findModel(ctx context.Context, requested models.ServiceTemplateModel) (models.ServiceTemplateModel, error) {
	summaries, err := r.modelRefsRepo.ListMaaSModelRefs(ctx)
	if err != nil {
		return models.ServiceTemplateModel{}, err
	}
	for _, summary := range summaries {
		if summary.Name != requested.Name || summary.Namespace != requested.Namespace {
			continue
		}
		return models.ServiceTemplateModel{
			Name:            summary.Name,
			Namespace:       summary.Namespace,
			DisplayName:     summary.DisplayName,
			Kind:            summary.ModelRef.Kind,
			Unlimited:       requested.Unlimited,
			TokenRateLimits: requested.TokenRateLimits,
		}, nil
	}
	return models.ServiceTemplateModel{}, &ServiceTemplateInvalidError{Field: "models", Message: "the chosen model does not exist"}
}

func checkInferencePriority(modelKind string, inferencePriority *int32) error {
	if inferencePriority != nil && modelKind != serviceTemplateInternalModelKind {
		return &ServiceTemplateInvalidError{
			Field:   "inferencePriority",
			Message: "inferencePriority is only allowed for a model of kind " + serviceTemplateInternalModelKind,
		}
	}
	return nil
}
