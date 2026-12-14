package handlers

import (
	"context"
	"fmt"
	"net/http"
	"runtime/debug"
	"strings"
	"sync"

	"github.com/julienschmidt/httprouter"
	"k8s.io/apimachinery/pkg/util/validation"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

type McpDeployPrerequisitesStatusEnvelope api.Envelope[models.McpDeployPrerequisitesStatus, api.None]

// Keep this ID in sync with the route key in internal/api/app.go.
const mcpDeployPrerequisitesGetHandlerID = api.HandlerID("mcpDeployment:prerequisites:get")

func init() {
	api.RegisterHandlerOverride(mcpDeployPrerequisitesGetHandlerID, overrideMcpDeployPrerequisites)
}

// readsAsCaller reports whether reads use the user's own token, so the API server enforces their access.
// Under internal auth they run as the BFF service account; mock mode reads a fake cluster.
func readsAsCaller(app *api.App) bool {
	return app.Config().MockK8Client || app.Config().AuthMethod != config.AuthMethodInternal
}

func overrideMcpDeployPrerequisites(app *api.App, buildDefault func() httprouter.Handle) httprouter.Handle {
	if app == nil {
		return buildDefault()
	}

	repo := newMcpDeploymentRepository(app)
	configMapsChecker := newConfigMapsAccessChecker(app)

	return app.AttachNamespace(func(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
		namespace, ok := namespaceFromContext(app, w, r)
		if !ok {
			return
		}
		// The metadata client joins the namespace into the request path unchecked.
		if errs := validation.IsDNS1123Label(namespace); len(errs) > 0 {
			app.BadRequest(w, r, fmt.Errorf("invalid namespace %q: %s", namespace, strings.Join(errs, "; ")))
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

		if !requireMcpDeploymentAccess(app, w, r, namespace, "create") {
			return
		}

		configMapCreateAccess := models.McpAccessUnknown
		var accessCheck sync.WaitGroup
		defer accessCheck.Wait()
		if len(configMaps) > 0 {
			accessCheck.Go(func() {
				configMapCreateAccess = configMapsCreateAccess(app, r, configMapsChecker, namespace)
			})
		}

		var looked models.McpDeployPrerequisitesStatus
		if readsAsCaller(app) {
			client, ok := getKubernetesClient(app, w, r)
			if !ok {
				return
			}
			looked, err = repo.PrerequisitesStatus(r.Context(), client, namespace, models.McpPrerequisiteNames{
				ServiceAccounts: validObjectNames(serviceAccounts),
				ConfigMaps:      validObjectNames(configMaps),
				Secrets:         validObjectNames(secrets),
			})
			if err != nil {
				if r.Context().Err() != nil {
					return
				}
				handleMcpDeploymentError(app, w, r, err)
				return
			}
		}
		accessCheck.Wait()
		// Names not looked up (invalid ones, or every one under internal auth) are unknown.
		status := models.McpDeployPrerequisitesStatus{
			ServiceAccounts:       prerequisiteStatuses(serviceAccounts, looked.ServiceAccounts),
			ConfigMaps:            prerequisiteStatuses(configMaps, looked.ConfigMaps),
			Secrets:               prerequisiteStatuses(secrets, looked.Secrets),
			ConfigMapCreateAccess: configMapCreateAccess,
		}
		if err := app.WriteJSON(w, http.StatusOK, McpDeployPrerequisitesStatusEnvelope{Data: status}, nil); err != nil {
			app.ServerError(w, r, err)
		}
	})
}

// A variable so tests can shorten it.
var mcpConfigMapsAccessTimeout = redhatrepos.McpPrerequisiteLookupTimeout

// configMapsCreateAccess answers unknown when it cannot check, so it never fails the status check.
func configMapsCreateAccess(app *api.App, r *http.Request, checker configMapsAccessChecker, namespace string) (access models.McpAccessState) {
	access = models.McpAccessUnknown
	// No middleware recovers a panic on this goroutine: it would end the process.
	defer func() {
		if recovered := recover(); recovered != nil {
			app.Logger().Error("ConfigMap access check panicked",
				"namespace", namespace, "panic", recovered, "stack_trace", string(debug.Stack()))
		}
	}()
	// Not tied to the request, so a caller who left is not logged as a failed check.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), mcpConfigMapsAccessTimeout)
	defer cancel()

	client, err := app.KubernetesClientFactory().GetClient(ctx)
	if err != nil {
		app.Logger().Warn("ConfigMap access check could not be made", "namespace", namespace, "error", err)
		return access
	}
	allowed, err := configMapsAccess(app, r.WithContext(ctx), client, checker, namespace, "create")
	switch {
	case err != nil:
		return models.McpAccessUnknown
	case allowed:
		return models.McpAccessAllowed
	default:
		return models.McpAccessDenied
	}
}

func validObjectNames(names []string) []string {
	valid := make([]string, 0, len(names))
	for _, name := range names {
		if len(validation.IsDNS1123Subdomain(name)) == 0 {
			valid = append(valid, name)
		}
	}
	return valid
}

func prerequisiteStatuses(names []string, looked []models.McpPrerequisiteStatus) []models.McpPrerequisiteStatus {
	states := make(map[string]models.McpPrerequisiteState, len(looked))
	for _, status := range looked {
		states[status.Name] = status.State
	}
	statuses := make([]models.McpPrerequisiteStatus, 0, len(names))
	for _, name := range names {
		state, ok := states[name]
		if !ok {
			state = models.McpPrerequisiteUnknown
		}
		statuses = append(statuses, models.McpPrerequisiteStatus{Name: name, State: state})
	}
	return statuses
}

// Each kind's names come as one comma-separated value. A name repeated in it counts toward
// the limit, as maxItems in the API document does, and is looked up once.
func prerequisiteNames(values []string, param string) ([]string, error) {
	if len(values) > 1 {
		return nil, fmt.Errorf("the %s parameter was given more than once: give the names in one comma-separated value", param)
	}
	names := []string{}
	seen := map[string]bool{}
	sent := 0
	for _, v := range values {
		for _, name := range strings.Split(v, ",") {
			if name = strings.TrimSpace(name); name == "" {
				continue
			}
			if sent++; sent > redhatrepos.MaxMcpPrerequisiteNamesPerKind {
				return nil, fmt.Errorf("at most %d %s values are allowed", redhatrepos.MaxMcpPrerequisiteNamesPerKind, param)
			}
			if !seen[name] {
				seen[name] = true
				names = append(names, name)
			}
		}
	}
	return names, nil
}
