package handlers

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/julienschmidt/httprouter"
	"k8s.io/apimachinery/pkg/util/validation"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/models"
)

type McpDeployPrerequisitesStatusEnvelope api.Envelope[models.McpDeployPrerequisitesStatus, api.None]

// Keep this ID in sync with the route key in internal/api/app.go.
const mcpDeployPrerequisitesGetHandlerID = api.HandlerID("mcpDeployment:prerequisites:get")

const maxMcpPrerequisiteNames = 10

func init() {
	api.RegisterHandlerOverride(mcpDeployPrerequisitesGetHandlerID, overrideMcpDeployPrerequisites)
}

// overrideMcpDeployPrerequisites reports which of an MCP server's prerequisite
// ServiceAccounts, ConfigMaps and Secrets already exist in a namespace.
func overrideMcpDeployPrerequisites(app *api.App, buildDefault func() httprouter.Handle) httprouter.Handle {
	if !shouldUseRedHatOverrides(app) {
		return buildDefault()
	}

	repo := newMcpDeploymentRepository(app)

	return app.AttachNamespace(func(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
		namespace, ok := namespaceFromContext(app, w, r)
		if !ok {
			return
		}

		query := r.URL.Query()
		serviceAccounts, err := prerequisiteNames(query["serviceAccount"], "serviceAccount")
		if err != nil {
			app.BadRequest(w, r, err)
			return
		}
		configMaps, err := prerequisiteNames(query["configMap"], "configMap")
		if err != nil {
			app.BadRequest(w, r, err)
			return
		}
		secrets, err := prerequisiteNames(query["secret"], "secret")
		if err != nil {
			app.BadRequest(w, r, err)
			return
		}
		names := models.McpPrerequisiteNames{ServiceAccounts: serviceAccounts, ConfigMaps: configMaps, Secrets: secrets}

		if !requireMcpDeploymentAccess(app, w, r, namespace, "create") {
			return
		}

		var status models.McpDeployPrerequisitesStatus
		if readsAsCaller(app) {
			client, ok := getKubernetesClient(app, w, r)
			if !ok {
				return
			}
			status, err = repo.PrerequisitesStatus(r.Context(), client, namespace, names)
			if err != nil {
				handleMcpDeploymentError(app, w, r, err)
				return
			}
		} else {
			// The user's access to these objects isn't checked, so don't say whether they exist.
			status = models.McpDeployPrerequisitesStatus{
				ServiceAccounts: unknownPrerequisites(serviceAccounts),
				ConfigMaps:      unknownPrerequisites(configMaps),
				Secrets:         unknownPrerequisites(secrets),
			}
		}
		if err := app.WriteJSON(w, http.StatusOK, McpDeployPrerequisitesStatusEnvelope{Data: status}, nil); err != nil {
			app.ServerError(w, r, err)
		}
	})
}

func unknownPrerequisites(names []string) []models.McpPrerequisiteStatus {
	statuses := make([]models.McpPrerequisiteStatus, 0, len(names))
	for _, name := range names {
		statuses = append(statuses, models.McpPrerequisiteStatus{Name: name, State: models.McpPrerequisiteUnknown})
	}
	return statuses
}

// prerequisiteNames reads a repeated or comma-separated query parameter. Object names can't
// contain commas, so both forms are unambiguous.
func prerequisiteNames(values []string, param string) ([]string, error) {
	var parts []string
	for _, v := range values {
		for _, part := range strings.Split(v, ",") {
			if part = strings.TrimSpace(part); part != "" {
				parts = append(parts, part)
			}
		}
	}
	if len(parts) > maxMcpPrerequisiteNames {
		return nil, fmt.Errorf("at most %d %s values are allowed", maxMcpPrerequisiteNames, param)
	}
	names := make([]string, 0, len(parts))
	seen := make(map[string]bool, len(parts))
	for _, name := range parts {
		if errs := validation.IsDNS1123Subdomain(name); len(errs) > 0 {
			return nil, fmt.Errorf("invalid %s %q: %s", param, name, strings.Join(errs, "; "))
		}
		if !seen[name] {
			seen[name] = true
			names = append(names, name)
		}
	}
	return names, nil
}
