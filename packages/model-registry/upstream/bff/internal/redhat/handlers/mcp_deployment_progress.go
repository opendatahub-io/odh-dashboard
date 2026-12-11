package handlers

import (
	"context"
	"fmt"
	"net/http"
	"strings"

	"github.com/julienschmidt/httprouter"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

type McpDeploymentProgressEnvelope api.Envelope[models.McpDeploymentProgress, api.None]

const mcpDeploymentProgressGetHandlerID = api.HandlerID("mcpDeployment:progress:get")

type mcpDeploymentProgressRepository interface {
	Progress(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, name string, readDetails bool) (models.McpDeploymentProgress, error)
}

var newMcpDeploymentProgressRepository = func(app *api.App) mcpDeploymentProgressRepository {
	return redhatrepos.NewMcpDeploymentRepository(app.Logger())
}

func init() {
	api.RegisterHandlerOverride(mcpDeploymentProgressGetHandlerID, overrideMcpDeploymentProgress)
}

func overrideMcpDeploymentProgress(app *api.App, buildDefault func() httprouter.Handle) httprouter.Handle {
	if !shouldUseRedHatOverrides(app) {
		return buildDefault()
	}

	repo := newMcpDeploymentProgressRepository(app)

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

		// With internal auth, reads run as the BFF's service account, so only the MCPServer is read.
		readDetails := app.Config().AuthMethod != config.AuthMethodInternal
		progress, err := repo.Progress(r.Context(), client, namespace, name, readDetails)
		if err != nil {
			handleMcpDeploymentError(app, w, r, err)
			return
		}
		if err := app.WriteJSON(w, http.StatusOK, McpDeploymentProgressEnvelope{Data: progress}, nil); err != nil {
			app.ServerError(w, r, err)
		}
	})
}
