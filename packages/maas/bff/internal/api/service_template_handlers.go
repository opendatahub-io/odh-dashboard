package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/julienschmidt/httprouter"
	"k8s.io/apimachinery/pkg/util/validation"

	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
	"github.com/opendatahub-io/maas-library/bff/internal/repositories"
)

const (
	serviceTemplateDefaultTenant = "models-as-a-service"

	serviceTemplateMaxTokenLimit  = 1_000_000_000
	serviceTemplateMaxWindowHours = 8784

	serviceTemplateMaxBodyBytes = 1_048_576
)

// serviceTemplateWindow matches 1 to 9999 seconds, minutes or hours.
var serviceTemplateWindow = regexp.MustCompile(`^([1-9][0-9]{0,3})([smh])$`)

// attachServiceTemplateHandlers registers the service template routes. They only have mock data
// so far, so outside the mock HTTP mode the routes do not exist.
func attachServiceTemplateHandlers(apiRouter *httprouter.Router, app *App) {
	if !app.config.MockHTTPClient {
		return
	}
	apiRouter.GET(constants.ServiceTemplateListPath, handlerWithApp(app, ListServiceTemplatesHandler))
	apiRouter.GET(constants.ServiceTemplateGetPath, handlerWithApp(app, GetServiceTemplateHandler))
	apiRouter.POST(constants.ServiceTemplateCreatePath, handlerWithApp(app, CreateServiceTemplateHandler))
	apiRouter.PUT(constants.ServiceTemplateUpdatePath, handlerWithApp(app, UpdateServiceTemplateHandler))
	apiRouter.DELETE(constants.ServiceTemplateDeletePath, handlerWithApp(app, DeleteServiceTemplateHandler))

	apiRouter.GET(constants.OrganizationServiceTemplateListPath, handlerWithMaasApi(app, ListOrganizationServiceTemplatesHandler))
	apiRouter.POST(constants.OrganizationServiceTemplateEnablePath, handlerWithMaasApi(app, EnableServiceTemplateHandler))
	apiRouter.PUT(constants.OrganizationServiceTemplateGroupsPath, handlerWithMaasApi(app, UpdateServiceTemplateGroupsHandler))
	apiRouter.POST(constants.OrganizationServiceTemplateDisablePath, handlerWithMaasApi(app, DisableServiceTemplateHandler))
}

