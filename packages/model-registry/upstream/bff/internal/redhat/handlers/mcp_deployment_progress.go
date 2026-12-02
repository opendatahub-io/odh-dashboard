package handlers

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/julienschmidt/httprouter"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
)

type McpDeploymentProgressEnvelope api.Envelope[models.McpDeploymentProgress, api.None]

// Keep this ID in sync with the route key in internal/api/app.go.
const mcpDeploymentProgressGetHandlerID = api.HandlerID("mcpDeployment:progress:get")

func init() {
	api.RegisterHandlerOverride(mcpDeploymentProgressGetHandlerID, overrideMcpDeploymentProgress)
}

// overrideMcpDeploymentProgress reports how far a deployed MCP server's startup has got:
// its gateway objects and the events of its workload.
func overrideMcpDeploymentProgress(app *api.App, buildDefault func() httprouter.Handle) httprouter.Handle {
	if !shouldUseRedHatOverrides(app) {
		return buildDefault()
	}

	repo := newMcpDeploymentRepository(app)

	return app.AttachNamespace(func(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
		namespace, ok := namespaceFromContext(app, w, r)
		if !ok {
			return
		}

		if !requireMcpDeploymentAccess(app, w, r, namespace, "get") {
			return
		}

		name := strings.TrimSpace(ps.ByName(api.McpDeploymentName))
		if name == "" {
			app.BadRequest(w, r, fmt.Errorf("missing MCP deployment name"))
			return
		}

		client, ok := getKubernetesClient(app, w, r)
		if !ok {
			return
		}

		var err error
		var progress models.McpDeploymentProgress
		if readsAsCaller(app) {
			progress, err = repo.Progress(r.Context(), client, namespace, name)
		} else {
			// Only the user's access to the MCPServer is checked, so read nothing else.
			progress, err = unreadProgress(r.Context(), repo, client, namespace, name)
		}
		if err != nil {
			handleMcpDeploymentError(app, w, r, err)
			return
		}
		if err := app.WriteJSON(w, http.StatusOK, McpDeploymentProgressEnvelope{Data: progress}, nil); err != nil {
			app.ServerError(w, r, err)
		}
	})
}

// unreadProgress is the progress of an existing deployment with every detail marked as not
// read: the gateway objects are unknown and the events are not readable.
func unreadProgress(
	ctx context.Context,
	repo mcpDeploymentRepository,
	client k8s.KubernetesClientInterface,
	namespace, name string,
) (models.McpDeploymentProgress, error) {
	deployment, err := repo.Get(ctx, client, namespace, name)
	if err != nil {
		return models.McpDeploymentProgress{}, err
	}
	progress := models.McpDeploymentProgress{
		Events:    []models.McpDeploymentEvent{},
		CheckedAt: time.Now().UTC().Format(time.RFC3339),
	}
	if deployment.Gateway != nil {
		unknown := models.McpProgressItem{State: models.McpProgressUnknown}
		progress.Gateway = &models.McpDeploymentGatewayProgress{Route: unknown, Registration: unknown}
	}
	return progress, nil
}
