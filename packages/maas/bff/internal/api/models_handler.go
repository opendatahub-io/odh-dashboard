package api

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

var forwardedModelsHeaders = []string{"X-MaaS-Return-All-Models"}

// ListModelsHandler handles GET /api/v1/models
// Returns a list of available MaaS models
func ListModelsHandler(app *App, w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()
	// Preserve Gen-AI model enrichment without forwarding gateway identity headers.
	// The MaaS client derives Authorization from the authenticated context.
	headers := make(http.Header)
	for _, h := range forwardedModelsHeaders {
		for _, value := range r.Header.Values(h) {
			headers.Add(h, value)
		}
	}
	modelsList, err := app.repositories.Models.ListModels(ctx, headers)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	// The maas-api catalog is membership-scoped, so a MaaS admin resolving another
	// user's key (e.g. the Access details modal) sees an empty catalog for models on
	// subscriptions they are not a member of. Merge in the K8s MaaSModelRef inventory
	// for admin callers so those models resolve with their base URL and model ID.
	// The Gen-AI inter-BFF enrichment path is excluded to keep consumer model
	// pickers membership-scoped.
	if len(headers.Values("X-MaaS-Return-All-Models")) == 0 {
		modelsList, err = mergeAdminModelRefs(app, r, modelsList)
		if err != nil {
			app.serverErrorResponse(w, r, err)
			return
		}
	}

	response := Envelope[models.MaaSModelsResponse, None]{
		Data: models.MaaSModelsResponse{
			Object: "list",
			Data:   modelsList,
		},
	}

	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// mergeAdminModelRefs appends K8s MaaSModelRef-derived models to the catalog when the
// caller is a MaaS admin. Non-admins receive the catalog unchanged. Catalog entries
// take precedence over K8s entries so member admins do not see duplicates.
func mergeAdminModelRefs(app *App, r *http.Request, catalog []models.MaaSModel) ([]models.MaaSModel, error) {
	isAdmin, err := isMaasAdminCheck(app, r)
	if err != nil || !isAdmin {
		return catalog, err
	}

	refs, err := app.repositories.MaaSModelRefs.ListMaaSModelRefs(r.Context())
	if err != nil {
		return nil, fmt.Errorf("list MaaSModelRefs for admin model catalog merge: %w", err)
	}
	return mergeCatalogWithK8sModelRefs(catalog, refs), nil
}

// mergeCatalogWithK8sModelRefs appends catalog-shaped models derived from K8s
// MaaSModelRef summaries, skipping refs that duplicate a catalog entry (by id or
// owned_by) or expose no endpoint (they cannot provide connection details).
// owned_by is set to "namespace/name" so frontend resolvers can match subscription
// model refs without cross-namespace guessing.
//
// The id and URL derivations mirror maas-api's canonical conversion
// (maas-api/internal/models/maasmodelref.go maasModelRefToModel): the model ID is
// status.resolvedModelAlias (the client-facing identifier inference requests
// expect) falling back to the CR name, and the URL prefers the shared gateway
// hostname from status.httpRouteHostnames, falling back to a scheme-normalized,
// path-stripped status.endpoint. Keep this in sync with that conversion.
func mergeCatalogWithK8sModelRefs(catalog []models.MaaSModel, refs []models.MaaSModelRefSummary) []models.MaaSModel {
	catalogIDs := make(map[string]bool, len(catalog))
	catalogOwnedBy := make(map[string]bool, len(catalog))
	for _, model := range catalog {
		catalogIDs[model.ID] = true
		catalogOwnedBy[model.OwnedBy] = true
	}

	merged := catalog
	for _, ref := range refs {
		modelID := k8sModelRefID(ref)
		baseURL := k8sModelRefURL(ref)
		if baseURL == "" || catalogIDs[modelID] || catalogOwnedBy[ref.Namespace+"/"+ref.Name] {
			continue
		}
		merged = append(merged, models.MaaSModel{
			ID:      modelID,
			Object:  "model",
			OwnedBy: ref.Namespace + "/" + ref.Name,
			Ready:   ref.Phase == "Ready",
			URL:     baseURL,
			ModelDetails: &models.MaaSModelDetails{
				DisplayName:       ref.DisplayName,
				Description:       ref.Description,
				ModelCapabilities: ref.ModelCapabilities,
			},
		})
	}
	return merged
}

// k8sModelRefID returns the client-facing model identifier for a MaaSModelRef,
// mirroring maas-api: status.resolvedModelAlias when populated (the
// publishers/{namespace}/models/{name} form for LLMInferenceService-backed models,
// or the ExternalModel's spec.modelName), falling back to the CR name.
func k8sModelRefID(ref models.MaaSModelRefSummary) string {
	if ref.ResolvedModelAlias != "" {
		return ref.ResolvedModelAlias
	}
	return ref.Name
}

// k8sModelRefURL returns the gateway base URL for a MaaSModelRef, mirroring
// maas-api: prefer https://status.httpRouteHostnames[0]; otherwise normalize
// status.endpoint to an https base URL with the path stripped (the gateway
// serves model paths below the base URL). Returns "" when neither is available.
func k8sModelRefURL(ref models.MaaSModelRefSummary) string {
	if len(ref.HTTPRouteHostnames) > 0 && ref.HTTPRouteHostnames[0] != "" {
		return "https://" + ref.HTTPRouteHostnames[0]
	}
	if ref.Endpoint == "" {
		return ""
	}
	endpoint := ref.Endpoint
	if strings.HasPrefix(endpoint, "//") {
		endpoint = "https:" + endpoint
	} else if !strings.Contains(endpoint, "://") && !strings.HasPrefix(endpoint, "/") {
		endpoint = "https://" + endpoint
	}
	parsed, err := url.Parse(endpoint)
	if err != nil {
		return ""
	}
	if strings.EqualFold(parsed.Scheme, "http") {
		parsed.Scheme = "https"
	}
	parsed.Path = ""
	parsed.RawPath = ""
	parsed.RawQuery = ""
	parsed.ForceQuery = false
	parsed.Fragment = ""
	parsed.RawFragment = ""
	return parsed.String()
}
