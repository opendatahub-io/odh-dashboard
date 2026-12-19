package api

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/constants"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/bffclient"
	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/models"
)

const ConnectionAssetsPath = ApiPathPrefix + "/connections/:id/assets"

type ConnectionAssetsEnvelope Envelope[models.ConnectionAssets, None]

func (app *App) GetConnectionAssetsHandler(w http.ResponseWriter, r *http.Request, params httprouter.Params) {
	if r.Context().Err() != nil {
		return
	}
	namespace := r.URL.Query().Get(string(constants.NamespaceHeaderParameterKey))
	if err := validateNamespace(namespace); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	if err := validateID("path parameter", "id", params.ByName("id")); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	identity, ok := r.Context().Value(constants.RequestIdentityKey).(*k8s.RequestIdentity)
	if !ok || identity == nil || identity.Token == "" {
		app.errorResponse(w, r, &HTTPError{StatusCode: http.StatusUnauthorized, Error: ErrorPayload{Code: "401", Message: "A user token is required for Data Registry lookup"}})
		return
	}
	if !app.authorizeNamespace(w, r, namespace, identity, "get", "data-connections") {
		return
	}
	if app.bffClientFactory == nil || !app.bffClientFactory.IsTargetConfigured(bffclient.BFFTargetDataRegistry) {
		app.registryLookupError(w, r, http.StatusServiceUnavailable, "REGISTRY_UNAVAILABLE", "Data Registry is unavailable")
		return
	}
	if app.config.MockBFFClients {
		assets := mockConnectionAssets(strings.ToLower(params.ByName("id")))
		if err := app.WriteJSON(w, http.StatusOK, ConnectionAssetsEnvelope{Data: assets}, nil); err != nil {
			app.serverErrorResponse(w, r, err)
		}
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), time.Duration(app.config.BFFDataRegistryTimeoutSeconds)*time.Second)
	defer cancel()
	parentContext := r.Context()
	handler := func(w http.ResponseWriter, lookupRequest *http.Request, params httprouter.Params) {
		app.getConnectionAssets(w, lookupRequest, params, parentContext)
	}
	bffclient.AttachBFFClient(app.bffClientFactory, bffclient.BFFTargetDataRegistry)(handler)(w, r.WithContext(ctx), params)
}

func (app *App) getConnectionAssets(w http.ResponseWriter, r *http.Request, params httprouter.Params, parentContext context.Context) {
	if parentContext.Err() != nil {
		return
	}
	client := bffclient.GetClient(r.Context(), bffclient.BFFTargetDataRegistry)
	if client == nil {
		app.registryLookupError(w, r, http.StatusServiceUnavailable, "REGISTRY_UNAVAILABLE", "Data Registry is unavailable")
		return
	}
	namespace := r.URL.Query().Get(string(constants.NamespaceHeaderParameterKey))
	path := "/" + url.PathEscape(namespace) + "/connections/dch/" + url.PathEscape(strings.ToLower(params.ByName("id"))) + "/assets"
	var assets models.ConnectionAssets
	err := client.Call(r.Context(), http.MethodGet, path, nil, &assets)
	// Stop writing if the caller has gone away, while retaining timeout errors
	// when only the supplementary lookup's deadline expires.
	if parentContext.Err() != nil {
		return
	}
	if err != nil {
		status, code, message := http.StatusBadGateway, "REGISTRY_LOOKUP_FAILED", "Data Registry lookup failed"
		var upstream *bffclient.BFFClientError
		switch {
		case errors.Is(r.Context().Err(), context.DeadlineExceeded):
			status, code, message = http.StatusGatewayTimeout, "REGISTRY_TIMEOUT", "Data Registry lookup timed out"
		case errors.As(err, &upstream):
			switch upstream.Code {
			case bffclient.ErrCodeConnectionFailed, bffclient.ErrCodeNotConfigured, bffclient.ErrCodeServerUnavailable:
				status, code, message = http.StatusServiceUnavailable, "REGISTRY_UNAVAILABLE", "Data Registry is unavailable"
			case bffclient.ErrCodeTimeout:
				status, code, message = http.StatusGatewayTimeout, "REGISTRY_TIMEOUT", "Data Registry lookup timed out"
			case bffclient.ErrCodeBadRequest, bffclient.ErrCodeUnauthorized, bffclient.ErrCodeForbidden, bffclient.ErrCodeNotFound:
				status = upstream.StatusCode
				code, message = strconv.Itoa(status), "Data Registry lookup: "+http.StatusText(status)
			}
		}
		app.registryLookupError(w, r, status, code, message)
		return
	}
	// An empty HTTP body bypasses JSON decoding in the generic inter-BFF client.
	if assets.Assets == nil {
		app.registryLookupError(w, r, http.StatusBadGateway, "REGISTRY_LOOKUP_FAILED", "Data Registry returned an invalid response")
		return
	}
	if err := app.WriteJSON(w, http.StatusOK, ConnectionAssetsEnvelope{Data: assets}, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func (app *App) registryLookupError(w http.ResponseWriter, r *http.Request, status int, code, message string) {
	// Do not log the generic client's raw error: it may contain upstream response bodies.
	app.logger.Warn("Data Registry connection-assets lookup failed", "status", status, "code", code)
	app.errorResponse(w, r, &HTTPError{StatusCode: status, Error: ErrorPayload{Code: code, Message: message}})
}
