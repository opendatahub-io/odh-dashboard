package api

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

type WhoAmIEnvelope Envelope[*models.MaaSWhoAmI, None]

// GetWhoAmIHandler handles GET /api/v1/whoami.
func GetWhoAmIHandler(app *App, w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	whoAmI, err := resolveMaaSWhoAmI(app, r)
	if err != nil {
		if whoAmI != nil {
			// Preserve the existing /whoami response if the admin lookup is unavailable.
			app.logger.Warn("Failed to determine MaaS admin status", "error", err)
		} else {
			var upstreamErr *maas.MaasUpstreamError
			if errors.As(err, &upstreamErr) {
				switch upstreamErr.StatusCode {
				case http.StatusUnauthorized, http.StatusForbidden:
					if upstreamErr.StatusCode == http.StatusForbidden && len(r.Header.Values(constants.MaaSTenantHeader)) > 0 {
						app.serverErrorResponse(w, r, err)
						return
					}
					app.errorResponse(w, r, &HTTPError{
						StatusCode: upstreamErr.StatusCode,
						Error: ErrorPayload{
							Code:    strconv.Itoa(upstreamErr.StatusCode),
							Message: upstreamErr.Error(),
						},
					})
				default:
					app.serverErrorResponse(w, r, err)
				}
				return
			}
			app.serverErrorResponse(w, r, err)
			return
		}
	}

	response := WhoAmIEnvelope{Data: whoAmI}
	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// resolveMaaSWhoAmI is the shared identity and admin calculation used by
// /whoami and endpoints that authorize service-account reads. A caller that
// grants access based on IsAdmin must reject a non-nil error.
func resolveMaaSWhoAmI(app *App, r *http.Request) (*models.MaaSWhoAmI, error) {
	upstream, err := app.requestRepositories(r).APIKeys.GetWhoAmI(r.Context())
	if err != nil {
		return nil, err
	}
	if upstream == nil {
		return nil, fmt.Errorf("MaaS /v1/me returned no user")
	}
	whoAmI := &models.MaaSWhoAmI{
		Sub:     upstream.Sub,
		Email:   upstream.Email,
		Name:    upstream.Name,
		OrgID:   upstream.OrgID,
		OrgName: upstream.OrgName,
	}
	whoAmI.IsAdmin, err = getMaaSAdminStatusFromWhoAmI(app, r, upstream)
	return whoAmI, err
}

func getMaaSAdminStatusFromWhoAmI(
	app *App,
	r *http.Request,
	whoAmI *models.MaaSWhoAmIUpstream,
) (bool, error) {
	// An organization-scoped identity carries org_id. Its roles decide admin
	// access, and the subscription fallback is not used.
	if whoAmI.OrgID != "" {
		return hasRole(whoAmI.Roles, "admins"), nil
	}
	subscriptions, err := app.requestRepositories(r).APIKeys.ListSubscriptionsForApiKeys(r.Context())
	if err != nil {
		return false, err
	}
	for _, subscription := range subscriptions {
		if hasRole(subscription.Roles, "admin") {
			return true, nil
		}
	}
	return false, nil
}

func hasRole(roles []string, expected string) bool {
	for _, role := range roles {
		if role == expected {
			return true
		}
	}
	return false
}
