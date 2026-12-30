package api

import (
	"context"
	"fmt"
	"net/http"
	"strings"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/constants"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/models"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/repositories"

	"github.com/julienschmidt/httprouter"
)

const maxNamespaceAccessChecks = 8

// A variable so tests can shorten the request budget.
var namespaceAccessRequestTimeout = config.DefaultNamespaceAccessTimeout

type NamespaceAccessRequest struct {
	Checks []NamespaceAccessCheck `json:"checks"`
}

type NamespaceAccessCheck struct {
	Verb     string  `json:"verb"`
	Group    *string `json:"group"`
	Resource string  `json:"resource"`
}

type NamespaceAccessFailure struct {
	Namespace string `json:"namespace"`
	Verb      string `json:"verb"`
	Group     string `json:"group"`
	Resource  string `json:"resource"`
	Message   string `json:"message"`
}

type NamespaceAccessMetadata struct {
	FailedChecks []NamespaceAccessFailure `json:"failedChecks"`
}

type NamespacesWithAccessEnvelope Envelope[[]models.NamespaceModel, NamespaceAccessMetadata]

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

	type checkKey struct {
		verb     string
		group    string
		resource string
	}
	checks := make([]repositories.NamespaceAccessCheck, 0, len(request.Checks))
	seen := make(map[checkKey]struct{}, len(request.Checks))
	for index, check := range request.Checks {
		verb := strings.TrimSpace(check.Verb)
		if check.Group == nil {
			return nil, fmt.Errorf("checks[%d].group is required", index)
		}
		// The core API group is the empty string; allow it explicitly while still requiring the
		// field to be present in the request.
		group := strings.TrimSpace(*check.Group)
		resource := strings.TrimSpace(check.Resource)
		if _, ok := allowedNamespaceAccessVerbs[verb]; !ok {
			return nil, fmt.Errorf("checks[%d].verb %q is not supported", index, check.Verb)
		}
		if len(group) > 253 {
			return nil, fmt.Errorf("checks[%d].group must be at most 253 characters", index)
		}
		if resource == "" || len(resource) > 253 {
			return nil, fmt.Errorf("checks[%d].resource must be between 1 and 253 characters", index)
		}
		key := checkKey{verb: verb, group: group, resource: resource}
		if _, duplicate := seen[key]; duplicate {
			continue
		}
		seen[key] = struct{}{}
		checks = append(checks, repositories.NamespaceAccessCheck{
			Verb:     verb,
			Group:    group,
			Resource: resource,
		})
	}
	return checks, nil
}

func (app *App) GetNamespacesWithAccessHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx, cancel := context.WithTimeout(r.Context(), namespaceAccessRequestTimeout)
	defer cancel()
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
	namespaces, failures, err := app.repositories.Namespace.GetNamespacesWithAccess(
		ctx, client, identity, checks,
	)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	metadata := NamespaceAccessMetadata{FailedChecks: make([]NamespaceAccessFailure, 0, len(failures))}
	for _, failure := range failures {
		detail := failure.Detail
		if detail == "" {
			detail = failure.Message
		}
		app.logger.Warn(
			"namespace access check failed",
			"namespace", failure.Namespace,
			"verb", failure.Verb,
			"group", failure.Group,
			"resource", failure.Resource,
			"error", detail,
		)
		metadata.FailedChecks = append(metadata.FailedChecks, NamespaceAccessFailure{
			Namespace: failure.Namespace,
			Verb:      failure.Verb,
			Group:     failure.Group,
			Resource:  failure.Resource,
			Message:   failure.Message,
		})
	}

	if err := app.WriteJSON(w, http.StatusOK, NamespacesWithAccessEnvelope{
		Data:     namespaces,
		Metadata: metadata,
	}, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}
