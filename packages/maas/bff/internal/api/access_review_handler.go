package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/julienschmidt/httprouter"
	authv1 "k8s.io/api/authorization/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"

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

		client, err := app.kubernetesClientFactory.GetClient(r.Context())
		if err != nil {
			app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
			return
		}

		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
		defer cancel()

		allowed, err = checkSubjectAccess(ctx, client, identity, req.Group, req.Resource, req.Verb, req.Namespace, req.Name)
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

		client, err := k8s.NewTokenKubernetesClient(identity.Token, app.logger)
		if err != nil {
			app.serverErrorResponse(w, r, fmt.Errorf("failed to create Kubernetes client: %w", err))
			return
		}

		var err2 error
		allowed, err2 = client.CheckResourceAccess(r.Context(), req.Group, req.Resource, req.Verb, req.Namespace, req.Name)
		if err2 != nil {
			app.serverErrorResponse(w, r, err2)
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

func checkSubjectAccess(ctx context.Context, client k8s.KubernetesClientInterface, identity *k8s.RequestIdentity, group, resource, verb, namespace, name string) (bool, error) {
	sar := &authv1.SubjectAccessReview{
		Spec: authv1.SubjectAccessReviewSpec{
			User:   identity.UserID,
			Groups: identity.Groups,
			ResourceAttributes: &authv1.ResourceAttributes{
				Group:     group,
				Resource:  resource,
				Verb:      verb,
				Namespace: namespace,
				Name:      name,
			},
		},
	}

	resp, err := client.GetKubeClient().AuthorizationV1().SubjectAccessReviews().Create(ctx, sar, metav1.CreateOptions{})
	if err != nil {
		return false, fmt.Errorf("failed to perform access review: %w", err)
	}

	return resp.Status.Allowed, nil
}
