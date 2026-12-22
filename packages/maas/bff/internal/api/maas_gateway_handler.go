package api

import (
	"net/http"
	"net/url"
	"strings"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas/tenantdiscovery"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

const maasTenantHeader = "x-maas-tenant"

// GetMaaSGatewayURLHandler returns the externally reachable MaaS API base URL
// for the requested tenant, defaulting to the maas-default-gateway tenant.
func GetMaaSGatewayURLHandler(app *App, w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	tenantHeaders := r.Header.Values(maasTenantHeader)
	if len(tenantHeaders) == 0 {
		app.writeDefaultMaaSGatewayURL(w, r)
		return
	}
	if len(tenantHeaders) > 1 {
		app.gatewayTenantErrorResponse(w, r, http.StatusBadRequest, "tenant_header_invalid", "The x-maas-tenant header must contain exactly one value")
		return
	}

	tenantName := strings.ToLower(strings.TrimSpace(tenantHeaders[0]))
	if tenantName == "" {
		app.gatewayTenantErrorResponse(w, r, http.StatusBadRequest, "tenant_header_invalid", "The x-maas-tenant header must contain a non-empty tenant identifier")
		return
	}
	if app.tenantCache == nil {
		app.writeDefaultMaaSGatewayURL(w, r)
		return
	}

	tenant, status, lookupErr := app.tenantCache.Lookup(r.Context(), tenantName)
	switch status {
	case tenantdiscovery.TenantCacheFound:
		externalURL := strings.TrimSpace(tenant.Gateway.ExternalURL)
		if externalURL == "" {
			app.gatewayTenantErrorResponse(w, r, http.StatusConflict, "tenant_no_route_host", "The requested tenant has no gateway route host")
			return
		}
		gatewayURL, joinErr := url.JoinPath(externalURL, "maas-api")
		if joinErr != nil {
			app.gatewayTenantErrorResponse(w, r, http.StatusConflict, "tenant_no_route_host", "The requested tenant has no valid gateway route host")
			return
		}
		response := Envelope[models.MaaSGatewayURLResponse, None]{
			Data: models.MaaSGatewayURLResponse{URL: gatewayURL},
		}
		if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
			app.serverErrorResponse(w, r, err)
		}
	case tenantdiscovery.TenantCacheNotFound:
		app.gatewayTenantErrorResponse(w, r, http.StatusNotFound, "tenant_not_found", "The requested tenant was not found")
	case tenantdiscovery.TenantCacheUnavailable:
		if lookupErr != nil {
			app.logger.Warn("Tenant cache lookup failed; falling back to default MaaS gateway",
				"tenant", tenantName,
				"error", lookupErr)
		}
		app.writeDefaultMaaSGatewayURL(w, r)
	}
}

func (app *App) writeDefaultMaaSGatewayURL(w http.ResponseWriter, r *http.Request) {
	if app.maasApiURL == nil {
		app.serviceUnavailableResponse(w, r, "maas-api is not available")
		return
	}
	maasAPIURL, ok := app.maasApiURL.URL()
	if !ok {
		app.serviceUnavailableResponse(w, r, "maas-api is not available")
		return
	}

	response := Envelope[models.MaaSGatewayURLResponse, None]{
		Data: models.MaaSGatewayURLResponse{URL: maasAPIURL},
	}
	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func (app *App) gatewayTenantErrorResponse(w http.ResponseWriter, r *http.Request, statusCode int, code, message string) {
	app.errorResponse(w, r, &HTTPError{
		StatusCode: statusCode,
		Error:      ErrorPayload{Code: code, Message: message},
	})
}
