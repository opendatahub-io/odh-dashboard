package api

import (
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/julienschmidt/httprouter"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	k8s "github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
)

// AccessReviewHandler handles POST /api/v1/access-review
// It performs an access review for the caller against the requested resource
// attributes (group, resource, verb, namespace, name). For user_token deployments
// it uses SelfSubjectAccessReview with the caller token; for internal deployments
// it uses SubjectAccessReview with the kubeflow-userid/groups identity so
// identity-only callers are not rejected.
func AccessReviewHandler(app *App, w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	var req AccessReviewRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		app.badRequestResponse(w, r, fmt.Errorf("invalid request body: %w", err))
		return
	}

	if req.Resource == "" || req.Verb == "" {
		app.badRequestResponse(w, r, fmt.Errorf("resource and verb are required"))
		return
	}

	var allowed bool

	if app.config.AuthMethod == config.AuthMethodInternal {
		identityVal := r.Context().Value(constants.RequestIdentityKey)
		identity, ok := identityVal.(*k8s.RequestIdentity)
		if !ok || identity == nil || identity.UserID == "" {
			app.badRequestResponse(w, r, fmt.Errorf("no authentication identity found in kubeflow-userid header"))
			return
		}

		var err error
		allowed, err = app.repositories.AccessReview.CheckAccess(r.Context(), req.Group, req.Resource, req.Verb, req.Namespace, req.Name)
		if err != nil {
			app.serverErrorResponse(w, r, err)
			return
		}
	} else {
		identityVal := r.Context().Value(constants.RequestIdentityKey)
		identity, ok := identityVal.(*k8s.RequestIdentity)
		if !ok || identity == nil || identity.Token == "" {
			app.badRequestResponse(w, r, fmt.Errorf("no authentication token found in %s header", app.config.AuthTokenHeader))
			return
		}

		var err error
		allowed, err = app.repositories.AccessReview.CheckAccess(r.Context(), req.Group, req.Resource, req.Verb, req.Namespace, req.Name)
		if err != nil {
			app.serverErrorResponse(w, r, err)
			return
		}
	}

	responseEnvelope := Envelope[AccessReviewResult, None]{
		Data: AccessReviewResult{Allowed: allowed},
	}

	if err := app.WriteJSON(w, http.StatusOK, responseEnvelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}
