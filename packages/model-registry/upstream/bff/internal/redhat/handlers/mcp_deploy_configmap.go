package handlers

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	apierrors "k8s.io/apimachinery/pkg/api/errors"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	"github.com/kubeflow/hub/ui/bff/internal/constants"
	"github.com/kubeflow/hub/ui/bff/internal/integrations/httpclient"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

const mcpConfigMapsForbiddenMessage = "You don't have permission to create ConfigMaps in this project."

const mcpDeployConfigMapNameTaken = "A ConfigMap that deploying this MCP server creates already exists in this project."

const mcpDeployConfigMapName = "{name}"

type mcpDeployConfigMapTexts struct {
	kind       redhatrepos.McpDeployConfigMapKind
	reason     string
	nameTaken  string
	notCreated string
	serverKept string
}

type mcpDeployConfigMapKinds []mcpDeployConfigMapTexts

func (kinds mcpDeployConfigMapKinds) forbidden() string {
	message := mcpConfigMapsForbiddenMessage
	for _, texts := range kinds {
		message += " " + texts.reason
	}
	return message
}

func (kinds mcpDeployConfigMapKinds) For(err error) *mcpDeployConfigMapTexts {
	if len(kinds) == 0 {
		return nil
	}
	texts := kinds[0]
	var name string
	var failed *redhatrepos.McpDeployConfigMapError
	if errors.As(err, &failed) {
		name = failed.Name
		for _, candidate := range kinds {
			if candidate.kind == failed.Kind {
				texts = candidate
				break
			}
		}
	}
	if texts.nameTaken == "" {
		texts.nameTaken = mcpDeployConfigMapNameTaken
	}
	texts.nameTaken = strings.ReplaceAll(texts.nameTaken, mcpDeployConfigMapName, name)
	texts.notCreated = strings.ReplaceAll(texts.notCreated, mcpDeployConfigMapName, name)
	texts.serverKept = strings.ReplaceAll(texts.serverKept, mcpDeployConfigMapName, name)
	return &texts
}

type configMapsAccessChecker interface {
	UserCanVerbConfigMaps(ctx context.Context, client k8s.KubernetesClientInterface, identity *k8s.RequestIdentity, namespace, verb string) (bool, error)
	CallerCanVerbConfigMaps(ctx context.Context, client k8s.KubernetesClientInterface, namespace, verb string) (bool, error)
}

var newConfigMapsAccessChecker = func(app *api.App) configMapsAccessChecker {
	if app != nil && app.Config().MockK8Client {
		return redhatrepos.StaticMcpConfigMapAccessChecker{Allowed: true}
	}
	return redhatrepos.NewMcpConfigMapAccessChecker()
}

func configMapsAccess(app *api.App, r *http.Request, client k8s.KubernetesClientInterface, checker configMapsAccessChecker, namespace, verb string) (bool, error) {
	var allowed bool
	var err error
	if app.Config().AuthMethod == config.AuthMethodInternal {
		identity, ok := r.Context().Value(constants.RequestIdentityKey).(*k8s.RequestIdentity)
		if !ok || identity == nil {
			return false, errMissingRequestIdentity
		}
		allowed, err = checker.UserCanVerbConfigMaps(r.Context(), client, identity, namespace, verb)
	} else {
		allowed, err = checker.CallerCanVerbConfigMaps(r.Context(), client, namespace, verb)
	}
	if err != nil {
		app.Logger().Error("ConfigMap access check failed",
			slog.String("verb", verb),
			slog.String("namespace", namespace),
			slog.Any("error", err),
		)
		return false, fmt.Errorf("access check failed for %s configmaps in %s: %w", verb, namespace, err)
	}
	return allowed, nil
}

// requireConfigMapsCreateAccess checks up front what the API server enforces only after the MCPServer exists.
func requireConfigMapsCreateAccess(app *api.App, w http.ResponseWriter, r *http.Request, checker configMapsAccessChecker, namespace string, configMaps mcpDeployConfigMapKinds) bool {
	client, ok := getKubernetesClient(app, w, r)
	if !ok {
		return false
	}
	allowed, err := configMapsAccess(app, r, client, checker, namespace, "create")
	permission := models.McpMissingPermission{Verb: "create", Resource: redhatrepos.ConfigMapsResource}
	return writeMcpAccessAnswer(app, w, r, namespace, permission, configMaps.forbidden(), allowed, err)
}

