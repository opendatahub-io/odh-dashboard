package handlers

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"

	apierrors "k8s.io/apimachinery/pkg/api/errors"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	"github.com/kubeflow/hub/ui/bff/internal/constants"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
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
		writeMcpForbidden(app, w, r, namespace, models.McpMissingPermission{Verb: verb, Resource: mcpServersResource})
		return false
	}

	return true
}

type configMapsAccessChecker interface {
	UserCanCreateConfigMaps(ctx context.Context, client k8s.KubernetesClientInterface, identity *k8s.RequestIdentity, namespace string) (bool, error)
	CallerCanCreateConfigMaps(ctx context.Context, client k8s.KubernetesClientInterface, namespace string) (bool, error)
}

var newConfigMapsAccessChecker = func(app *api.App) configMapsAccessChecker {
	if app != nil && app.Config().MockK8Client {
		return redhatrepos.StaticMcpConfigMapAccessChecker{Allowed: true}
	}
	return redhatrepos.NewMcpConfigMapAccessChecker()
}

// requireConfigMapsCreateAccess checks that the requesting user may create ConfigMaps in the
// namespace, for every auth method. Use it when the answer is all the handler gives: nothing
// is created afterwards that the K8s API server could refuse.
func requireConfigMapsCreateAccess(app *api.App, w http.ResponseWriter, r *http.Request, checker configMapsAccessChecker, namespace string) bool {
	client, ok := getKubernetesClient(app, w, r)
	if !ok {
		return false
	}

	var allowed bool
	var err error
	if app.Config().AuthMethod == config.AuthMethodInternal {
		identity, ok := r.Context().Value(constants.RequestIdentityKey).(*k8s.RequestIdentity)
		if !ok || identity == nil {
			app.BadRequest(w, r, fmt.Errorf("missing RequestIdentity in context"))
			return false
		}
		allowed, err = checker.UserCanCreateConfigMaps(r.Context(), client, identity, namespace)
	} else {
		allowed, err = checker.CallerCanCreateConfigMaps(r.Context(), client, namespace)
	}
	if err != nil {
		app.Logger().Error("ConfigMap access check failed",
			slog.String("namespace", namespace),
			slog.Any("error", err),
		)
		// Not a denial: the check could not be made, so the caller should try again.
		app.ServerError(w, r, fmt.Errorf("access check failed for create configmaps in %s: %w", namespace, err))
		return false
	}
	if !allowed {
		writeMcpForbidden(app, w, r, namespace, models.McpMissingPermission{Verb: "create", Resource: configMapsResource})
		return false
	}
	return true
}

// requireConfigMapsCreateAccessForInternalAuth is requireConfigMapsCreateAccess for a handler
// that goes on to create the ConfigMap. Like requireMcpDeploymentAccess, it only checks for
// the "internal" auth method; with user tokens the K8s API server enforces it on create.
func requireConfigMapsCreateAccessForInternalAuth(app *api.App, w http.ResponseWriter, r *http.Request, checker configMapsAccessChecker, namespace string) bool {
	if app.Config().AuthMethod != config.AuthMethodInternal {
		return true
	}
	return requireConfigMapsCreateAccess(app, w, r, checker, namespace)
}

const (
	mcpServersResource = "mcpservers"
	configMapsResource = "configmaps"
)

// mcpForbiddenEnvelope is the 403 body of the MCP deploy endpoints. app.Forbidden answers
// "Access forbidden" whatever it is given, which leaves the user unable to tell which
// permission to ask for.
type mcpForbiddenEnvelope struct {
	Error mcpForbiddenError `json:"error"`
}

type mcpForbiddenError struct {
	Code              string                       `json:"code"`
	Message           string                       `json:"message"`
	MissingPermission *models.McpMissingPermission `json:"missingPermission,omitempty"`
}

func mcpForbiddenMessage(missing models.McpMissingPermission) string {
	switch {
	case missing.Verb == "create" && missing.Resource == mcpServersResource:
		return "You don't have permission to create MCP servers in this project."
	case missing.Verb == "get" && missing.Resource == configMapsResource:
		return "You don't have permission to view ConfigMaps in this project. Deploying this MCP server checks which of its ConfigMaps the project already has."
	case missing.Verb == "create" && missing.Resource == configMapsResource:
		return "You don't have permission to create ConfigMaps in this project. Deploying this MCP server creates a ConfigMap for its MCP gateway or for the catalog's default settings."
	}
	return "Access forbidden"
}

func writeMcpForbidden(app *api.App, w http.ResponseWriter, r *http.Request, namespace string, missing models.McpMissingPermission) {
	app.Logger().Warn("MCP access denied",
		slog.String("verb", missing.Verb),
		slog.String("resource", missing.Resource),
		slog.String("namespace", namespace),
		slog.String("method", r.Method),
		slog.String("uri", r.URL.RequestURI()),
	)
	body := mcpForbiddenEnvelope{Error: mcpForbiddenError{
		Code:              strconv.Itoa(http.StatusForbidden),
		Message:           mcpForbiddenMessage(missing),
		MissingPermission: &missing,
	}}
	if err := app.WriteJSON(w, http.StatusForbidden, body, nil); err != nil {
		app.LogError(r, err)
		w.WriteHeader(http.StatusForbidden)
	}
}

// forbiddenResource returns the resource a Kubernetes "forbidden" error is about.
func forbiddenResource(err error) (string, bool) {
	var status apierrors.APIStatus
	if !apierrors.IsForbidden(err) || !errors.As(err, &status) {
		return "", false
	}
	details := status.Status().Details
	if details == nil || details.Kind == "" {
		return "", false
	}
	return details.Kind, true
}

// refusedVerb is the verb of the call a failed create comes from: the lookup of an object
// before anything is made, or the create itself.
func refusedVerb(err error) string {
	var lookup *redhatrepos.McpLookupError
	if errors.As(err, &lookup) {
		return "get"
	}
	return "create"
}
