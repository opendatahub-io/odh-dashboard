package handlers

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	"github.com/kubeflow/hub/ui/bff/internal/constants"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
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

// readsAsCaller reports whether Kubernetes reads run with the requesting user's own token,
// so the API server enforces that user's permissions. With the "internal" auth method reads
// run as the BFF service account, and a handler must not read anything beyond what it has
// checked the user's access to. In mock mode reads go to a fake cluster, which has nothing
// to protect.
func readsAsCaller(app *api.App) bool {
	return app.Config().MockK8Client || app.Config().AuthMethod != config.AuthMethodInternal
}

// requireMcpServersAccess checks that the requesting user has the given verb on
// mcpservers in the namespace, for every auth method. Use it when the handler reads
// data with the BFF service account instead of the user's token, so the K8s API
// server cannot enforce the user's permissions.
func requireMcpServersAccess(app *api.App, w http.ResponseWriter, r *http.Request, namespace, verb string) bool {
	client, err := app.KubernetesClientFactory().GetClient(r.Context())
	if err != nil {
		app.ServerError(w, r, fmt.Errorf("failed to get Kubernetes client for MCP access check: %w", err))
		return false
	}
	if client == nil {
		app.ServerError(w, r, fmt.Errorf("kubernetes client factory returned nil client without error"))
		return false
	}

	identity, ok := r.Context().Value(constants.RequestIdentityKey).(*k8s.RequestIdentity)
	if !ok || identity == nil {
		app.BadRequest(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return false
	}

	allowed, err := client.CanVerbMcpServersInNamespace(r.Context(), identity, namespace, verb)
	if err != nil {
		app.Logger().Error("MCP server access check failed",
			slog.String("user", identity.UserID),
			slog.String("verb", verb),
			slog.String("namespace", namespace),
			slog.Any("error", err),
		)
		// Not a denial: the check could not be made, so the caller should try again.
		app.ServerError(w, r, fmt.Errorf("access check failed for %s mcpservers in %s: %w", verb, namespace, err))
		return false
	}

	if !allowed {
		app.Logger().Warn("MCP server access denied",
			slog.String("user", identity.UserID),
			slog.String("verb", verb),
			slog.String("namespace", namespace),
		)
		app.Forbidden(w, r, fmt.Sprintf("user %s cannot %s mcpservers in namespace %s", identity.UserID, verb, namespace))
		return false
	}

	return true
}

type configMapsAccessChecker interface {
	CanCreateConfigMaps(ctx context.Context, client k8s.KubernetesClientInterface, identity *k8s.RequestIdentity, namespace string) (bool, error)
}

// requireConfigMapsCreateAccess checks that the requesting user may create ConfigMaps in
// the namespace. Like requireMcpDeploymentAccess, it only runs for the "internal" auth
// method; with user tokens the K8s API server enforces it on create.
func requireConfigMapsCreateAccess(app *api.App, w http.ResponseWriter, r *http.Request, checker configMapsAccessChecker, client k8s.KubernetesClientInterface, namespace string) bool {
	if app.Config().AuthMethod != config.AuthMethodInternal {
		return true
	}

	identity, ok := r.Context().Value(constants.RequestIdentityKey).(*k8s.RequestIdentity)
	if !ok || identity == nil {
		app.BadRequest(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return false
	}

	allowed, err := checker.CanCreateConfigMaps(r.Context(), client, identity, namespace)
	if err != nil {
		app.Logger().Error("ConfigMap access check failed",
			slog.String("user", identity.UserID),
			slog.String("namespace", namespace),
			slog.Any("error", err),
		)
		app.ServerError(w, r, fmt.Errorf("access check failed for create configmaps in %s: %w", namespace, err))
		return false
	}
	if !allowed {
		app.Forbidden(w, r, fmt.Sprintf("user %s cannot create configmaps in namespace %s", identity.UserID, namespace))
		return false
	}
	return true
}
