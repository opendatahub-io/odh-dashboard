package handlers

import (
	"errors"
	"log/slog"
	"net/http"
	"strconv"

	apierrors "k8s.io/apimachinery/pkg/api/errors"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/models"
)

var errMissingRequestIdentity = errors.New("missing RequestIdentity in context")

// writeMcpAccessAnswer writes the error for an access check that did not pass and reports whether it passed.
func writeMcpAccessAnswer(app *api.App, w http.ResponseWriter, r *http.Request, namespace string, permission models.McpMissingPermission, message string, allowed bool, err error) bool {
	switch {
	case errors.Is(err, errMissingRequestIdentity):
		app.BadRequest(w, r, err)
	case apierrors.IsUnauthorized(err):
		// As mcpDeploymentErrorStatus: a token the API server rejects is a 403 on these endpoints.
		app.Forbidden(w, r, err.Error())
	case err != nil:
		// Not a denial: the check could not be made, so the caller should try again.
		app.ServerError(w, r, err)
	case !allowed:
		writeMcpForbidden(app, w, r, namespace, permission, message)
	default:
		return true
	}
	return false
}

// mcpForbiddenEnvelope is the 403 body: app.Forbidden answers "Access forbidden", which names no permission.
type mcpForbiddenEnvelope struct {
	Error mcpForbiddenError `json:"error"`
}

type mcpForbiddenError struct {
	Code              string                       `json:"code"`
	Message           string                       `json:"message"`
	MissingPermission *models.McpMissingPermission `json:"missingPermission,omitempty"`
}

// mcpServersForbiddenMessage is the 403 text for MCP servers, which the deploy modal shows as it is.
func mcpServersForbiddenMessage(verb string) string {
	if verb == "create" {
		return "You don't have permission to create MCP servers in this project."
	}
	return "Access forbidden"
}

// writeMcpForbidden answers 403 for a permission the caller is known to lack.
func writeMcpForbidden(app *api.App, w http.ResponseWriter, r *http.Request, namespace string, missing models.McpMissingPermission, message string) {
	app.Logger().Warn("MCP access denied",
		slog.String("verb", missing.Verb),
		slog.String("resource", missing.Resource),
		slog.String("namespace", namespace),
		slog.String("method", r.Method),
		slog.String("uri", r.URL.RequestURI()),
	)
	writeMcpForbiddenBody(app, w, r, message, &missing)
}

func writeMcpForbiddenBody(app *api.App, w http.ResponseWriter, r *http.Request, message string, missing *models.McpMissingPermission) {
	body := mcpForbiddenEnvelope{Error: mcpForbiddenError{
		Code:              strconv.Itoa(http.StatusForbidden),
		Message:           message,
		MissingPermission: missing,
	}}
	if err := app.WriteJSON(w, http.StatusForbidden, body, nil); err != nil {
		app.LogError(r, err)
		w.WriteHeader(http.StatusForbidden)
	}
}

// kubernetesStatusMessage is the API server's own message, or the error's text for any other error.
func kubernetesStatusMessage(err error) string {
	var status apierrors.APIStatus
	if errors.As(err, &status) && status.Status().Message != "" {
		return status.Status().Message
	}
	return err.Error()
}