func writeMcpCreateError(
	app *api.App,
	w http.ResponseWriter,
	r *http.Request,
	client k8s.KubernetesClientInterface,
	checker configMapsAccessChecker,
	namespace string,
	configMaps mcpDeployConfigMapKinds,
	err error,
) {
	texts := configMaps.For(err)
	var serverKept *redhatrepos.McpServerKeptError
	switch {
	case texts != nil && errors.As(err, &serverKept):
		writeMcpCreateServerKept(app, w, r, *texts, err)
	case apierrors.IsForbidden(err):
		writeMcpCreateForbidden(app, w, r, client, checker, namespace, configMaps, err)
	case texts != nil && errors.Is(err, redhatrepos.ErrMcpDeployConfigMapExists):
		app.Conflict(w, r, texts.nameTaken)
	default:
		handleMcpDeploymentError(app, w, r, err)
	}
}

// mcpForbiddenNamesBFF reports a 403 message that names a service account with internal auth: it is about the BFF's own.
func mcpForbiddenNamesBFF(app *api.App, err error) bool {
	return app.Config().AuthMethod == config.AuthMethodInternal && strings.Contains(kubernetesStatusMessage(err), "system:serviceaccount:")
}

func writeMcpCreateServerKept(app *api.App, w http.ResponseWriter, r *http.Request, texts mcpDeployConfigMapTexts, err error) {
	app.LogError(r, err)
	status := mcpDeploymentErrorStatus(err)
	message := texts.notCreated
	switch {
	case errors.Is(err, redhatrepos.ErrMcpDeployConfigMapExists):
		status, message = http.StatusConflict, texts.nameTaken
	case status == http.StatusConflict:
		message = err.Error()
	case status == http.StatusBadRequest, status == http.StatusForbidden && !mcpForbiddenNamesBFF(app, err):
		message = strings.TrimRight(kubernetesStatusMessage(err), ". ") + "."
	}
	body := api.ErrorEnvelope{Error: &httpclient.HTTPError{
		StatusCode: status,
		ErrorResponse: httpclient.ErrorResponse{
			Code:    strconv.Itoa(status),
			Message: message + " " + texts.serverKept,
		},
	}}
	if writeErr := app.WriteJSON(w, status, body, nil); writeErr != nil {
		app.LogError(r, writeErr)
		w.WriteHeader(status)
	}
}

// writeMcpCreateForbidden names a missing permission only when an access check does: quota and admission answer 403 too.
func writeMcpCreateForbidden(
	app *api.App,
	w http.ResponseWriter,
	r *http.Request,
	client k8s.KubernetesClientInterface,
	checker configMapsAccessChecker,
	namespace string,
	configMaps mcpDeployConfigMapKinds,
	createErr error,
) {
	missing, err := mcpCreateMissingPermission(app, r, client, checker, namespace, len(configMaps) > 0)
	switch {
	case mcpForbiddenNamesBFF(app, createErr) && (err != nil || missing == nil):
		app.Forbidden(w, r, createErr.Error())
	case err != nil:
		app.Logger().Warn("MCP deployment create refused by the API server, and the access checks after it failed",
			slog.String("namespace", namespace),
			slog.Any("error", createErr),
			slog.Any("accessCheckError", err),
		)
		writeMcpForbiddenBody(app, w, r, kubernetesStatusMessage(createErr), nil)
	case missing != nil && missing.Resource == redhatrepos.ConfigMapsResource:
		writeMcpForbidden(app, w, r, namespace, *missing, configMaps.forbidden())
	case missing != nil:
		writeMcpForbidden(app, w, r, namespace, *missing, mcpServersForbiddenMessage(missing.Verb))
	default:
		app.Logger().Warn("MCP deployment create refused by the API server",
			slog.String("namespace", namespace),
			slog.Any("error", createErr),
		)
		writeMcpForbiddenBody(app, w, r, kubernetesStatusMessage(createErr), nil)
	}
}

func mcpCreateMissingPermission(
	app *api.App,
	r *http.Request,
	client k8s.KubernetesClientInterface,
	checker configMapsAccessChecker,
	namespace string,
	createsConfigMaps bool,
) (*models.McpMissingPermission, error) {
	allowed, err := mcpServersAccess(app, r, namespace, "create")
	if err != nil {
		return nil, err
	}
	if !allowed {
		return &models.McpMissingPermission{Verb: "create", Resource: k8s.McpServerResource}, nil
	}
	if !createsConfigMaps {
		return nil, nil
	}
	allowed, err = configMapsAccess(app, r, client, checker, namespace, "create")
	if err != nil || allowed {
		return nil, err
	}
	return &models.McpMissingPermission{Verb: "create", Resource: redhatrepos.ConfigMapsResource}, nil
}
