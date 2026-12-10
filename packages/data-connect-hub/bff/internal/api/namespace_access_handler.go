package api

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/constants"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/repositories"

	"github.com/julienschmidt/httprouter"
)

const maxNamespaceAccessChecks = 8

type NamespaceAccessRequest struct {
	Checks []NamespaceAccessCheck `json:"checks"`
}

type NamespaceAccessCheck struct {
	Verb     string `json:"verb"`
	Group    string `json:"group"`
	Resource string `json:"resource"`
}

var allowedNamespaceAccessVerbs = map[string]struct{}{
	"get":    {},
	"list":   {},
	"create": {},
	"update": {},
	"patch":  {},
	"delete": {},
}

func toRepositoryAccessChecks(request NamespaceAccessRequest) ([]repositories.NamespaceAccessCheck, error) {
	if len(request.Checks) == 0 {
		return nil, fmt.Errorf("checks must contain at least one access check")
	}
	if len(request.Checks) > maxNamespaceAccessChecks {
		return nil, fmt.Errorf("checks must contain at most %d access checks", maxNamespaceAccessChecks)
	}

	checks := make([]repositories.NamespaceAccessCheck, 0, len(request.Checks))
	for index, check := range request.Checks {
		verb := strings.TrimSpace(check.Verb)
		group := strings.TrimSpace(check.Group)
		resource := strings.TrimSpace(check.Resource)
		if _, ok := allowedNamespaceAccessVerbs[verb]; !ok {
			return nil, fmt.Errorf("checks[%d].verb %q is not supported", index, check.Verb)
		}
		if group == "" || len(group) > 253 {
			return nil, fmt.Errorf("checks[%d].group must be between 1 and 253 characters", index)
		}
		if resource == "" || len(resource) > 253 {
			return nil, fmt.Errorf("checks[%d].resource must be between 1 and 253 characters", index)
		}
		checks = append(checks, repositories.NamespaceAccessCheck{
			Verb:     verb,
			Group:    group,
			Resource: resource,
		})
	}
	return checks, nil
}

func (app *App) GetNamespacesWithAccessHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()
	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	var request NamespaceAccessRequest
	if err := app.ReadJSON(w, r, &request); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	checks, err := toRepositoryAccessChecks(request)
	if err != nil {
		app.badRequestResponse(w, r, err)
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}
	namespaces, err := app.repositories.Namespace.GetNamespacesWithAccess(ctx, client, identity, checks)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	if err := app.WriteJSON(w, http.StatusOK, NamespacesEnvelope{Data: namespaces}, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}
