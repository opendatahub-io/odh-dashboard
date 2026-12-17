package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/constants"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/bffclient"
	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/models"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/repositories"
)

const ConnectionAssetsPath = ApiPathPrefix + "/connections/:id/assets"
const defaultConnectedAssetsTimeout = 5 * time.Second

type ConnectedAssetsEnvelope Envelope[[]models.ConnectedAsset, None]

// GetConnectionAssetsHandler returns Data Registry assets linked to a DCH
// connection. The lookup is supplementary: a disabled Data Registry integration
// returns an empty list, while an enabled integration that fails returns 502 so
// the UI can warn that connected assets may exist but could not be loaded.
func (app *App) GetConnectionAssetsHandler(w http.ResponseWriter, r *http.Request, params httprouter.Params) {
	namespace := r.URL.Query().Get(string(constants.NamespaceHeaderParameterKey))
	if err := validateNamespace(namespace); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}

	identity, ok := r.Context().Value(constants.RequestIdentityKey).(*k8s.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}
	if !app.authorizeNamespace(w, r, namespace, identity, "get", "data-connections") {
		return
	}

	connectionID := params.ByName("id")
	if err := validateID("path parameter", "id", connectionID); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	connectionID = strings.ToLower(connectionID)

	assets := []models.ConnectedAsset{}
	if app.bffClientFactory == nil ||
		!app.bffClientFactory.IsTargetConfigured(bffclient.BFFTargetDataRegistry) ||
		app.repositories == nil ||
		app.repositories.ConnectionAssets == nil {
		app.logger.Debug("Data Registry integration is not configured; returning no connected assets",
			"namespace", namespace, "connection_id", connectionID)
		app.writeConnectedAssets(w, r, assets)
		return
	}

	client := app.bffClientFactory.CreateClient(bffclient.BFFTargetDataRegistry, identity.Token)
	if client == nil {
		app.connectedAssetsErrorResponse(w, r, namespace, connectionID, fmt.Errorf("data registry client is unavailable"))
		return
	}

	timeout := time.Duration(app.config.BFFDataRegistryTimeoutSeconds) * time.Second
	if timeout <= 0 {
		timeout = defaultConnectedAssetsTimeout
	}
	lookupCtx, cancel := context.WithTimeout(r.Context(), timeout)
	connectedAssets, err := app.repositories.ConnectionAssets.List(lookupCtx, client, namespace, connectionID)
	cancel()
	if r.Context().Err() != nil {
		return
	}
	if err != nil {
		app.connectedAssetsErrorResponse(w, r, namespace, connectionID, err)
		return
	}
	if connectedAssets != nil {
		assets = connectedAssets
	}
	app.writeConnectedAssets(w, r, assets)
}

func (app *App) writeConnectedAssets(w http.ResponseWriter, r *http.Request, assets []models.ConnectedAsset) {
	if err := app.WriteJSON(w, http.StatusOK, ConnectedAssetsEnvelope{Data: assets}, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func (app *App) connectedAssetsErrorResponse(w http.ResponseWriter, r *http.Request, namespace, connectionID string, err error) {
	app.logConnectedAssetsFailure(namespace, connectionID, err)
	status := http.StatusBadGateway
	code := "DATA_REGISTRY_LOOKUP_FAILED"
	message := "Unable to load connected assets from Data Registry."
	if clientErr, ok := errors.AsType[*bffclient.BFFClientError](err); ok && clientErr.Code == bffclient.ErrCodeForbidden {
		status = http.StatusForbidden
		code = "403"
		message = "Access forbidden"
	}
	app.errorResponse(w, r, &HTTPError{
		StatusCode: status,
		Error: ErrorPayload{
			Code:    code,
			Message: message,
		},
	})
}

// logConnectedAssetsFailure records a sanitized failure reason. Upstream error
// messages can include response bodies, so only the classified client error
// code and status are logged.
func (app *App) logConnectedAssetsFailure(namespace, connectionID string, err error) {
	code := "lookup_failed"
	status := 0
	if clientErr, ok := errors.AsType[*bffclient.BFFClientError](err); ok {
		code = clientErr.Code
		status = clientErr.StatusCode
	} else if _, ok := errors.AsType[*repositories.InvalidUpstreamResponseError](err); ok {
		code = "INVALID_RESPONSE"
		status = http.StatusBadGateway
	}
	app.logger.Warn("Failed to load connected assets",
		"namespace", namespace, "connection_id", connectionID, "reason", code, "status", status)
}
