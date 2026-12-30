package api

import (
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/julienschmidt/httprouter"

	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
	"github.com/opendatahub-io/maas-library/bff/internal/repositories"
)

// ListOrganizationServiceTemplatesHandler handles GET /api/v1/organization-service-templates
func ListOrganizationServiceTemplatesHandler(app *App, w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	tenant, ok := app.requireServiceTemplateTenant(w, r)
	if !ok || !app.requireOrganizationAdmin(w, r) {
		return
	}

	templates, err := app.repositories.ServiceTemplates.ListOrganizationServiceTemplates(r.Context(), tenant)
	if err != nil {
		app.serviceTemplateErrorResponse(w, r, err)
		return
	}

	response := Envelope[[]models.OrganizationServiceTemplate, None]{Data: templates}
	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// EnableServiceTemplateHandler handles POST /api/v1/organization-service-templates/:id/enable
func EnableServiceTemplateHandler(app *App, w http.ResponseWriter, r *http.Request, params httprouter.Params) {
	tenant, ok := app.requireServiceTemplateTenant(w, r)
	if !ok || !app.requireOrganizationAdmin(w, r) {
		return
	}
	groups, err := readServiceTemplateGroups(w, r)
	if err != nil {
		app.serviceTemplateErrorResponse(w, r, err)
		return
	}

	template, err := app.repositories.ServiceTemplates.EnableServiceTemplate(r.Context(), tenant, params.ByName("id"), groups)
	app.writeOrganizationServiceTemplate(w, r, template, err)
}

// UpdateServiceTemplateGroupsHandler handles PUT /api/v1/organization-service-templates/:id/groups
func UpdateServiceTemplateGroupsHandler(app *App, w http.ResponseWriter, r *http.Request, params httprouter.Params) {
	tenant, ok := app.requireServiceTemplateTenant(w, r)
	if !ok || !app.requireOrganizationAdmin(w, r) {
		return
	}
	groups, err := readServiceTemplateGroups(w, r)
	if err != nil {
		app.serviceTemplateErrorResponse(w, r, err)
		return
	}

	template, err := app.repositories.ServiceTemplates.UpdateServiceTemplateGroups(r.Context(), tenant, params.ByName("id"), groups)
	app.writeOrganizationServiceTemplate(w, r, template, err)
}

// DisableServiceTemplateHandler handles POST /api/v1/organization-service-templates/:id/disable
func DisableServiceTemplateHandler(app *App, w http.ResponseWriter, r *http.Request, params httprouter.Params) {
	tenant, ok := app.requireServiceTemplateTenant(w, r)
	if !ok || !app.requireOrganizationAdmin(w, r) {
		return
	}

	template, err := app.repositories.ServiceTemplates.DisableServiceTemplate(r.Context(), tenant, params.ByName("id"))
	app.writeOrganizationServiceTemplate(w, r, template, err)
}

// requireOrganizationAdmin responds with an error and reports false when the caller lacks org-admin
// status. IsAdmin by itself is unreliable: without an organization, that flag reflects subscription
// roles rather than org membership.
func (app *App) requireOrganizationAdmin(w http.ResponseWriter, r *http.Request) bool {
	whoAmI, err := resolveMaaSWhoAmI(app, r)
	if err != nil {
		var upstreamErr *maas.MaasUpstreamError
		if errors.As(err, &upstreamErr) && (upstreamErr.StatusCode == http.StatusUnauthorized || upstreamErr.StatusCode == http.StatusForbidden) {
			if upstreamErr.StatusCode == http.StatusForbidden && len(r.Header.Values(constants.MaaSTenantHeader)) > 0 {
				app.serverErrorResponse(w, r, err)
				return false
			}
			app.errorResponse(w, r, &HTTPError{StatusCode: upstreamErr.StatusCode, Error: ErrorPayload{
				Code: strconv.Itoa(upstreamErr.StatusCode), Message: "Access denied",
			}})
			return false
		}
		app.serverErrorResponse(w, r, err)
		return false
	}
	if whoAmI.OrgID == "" || !whoAmI.IsAdmin {
		app.tenantErrorResponse(w, r, http.StatusForbidden, "service_template_forbidden", "Only an organization admin can manage service templates for the organization")
		return false
	}
	return true
}

// The group name rules are the ones of MaaS, which matches group names exactly:
//   - the pattern is from maas-controller/pkg/groupname/groupname.go
//   - the length and the organization prefix "<lowercase UUID>/" are from
//     docs/content/advanced-administration/external-oidc.md
//
// MaaS adds the prefix only to the groups of the user's token. The MaaS API has to add it when it
// stores the groups sent here, so they must not have it yet.
const serviceTemplateGroupMaxBytes = 256

var (
	serviceTemplateGroupName          = regexp.MustCompile(`^[A-Za-z0-9:#._/ -]+$`)
	serviceTemplateOrganizationPrefix = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/`)
)

func readServiceTemplateGroups(w http.ResponseWriter, r *http.Request) ([]string, error) {
	var request Envelope[models.ServiceTemplateGroupsRequest, None]
	if err := decodeServiceTemplateRequest(w, r, &request); err != nil {
		return nil, err
	}
	if len(request.Data.Groups) == 0 {
		return nil, &repositories.ServiceTemplateInvalidError{Field: "groups", Message: "at least one group is required"}
	}
	for _, group := range request.Data.Groups {
		if strings.TrimSpace(group) == "" {
			return nil, &repositories.ServiceTemplateInvalidError{Field: "groups", Message: "a group name must not be blank"}
		}
		if len(group) > serviceTemplateGroupMaxBytes {
			return nil, &repositories.ServiceTemplateInvalidError{Field: "groups", Message: "a group name must not be longer than 256 bytes"}
		}
		if !serviceTemplateGroupName.MatchString(group) {
			return nil, &repositories.ServiceTemplateInvalidError{
				Field: "groups", Message: "a group name can only have letters, digits, spaces and the characters : # . _ / -",
			}
		}
		if serviceTemplateOrganizationPrefix.MatchString(group) {
			return nil, &repositories.ServiceTemplateInvalidError{Field: "groups", Message: "a group name must not start with an organization ID"}
		}
	}
	return request.Data.Groups, nil
}

// writeOrganizationServiceTemplate writes the result shared by enable, change groups and disable.
func (app *App) writeOrganizationServiceTemplate(w http.ResponseWriter, r *http.Request, template *models.OrganizationServiceTemplate, err error) {
	if err != nil {
		app.serviceTemplateErrorResponse(w, r, err)
		return
	}
	response := Envelope[*models.OrganizationServiceTemplate, None]{Data: template}
	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}