// ListServiceTemplatesHandler handles GET /api/v1/service-templates
func ListServiceTemplatesHandler(app *App, w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	tenant, ok := app.requireServiceTemplateTenant(w, r)
	if !ok {
		return
	}

	templates, err := app.repositories.ServiceTemplates.ListServiceTemplates(r.Context(), tenant)
	if err != nil {
		app.serviceTemplateErrorResponse(w, r, err)
		return
	}

	response := Envelope[[]models.ServiceTemplate, None]{Data: templates}
	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// GetServiceTemplateHandler handles GET /api/v1/service-templates/:id
func GetServiceTemplateHandler(app *App, w http.ResponseWriter, r *http.Request, params httprouter.Params) {
	tenant, ok := app.requireServiceTemplateTenant(w, r)
	if !ok {
		return
	}

	template, err := app.repositories.ServiceTemplates.GetServiceTemplate(r.Context(), tenant, params.ByName("id"))
	if err != nil {
		app.serviceTemplateErrorResponse(w, r, err)
		return
	}

	response := Envelope[*models.ServiceTemplate, None]{Data: template}
	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// CreateServiceTemplateHandler handles POST /api/v1/service-templates
func CreateServiceTemplateHandler(app *App, w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	tenant, ok := app.requireServiceTemplateTenant(w, r)
	if !ok {
		return
	}

	var request Envelope[models.CreateServiceTemplateRequest, None]
	if err := decodeServiceTemplateRequest(w, r, &request); err != nil {
		app.serviceTemplateErrorResponse(w, r, err)
		return
	}
	request.Data.DisplayName = strings.TrimSpace(request.Data.DisplayName)
	if err := validateServiceTemplateFields(request.Data.DisplayName, request.Data.Models); err != nil {
		app.serviceTemplateErrorResponse(w, r, err)
		return
	}

	template, err := app.repositories.ServiceTemplates.CreateServiceTemplate(r.Context(), tenant, request.Data)
	if err != nil {
		app.serviceTemplateErrorResponse(w, r, err)
		return
	}

	response := Envelope[*models.ServiceTemplate, None]{Data: template}
	if err := app.WriteJSON(w, http.StatusCreated, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// UpdateServiceTemplateHandler handles PUT /api/v1/service-templates/:id
func UpdateServiceTemplateHandler(app *App, w http.ResponseWriter, r *http.Request, params httprouter.Params) {
	tenant, ok := app.requireServiceTemplateTenant(w, r)
	if !ok {
		return
	}

	var request Envelope[models.UpdateServiceTemplateRequest, None]
	if err := decodeServiceTemplateRequest(w, r, &request); err != nil {
		app.serviceTemplateErrorResponse(w, r, err)
		return
	}
	request.Data.DisplayName = strings.TrimSpace(request.Data.DisplayName)
	if err := validateServiceTemplateFields(request.Data.DisplayName, request.Data.Models); err != nil {
		app.serviceTemplateErrorResponse(w, r, err)
		return
	}
	if request.Data.ResourceVersion == "" {
		app.serviceTemplateErrorResponse(w, r, &repositories.ServiceTemplateInvalidError{
			Field: "resourceVersion", Message: "resourceVersion is required",
		})
		return
	}

	template, err := app.repositories.ServiceTemplates.UpdateServiceTemplate(r.Context(), tenant, params.ByName("id"), request.Data)
	if err != nil {
		app.serviceTemplateErrorResponse(w, r, err)
		return
	}

	response := Envelope[*models.ServiceTemplate, None]{Data: template}
	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// DeleteServiceTemplateHandler handles DELETE /api/v1/service-templates/:id
func DeleteServiceTemplateHandler(app *App, w http.ResponseWriter, r *http.Request, params httprouter.Params) {
	tenant, ok := app.requireServiceTemplateTenant(w, r)
	if !ok {
		return
	}

	if err := app.repositories.ServiceTemplates.DeleteServiceTemplate(r.Context(), tenant, params.ByName("id")); err != nil {
		app.serviceTemplateErrorResponse(w, r, err)
		return
	}

	response := Envelope[None, None]{Data: nil}
	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// requireServiceTemplateTenant returns the selected tenant, or writes a 400 and returns false when
// the header is invalid. Only a missing header selects the default tenant.
func (app *App) requireServiceTemplateTenant(w http.ResponseWriter, r *http.Request) (string, bool) {
	values := r.Header.Values(constants.MaaSTenantHeader)
	if len(values) == 0 {
		return serviceTemplateDefaultTenant, true
	}
	if len(values) > 1 {
		app.tenantErrorResponse(w, r, http.StatusBadRequest, "tenant_header_invalid", "The x-maas-tenant header must contain exactly one value")
		return "", false
	}
	tenant := strings.ToLower(strings.TrimSpace(values[0]))
	if len(validation.IsDNS1123Subdomain(tenant)) != 0 {
		app.tenantErrorResponse(w, r, http.StatusBadRequest, "tenant_header_invalid", "The x-maas-tenant header must contain one valid tenant identifier")
		return "", false
	}
	return tenant, true
}

func decodeServiceTemplateRequest(w http.ResponseWriter, r *http.Request, request any) error {
	r.Body = http.MaxBytesReader(w, r.Body, serviceTemplateMaxBodyBytes)
	decoder := json.NewDecoder(r.Body)
	err := decoder.Decode(request)
	decoded := err == nil
	if decoded {
		err = decoder.Decode(&struct{}{})
	}
	var maxBytesErr *http.MaxBytesError
	switch {
	case decoded && errors.Is(err, io.EOF):
		return nil
	case errors.As(err, &maxBytesErr):
		return &repositories.ServiceTemplateInvalidError{
			Message: fmt.Sprintf("the request body must not be larger than %d bytes", maxBytesErr.Limit),
		}
	case decoded:
		return &repositories.ServiceTemplateInvalidError{Message: "the request body must only contain a single JSON value"}
	}
	var typeErr *json.UnmarshalTypeError
	if errors.As(err, &typeErr) {
		// The path starts with the envelope, for example data.models.tokenRateLimits.limit.
		if path := strings.Split(typeErr.Field, "."); len(path) > 1 {
			field := path[1]
			if slices.Contains(path, "tokenRateLimits") {
				field = "tokenRateLimits"
			}
			return &repositories.ServiceTemplateInvalidError{Field: field, Message: field + " has an invalid value"}
		}
	}
	return &repositories.ServiceTemplateInvalidError{Message: "the request body is not valid"}
}

// validateServiceTemplateFields checks everything that does not depend on the chosen model.
func validateServiceTemplateFields(displayName string, templateModels []models.ServiceTemplateModel) error {
	if displayName == "" {
		return &repositories.ServiceTemplateInvalidError{Field: "displayName", Message: "displayName is required"}
	}
	if len(templateModels) != 1 {
		return &repositories.ServiceTemplateInvalidError{Field: "models", Message: "models must have exactly one entry"}
	}
	unlimited, limits := templateModels[0].Unlimited, templateModels[0].TokenRateLimits
	if unlimited && len(limits) > 0 {
		return &repositories.ServiceTemplateInvalidError{Field: "tokenRateLimits", Message: "tokenRateLimits must be empty when unlimited is true"}
	}
	if !unlimited && len(limits) == 0 {
		return &repositories.ServiceTemplateInvalidError{Field: "tokenRateLimits", Message: "at least one token rate limit or unlimited: true is required"}
	}
	for _, limit := range limits {
		if limit.Limit < 1 || limit.Limit > serviceTemplateMaxTokenLimit {
			return &repositories.ServiceTemplateInvalidError{Field: "tokenRateLimits", Message: "limit must be between 1 and 1000000000"}
		}
		if !isServiceTemplateWindow(limit.Window) {
			return &repositories.ServiceTemplateInvalidError{
				Field: "tokenRateLimits", Message: "window must be 1 to 9999 followed by s, m or h, and at most 8784h",
			}
		}
	}
	return nil
}

func isServiceTemplateWindow(window string) bool {
	match := serviceTemplateWindow.FindStringSubmatch(window)
	if match == nil {
		return false
	}
	amount, err := strconv.Atoi(match[1])
	return err == nil && (match[2] != "h" || amount <= serviceTemplateMaxWindowHours)
}

// serviceTemplateErrorResponse maps the repository errors to the error codes of the service template calls.
func (app *App) serviceTemplateErrorResponse(w http.ResponseWriter, r *http.Request, err error) {
	var invalidErr *repositories.ServiceTemplateInvalidError
	switch {
	case errors.As(err, &invalidErr):
		app.errorResponse(w, r, &HTTPError{
			StatusCode: http.StatusBadRequest,
			Error:      ErrorPayload{Code: "service_template_invalid", Message: invalidErr.Message, Field: invalidErr.Field},
		})
	case errors.Is(err, repositories.ErrTenantNotFound):
		app.tenantErrorResponse(w, r, http.StatusNotFound, "tenant_not_found", "The requested tenant was not found")
	case errors.Is(err, repositories.ErrServiceTemplateForbidden):
		app.tenantErrorResponse(w, r, http.StatusForbidden, "service_template_forbidden", "You do not have access to the service templates of this tenant")
	case errors.Is(err, repositories.ErrServiceTemplateNotFound):
		app.tenantErrorResponse(w, r, http.StatusNotFound, "service_template_not_found", "The requested service template was not found")
	case errors.Is(err, repositories.ErrServiceTemplateConflict):
		app.tenantErrorResponse(w, r, http.StatusConflict, "service_template_conflict", "This service template was modified by someone else. Refresh the page and try again.")
	case errors.Is(err, repositories.ErrServiceTemplateBeingRemoved):
		app.tenantErrorResponse(w, r, http.StatusConflict, "service_template_being_removed", "Access to this service template is still being removed. Try again when it is disabled.")
	case errors.Is(err, repositories.ErrServiceTemplateNotEnabled):
		app.tenantErrorResponse(w, r, http.StatusConflict, "service_template_not_enabled", "The service template is not enabled for your organization")
	default:
		app.serverErrorResponse(w, r, err)
	}
}
