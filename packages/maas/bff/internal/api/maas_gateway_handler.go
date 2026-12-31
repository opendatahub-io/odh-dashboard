package api

import (
	"net/http"
	"net/url"
	"strings"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas/tenantdiscovery"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
	"k8s.io/apimachinery/pkg/util/validation"
)

// GetMaaSGatewayURLHandler returns the externally reachable MaaS API base URL
// for the requested tenant, defaulting to the maas-default-gateway tenant.
func GetMaaSGatewayURLHandler(app *App, w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	gatewayURL, ok := app.resolveTenantMaaSAPIURL(w, r)
	if !ok {
		return
	}
	if gatewayURL == "" {
		app.writeDefaultMaaSGatewayURL(w, r)
		return
	}

	response := Envelope[models.MaaSGatewayURLResponse, None]{
		Data: models.MaaSGatewayURLResponse{URL: gatewayURL},
	}
	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// resolveTenantMaaSAPIURL returns a tenant-specific MaaS API URL. An empty
// string means no tenant was requested, so the caller should use the default
// MaaS gateway.
func (app *App) resolveTenantMaaSAPIURL(w http.ResponseWriter, r *http.Request) (string, bool) {
	tenant, ok := app.resolveRequestedTenant(w, r)
	if !ok || tenant == nil {
		return "", ok
	}

	externalURL := strings.TrimSpace(tenant.Gateway.ExternalURL)
	if externalURL == "" {
		app.tenantErrorResponse(w, r, http.StatusConflict, "tenant_no_route_host", "The requested tenant has no gateway route host")
		return "", false
	}
	gatewayURL, joinErr := url.JoinPath(externalURL, "maas-api")
	if joinErr != nil {
		app.tenantErrorResponse(w, r, http.StatusConflict, "tenant_no_route_host", "The requested tenant has no valid gateway route host")
		return "", false
	}
	return gatewayURL, true
}

// resolveRequestedTenant returns the tenant of the x-maas-tenant header, confirmed by the shared tenant
// cache. It returns nil and true without the header. When the tenant cannot be confirmed, it writes an error
// and returns false, so that a request for one tenant never works on another one.
func (app *App) resolveRequestedTenant(w http.ResponseWriter, r *http.Request) (*models.TenantInfo, bool) {
	tenantHeaders := r.Header.Values(constants.MaaSTenantHeader)
	if len(tenantHeaders) == 0 {
		return nil, true
	}
	if len(tenantHeaders) > 1 {
		app.tenantErrorResponse(w, r, http.StatusBadRequest, "tenant_header_invalid", "The x-maas-tenant header must contain exactly one value")
		return nil, false
	}

	tenantName := strings.ToLower(strings.TrimSpace(tenantHeaders[0]))
	if len(validation.IsDNS1123Subdomain(tenantName)) != 0 {
		app.tenantErrorResponse(w, r, http.StatusBadRequest, "tenant_header_invalid", "The x-maas-tenant header must contain one valid tenant identifier")
		return nil, false
	}
	tenantCache := app.getTenantCache()
	if tenantCache == nil {
		app.tenantErrorResponse(w, r, http.StatusServiceUnavailable, "tenant_lookup_unavailable", "Tenant discovery is not available")
		return nil, false
	}

	tenant, status, lookupErr := tenantCache.Lookup(r.Context(), tenantName)
	switch status {
	case tenantdiscovery.TenantCacheFound:
		return &tenant, true
	case tenantdiscovery.TenantCacheNotFound:
		app.tenantErrorResponse(w, r, http.StatusNotFound, "tenant_not_found", "The requested tenant was not found")
		return nil, false
	case tenantdiscovery.TenantCacheUnavailable:
		if lookupErr != nil {
			app.logger.Warn("Tenant cache lookup failed",
				"tenant", tenantName,
				"error", lookupErr)
		}
		app.tenantErrorResponse(w, r, http.StatusServiceUnavailable, "tenant_lookup_unavailable", "Tenant discovery cannot confirm the requested tenant")
		return nil, false
	default:
		app.serviceUnavailableResponse(w, r, "maas-api is not available")
		return nil, false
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
