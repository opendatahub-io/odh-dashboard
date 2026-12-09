package handlers

import (
	"fmt"
	"log/slog"
	"net/http"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	"github.com/kubeflow/hub/ui/bff/internal/constants"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
)

// requireMcpDeploymentAccess performs a permission check to verify that the
// requesting user has the given verb on mcpservers in the target namespace.
// SAR is only performed when the auth method is "internal" (in-cluster service
// account). For user-token auth the K8s API server enforces authorization via
// the user's own bearer token, so no server-side SAR is needed.
func requireMcpDeploymentAccess(app *api.App, w http.ResponseWriter, r *http.Request, namespace, verb string) bool {
	if app.Config().AuthMethod != config.AuthMethodInternal {
		return true
	}
	return requireMcpServersAccess(app, w, r, namespace, verb)
}

// mcpServersAccess asks whether the user has the verb on mcpservers in the namespace, for every auth method.
func mcpServersAccess(app *api.App, r *http.Request, namespace, verb string) (bool, error) {
	client, err := app.KubernetesClientFactory().GetClient(r.Context())
	if err != nil {
		return false, fmt.Errorf("failed to get Kubernetes client for MCP access check: %w", err)
	}
	if client == nil {
		return false, fmt.Errorf("kubernetes client factory returned nil client without error")
	}

	identity, ok := r.Context().Value(constants.RequestIdentityKey).(*k8s.RequestIdentity)
	if !ok || identity == nil {
		return false, errMissingRequestIdentity
	}

	allowed, err := client.CanVerbMcpServersInNamespace(r.Context(), identity, namespace, verb)
	if err != nil {
		app.Logger().Error("MCP server access check failed",
			slog.String("user", identity.UserID),
			slog.String("verb", verb),
			slog.String("namespace", namespace),
			slog.Any("error", err),
		)
		return false, fmt.Errorf("access check failed for %s mcpservers in %s: %w", verb, namespace, err)
	}
	return allowed, nil
}

// requireMcpServersAccess checks that the requesting user has the given verb on
// mcpservers in the namespace, for every auth method. Use it when the handler reads
// data with the BFF service account instead of the user's token, so the K8s API
// server cannot enforce the user's permissions.
func requireMcpServersAccess(app *api.App, w http.ResponseWriter, r *http.Request, namespace, verb string) bool {
	allowed, err := mcpServersAccess(app, r, namespace, verb)
	permission := models.McpMissingPermission{Verb: verb, Resource: k8s.McpServerResource}
	return writeMcpAccessAnswer(app, w, r, namespace, permission, mcpServersForbiddenMessage(verb), allowed, err)
}
