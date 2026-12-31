package api

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/modelserving"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
	"k8s.io/apimachinery/pkg/util/validation"
)

// GetGatewayListHandler adds MaaS availability to the model-serving gateway list.
// A gateway is MaaS-backed when its name and namespace match a gateway in the
// service-account-backed tenant cache.
func GetGatewayListHandler(app *App, w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	namespace := strings.TrimSpace(r.URL.Query().Get("namespace"))
	if namespace == "" {
		app.badRequestResponse(w, r, errors.New("missing required query parameter: namespace"))
		return
	}
	if errs := validation.IsDNS1123Label(namespace); len(errs) > 0 {
		app.badRequestResponse(w, r, errors.New("invalid namespace: must be an RFC 1123 label"))
		return
	}
	identity, ok := r.Context().Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.tenantErrorResponse(w, r, http.StatusUnauthorized, "gateway_unauthorized", "Authentication required")
		return
	}
	if app.modelServingClient == nil {
		app.serviceUnavailableResponse(w, r, "model-serving-api is unavailable")
		return
	}

	upstreamHeaders := make(http.Header)
	if identity.Token != "" {
		upstreamHeaders.Set("Authorization", "Bearer "+identity.Token)
	}
	if identity.UserID != "" {
		upstreamHeaders.Set(constants.KubeflowUserIDHeader, identity.UserID)
	}
	if len(identity.Groups) > 0 {
		upstreamHeaders.Set(constants.KubeflowUserGroupsIdHeader, strings.Join(identity.Groups, ","))
	}
	gateways, err := app.modelServingClient.ListGateways(r.Context(), namespace, upstreamHeaders)
	if err != nil {
		var upstreamErr *modelserving.UpstreamError
		if errors.As(err, &upstreamErr) {
			status := upstreamErr.StatusCode
			switch {
			case status == http.StatusUnauthorized, status == http.StatusForbidden:
			case status == 0:
				status = http.StatusGatewayTimeout
			case status >= http.StatusInternalServerError:
				status = http.StatusBadGateway
			default:
				status = http.StatusBadGateway
			}
			app.logger.Warn("Model-serving gateway discovery failed", "status", upstreamErr.StatusCode, "error", err)
			app.tenantErrorResponse(w, r, status, "gateway_discovery_failed", "Gateway discovery failed")
			return
		}
		app.logger.Warn("Model-serving gateway discovery unavailable", "error", err)
		status := http.StatusBadGateway
		if errors.Is(err, context.DeadlineExceeded) {
			status = http.StatusGatewayTimeout
		}
		app.tenantErrorResponse(w, r, status, "gateway_discovery_unavailable", "Gateway discovery is unavailable")
		return
	}

	maasGateways, err := app.tenantCacheGatewayKeys()
	if err != nil {
		app.logger.Warn("MaaS tenant cache unavailable for gateway discovery", "error", err)
		app.tenantErrorResponse(w, r, http.StatusBadGateway, "gateway_discovery_unavailable", "Gateway discovery is unavailable")
		return
	}
	response := models.GatewaysResponse{Gateways: make([]models.GatewayRef, 0, len(gateways))}
	for _, gateway := range gateways {
		response.Gateways = append(response.Gateways, models.GatewayRef{
			Name: gateway.Name, Namespace: gateway.Namespace, Listener: gateway.Listener,
			Status: gateway.Status, DisplayName: gateway.DisplayName, Description: gateway.Description,
			MaaS: isMaaSGateway(maasGateways, gateway.Name, gateway.Namespace),
		})
	}
	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func (app *App) tenantCacheGatewayKeys() (map[string]struct{}, error) {
	if cache := app.getTenantCache(); cache != nil {
		return cache.GatewayKeys()
	}
	return nil, errors.New("tenant discovery cache is unavailable")
}

func isMaaSGateway(gateways map[string]struct{}, name, namespace string) bool {
	_, ok := gateways[strings.ToLower(strings.TrimSpace(name))+"/"+strings.ToLower(strings.TrimSpace(namespace))]
	return ok
}
