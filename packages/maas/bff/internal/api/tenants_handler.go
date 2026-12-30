package api

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/julienschmidt/httprouter"

	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas/tenantdiscovery"
)

// GetTenantsHandler proxies the authenticated caller's tenant-list request.
// The response is never cached and is not re-filtered by the BFF.
func GetTenantsHandler(app *App, w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	w.Header().Set("Cache-Control", "no-store")

	identity, ok := r.Context().Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil || identity.Token == "" {
		app.tenantErrorResponse(w, r, http.StatusUnauthorized, "tenant_unauthorized", "Authentication required")
		return
	}

	discoveryClient := app.getTenantDiscoveryClient()
	if discoveryClient == nil {
		app.tenantErrorResponse(w, r, http.StatusServiceUnavailable, "tenant_discovery_unavailable", "Tenant discovery is unavailable")
		return
	}

	tenants, err := discoveryClient.GetTenants(r.Context(), identity.Token)
	if err != nil {
		app.LogError(r, err)

		var upstreamErr *tenantdiscovery.UpstreamError
		var malformedErr *tenantdiscovery.MalformedResponseError
		switch {
		case errors.As(err, &upstreamErr):
			switch upstreamErr.StatusCode {
			case http.StatusUnauthorized:
				app.tenantErrorResponse(w, r, http.StatusUnauthorized, "tenant_unauthorized", "Tenant discovery rejected the caller token")
			case http.StatusForbidden:
				app.tenantErrorResponse(w, r, http.StatusForbidden, "tenant_discovery_forbidden", "Caller is not allowed to list tenants")
			default:
				app.tenantErrorResponse(w, r, http.StatusServiceUnavailable, "tenant_discovery_unavailable", "Tenant discovery is unavailable")
			}
		case errors.As(err, &malformedErr):
			app.tenantErrorResponse(w, r, http.StatusBadGateway, "tenant_discovery_malformed", "Tenant discovery returned an invalid tenant response")
		default:
			app.tenantErrorResponse(w, r, http.StatusServiceUnavailable, "tenant_discovery_unavailable", "Tenant discovery is unavailable")
		}
		return
	}

	response := Envelope[json.RawMessage, None]{Data: tenants.Data}
	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func (app *App) tenantErrorResponse(w http.ResponseWriter, r *http.Request, statusCode int, code, message string) {
	app.errorResponse(w, r, &HTTPError{
		StatusCode: statusCode,
		Error:      ErrorPayload{Code: code, Message: message},
	})
}
