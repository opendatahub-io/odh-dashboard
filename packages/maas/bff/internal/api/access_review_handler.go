package api

import (
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/julienschmidt/httprouter"
	k8s "github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
)

// AccessReviewHandler handles POST /api/v1/access-review
// It performs a SelfSubjectAccessReview for the caller's token against the
// requested resource attributes (group, resource, verb, namespace, name).
func AccessReviewHandler(app *App, w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	if requestToken(r) == "" {
		app.badRequestResponse(w, r, fmt.Errorf("no authentication token found in Authorization or x-forwarded-access-token headers"))
		return
	}

	var req AccessReviewRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		app.badRequestResponse(w, r, fmt.Errorf("invalid request body: %w", err))
		return
	}

	if req.Group == "" || req.Resource == "" || req.Verb == "" {
		app.badRequestResponse(w, r, fmt.Errorf("group, resource and verb are required"))
		return
	}

	token := requestToken(r)
	client, err := k8s.NewTokenKubernetesClient(token, app.logger)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to create Kubernetes client: %w", err))
		return
	}

	allowed, err := client.CheckResourceAccess(r.Context(), req.Group, req.Resource, req.Verb, req.Namespace, req.Name)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	responseEnvelope := Envelope[AccessReviewResult, None]{
		Data: AccessReviewResult{Allowed: allowed},
	}

	if err := app.WriteJSON(w, http.StatusOK, responseEnvelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}
