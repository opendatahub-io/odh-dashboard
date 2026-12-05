package handlers

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"github.com/julienschmidt/httprouter"
	apierrors "k8s.io/apimachinery/pkg/api/errors"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

type McpDeploymentListEnvelope api.Envelope[models.McpDeploymentList, api.None]
type McpDeploymentEnvelope api.Envelope[models.McpDeployment, api.None]
type McpDeploymentCreateEnvelope api.Envelope[models.McpDeploymentCreateRequest, api.None]
type McpDeploymentUpdateEnvelope api.Envelope[models.McpDeploymentUpdateRequest, api.None]

const (
	mcpDeploymentListHandlerID   = api.HandlerID("mcpDeployment:list")
	mcpDeploymentGetHandlerID    = api.HandlerID("mcpDeployment:get")
	mcpDeploymentCreateHandlerID = api.HandlerID("mcpDeployment:create")
	mcpDeploymentUpdateHandlerID = api.HandlerID("mcpDeployment:update")
	mcpDeploymentDeleteHandlerID = api.HandlerID("mcpDeployment:delete")
)

type mcpDeploymentRepository interface {
	List(ctx context.Context, client k8s.KubernetesClientInterface, namespace string) (models.McpDeploymentList, error)
	Get(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, name string) (models.McpDeployment, error)
	Create(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, req models.McpDeploymentCreateRequest) (models.McpDeployment, error)
	GatewayRef(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, configRef string) (models.McpDeploymentGatewayRef, error)
	Update(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, name string, req models.McpDeploymentUpdateRequest) (models.McpDeployment, error)
	Delete(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, name string) error
	PrerequisitesStatus(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, names models.McpPrerequisiteNames) (models.McpDeployPrerequisitesStatus, error)
	Progress(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, name string) (models.McpDeploymentProgress, error)
}

// One fake cluster for every handler in mock mode, so a created server shows in the list.
var mockMcpDeploymentRepository = sync.OnceValue(func() mcpDeploymentRepository {
	return redhatrepos.NewMockMcpDeploymentRepository()
})

var newMcpDeploymentRepository = func(app *api.App) mcpDeploymentRepository {
	if app == nil {
		return redhatrepos.NewMcpDeploymentRepository(nil)
	}
	if app.Config().MockK8Client {
		return mockMcpDeploymentRepository()
	}
	return redhatrepos.NewMcpDeploymentRepository(app.Logger())
}

func init() {
	api.RegisterHandlerOverride(mcpDeploymentListHandlerID, overrideMcpDeploymentList)
	api.RegisterHandlerOverride(mcpDeploymentGetHandlerID, overrideMcpDeploymentGet)
	api.RegisterHandlerOverride(mcpDeploymentCreateHandlerID, overrideMcpDeploymentCreate)
	api.RegisterHandlerOverride(mcpDeploymentUpdateHandlerID, overrideMcpDeploymentUpdate)
	api.RegisterHandlerOverride(mcpDeploymentDeleteHandlerID, overrideMcpDeploymentDelete)
}

func overrideMcpDeploymentList(app *api.App, buildDefault func() httprouter.Handle) httprouter.Handle {
	if app == nil {
		return buildDefault()
	}

	repo := newMcpDeploymentRepository(app)

	return app.AttachNamespace(func(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
		namespace, ok := namespaceFromContext(app, w, r)
		if !ok {
			return
		}

		if !requireMcpDeploymentAccess(app, w, r, namespace, "list") {
			return
		}

		client, ok := getKubernetesClient(app, w, r)
		if !ok {
			return
		}

		result, err := repo.List(r.Context(), client, namespace)
		if err != nil {
			handleMcpDeploymentError(app, w, r, err)
			return
		}

		enrichMcpDeploymentsWithRegistryDisplayNames(r.Context(), app, result.Items)

		resp := McpDeploymentListEnvelope{Data: result}
		if err := app.WriteJSON(w, http.StatusOK, resp, nil); err != nil {
			app.ServerError(w, r, err)
		}
	})
}

func overrideMcpDeploymentGet(app *api.App, buildDefault func() httprouter.Handle) httprouter.Handle {
	if app == nil {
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

		result, err := repo.Get(r.Context(), client, namespace, name)
		if err != nil {
			handleMcpDeploymentError(app, w, r, err)
			return
		}

		enrichMcpDeploymentWithRegistryDisplayName(r.Context(), app, &result)

		resp := McpDeploymentEnvelope{Data: result}
		if err := app.WriteJSON(w, http.StatusOK, resp, nil); err != nil {
			app.ServerError(w, r, err)
		}
	})
}

func mcpDeploymentErrorStatus(err error) int {
	switch {
	case errors.Is(err, redhatrepos.ErrMcpDeploymentValidation), apierrors.IsInvalid(err), apierrors.IsBadRequest(err):
		return http.StatusBadRequest
	case errors.Is(err, redhatrepos.ErrMcpDeploymentNotFound):
		return http.StatusNotFound
	case errors.Is(err, redhatrepos.ErrMcpDeploymentConflict):
		return http.StatusConflict
	case apierrors.IsForbidden(err), apierrors.IsUnauthorized(err):
		return http.StatusForbidden
	default:
		return http.StatusInternalServerError
	}
}

func handleMcpDeploymentError(app *api.App, w http.ResponseWriter, r *http.Request, err error) {
	switch mcpDeploymentErrorStatus(err) {
	case http.StatusBadRequest:
		// When the API server refused the object, its message says which field and why.
		app.BadRequest(w, r, errors.New(kubernetesStatusMessage(err)))
	case http.StatusNotFound:
		app.NotFound(w, r)
	case http.StatusConflict:
		app.Conflict(w, r, err.Error())
	case http.StatusForbidden:
		app.Forbidden(w, r, err.Error())
	default:
		app.ServerError(w, r, err)
	}
}

func kubernetesStatusMessage(err error) string {
	var status apierrors.APIStatus
	if errors.As(err, &status) && status.Status().Message != "" {
		return status.Status().Message
	}
	return err.Error()
}

// mcpCreateLeftoverEnvelope is the body of a failed create that left objects behind. The
// status is that of the failure itself; the message and leftovers say what is still there.
type mcpCreateLeftoverEnvelope struct {
	Error mcpCreateLeftoverBody `json:"error"`
}

type mcpCreateLeftoverBody struct {
	Code      string                          `json:"code"`
	Message   string                          `json:"message"`
	Leftovers []redhatrepos.McpLeftoverObject `json:"leftovers"`
}

func mcpCreateLeftoverMessage(leftovers []redhatrepos.McpLeftoverObject) string {
	sentences := []string{"The MCP server was not deployed."}
	for _, l := range leftovers {
		if l.Unconfirmed {
			sentences = append(sentences, fmt.Sprintf("%s %q may have been created in project %q.", l.Kind, l.Name, l.Namespace))
			continue
		}
		sentences = append(sentences, fmt.Sprintf("%s %q was left in project %q.", l.Kind, l.Name, l.Namespace))
	}
	return strings.Join(sentences, " ")
}

func writeMcpCreateLeftover(app *api.App, w http.ResponseWriter, r *http.Request, leftover *redhatrepos.McpCreateLeftoverError) {
	app.LogError(r, leftover)
	status := mcpDeploymentErrorStatus(leftover)
	body := mcpCreateLeftoverEnvelope{Error: mcpCreateLeftoverBody{
		Code:      strconv.Itoa(status),
		Message:   mcpCreateLeftoverMessage(leftover.Leftovers),
		Leftovers: leftover.Leftovers,
	}}
	if err := app.WriteJSON(w, status, body, nil); err != nil {
		app.LogError(r, err)
		w.WriteHeader(status)
	}
}

func overrideMcpDeploymentCreate(app *api.App, buildDefault func() httprouter.Handle) httprouter.Handle {
	if app == nil {
		return buildDefault()
	}

	repo := newMcpDeploymentRepository(app)
	gatewayReader := newMcpLifecycleOperatorReader(app)
	configMapsChecker := newConfigMapsAccessChecker(app)

	return app.AttachNamespace(func(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
		namespace, ok := namespaceFromContext(app, w, r)
		if !ok {
			return
		}

		if !requireMcpDeploymentAccess(app, w, r, namespace, "create") {
			return
		}

		client, ok := getKubernetesClient(app, w, r)
		if !ok {
			return
		}

		var envelope McpDeploymentCreateEnvelope
		if err := app.ReadJSON(w, r, &envelope); err != nil {
			app.BadRequest(w, r, err)
			return
		}

		// A malformed request is a 400 whatever the gateways are, so check its shape first.
		if err := redhatrepos.ValidateMcpDeploymentCreateRequest(envelope.Data); err != nil {
			handleMcpDeploymentError(app, w, r, err)
			return
		}
		if !checkMcpCreateGateway(app, w, r, gatewayReader, namespace, envelope.Data) {
			return
		}
		createsConfigMaps := envelope.Data.GatewayRef != nil || len(envelope.Data.ConfigMaps) > 0
		if createsConfigMaps && !requireConfigMapsCreateAccessForInternalAuth(app, w, r, configMapsChecker, namespace) {
			return
		}

		result, err := repo.Create(r.Context(), client, namespace, envelope.Data)
		if err != nil {
			var leftover *redhatrepos.McpCreateLeftoverError
			if errors.As(err, &leftover) {
				writeMcpCreateLeftover(app, w, r, leftover)
				return
			}
			if resource, ok := forbiddenResource(err); ok {
				writeMcpForbidden(app, w, r, namespace, models.McpMissingPermission{Verb: refusedVerb(err), Resource: resource})
				return
			}
			handleMcpDeploymentError(app, w, r, err)
			return
		}

		resp := McpDeploymentEnvelope{Data: result}
		if err := app.WriteJSON(w, http.StatusCreated, resp, nil); err != nil {
			app.ServerError(w, r, err)
		}
	})
}

// checkMcpCreateGateway enforces the MCP gateway prerequisite on create, so no deploy entry
// point (catalog, MCP registry, or a direct API call) can skip it, and checks that the
// selected gateway and listener are still available. It writes the error response and
// returns false when the create must not go ahead.
func checkMcpCreateGateway(
	app *api.App,
	w http.ResponseWriter,
	r *http.Request,
	gatewayReader redhatrepos.MCPLifecycleOperatorReader,
	namespace string,
	req models.McpDeploymentCreateRequest,
) bool {
	gatewayRequired := mcpImageRequiresGateway(req.Image) //nolint:staticcheck // Deprecated helper is used until catalog metadata exists.
	if !gatewayRequired {
		if req.GatewayRef != nil {
			app.BadRequest(w, r, errors.New("gatewayRef is only supported for MCP servers that require an MCP gateway"))
			return false
		}
		return true
	}
	if req.GatewayRef == nil {
		app.BadRequest(w, r, errors.New("this MCP server requires an MCP gateway: gatewayRef is required"))
		return false
	}

	// The gateway status is read with the BFF service account, so confirm the caller may
	// create here before revealing it, for every auth method.
	if !requireMcpServersAccess(app, w, r, namespace, "create") {
		return false
	}
	readiness := evaluateMcpGatewayReadiness(r.Context(), app, gatewayReader, "namespace", namespace, "image", req.Image)
	if !readiness.Deployable {
		app.Conflict(w, r, "This MCP server requires an MCP gateway. "+mcpGatewayNotUsableMessage(readiness.Reason))
		return false
	}
	if !gatewayRefAvailable(readiness.Gateways, *req.GatewayRef) {
		app.Conflict(w, r, "The selected MCP gateway or listener is no longer available.")
		return false
	}
	return true
}

// mcpGatewayNotUsableMessage is the second sentence of a 409 from a create or an update. The
// readiness answer carries only the reason: the deploy modal has its own text for each.
func mcpGatewayNotUsableMessage(reason models.McpDeployReadinessReason) string {
	switch reason {
	case models.McpDeployReadinessOperatorNotReady:
		return "The MCP lifecycle operator is not ready."
	case models.McpDeployReadinessNoGatewayAvailable:
		return "No MCP gateway is available on this cluster."
	case models.McpDeployReadinessNoWildcardListener:
		return "No MCP gateway on this cluster has a listener with a wildcard hostname."
	default:
		return "MCP gateway availability could not be determined."
	}
}

func gatewayRefAvailable(gateways []models.McpAvailableGateway, ref models.McpDeploymentGatewayRef) bool {
	for _, g := range gateways {
		if g.ExtensionName != ref.ExtensionName || g.ExtensionNamespace != ref.ExtensionNamespace {
			continue
		}
		for _, l := range g.Gateway.Listeners {
			if l.Name == ref.Listener {
				return true
			}
		}
	}
	return false
}

func overrideMcpDeploymentUpdate(app *api.App, buildDefault func() httprouter.Handle) httprouter.Handle {
	if !shouldUseRedHatOverrides(app) {
		return buildDefault()
	}

	repo := newMcpDeploymentRepository(app)
	gatewayReader := newMcpLifecycleOperatorReader(app)

	return app.AttachNamespace(func(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
		namespace, ok := namespaceFromContext(app, w, r)
		if !ok {
			return
		}

		if !requireMcpDeploymentAccess(app, w, r, namespace, "update") {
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

		var envelope McpDeploymentUpdateEnvelope
		if err := app.ReadJSON(w, r, &envelope); err != nil {
			app.BadRequest(w, r, err)
			return
		}

		if !checkMcpImageChangeGateway(app, w, r, repo, gatewayReader, client, namespace, name, envelope.Data.Image) {
			return
		}

		result, err := repo.Update(r.Context(), client, namespace, name, envelope.Data)
		if err != nil {
			handleMcpDeploymentError(app, w, r, err)
			return
		}

		resp := McpDeploymentEnvelope{Data: result}
		if err := app.WriteJSON(w, http.StatusOK, resp, nil); err != nil {
			app.ServerError(w, r, err)
		}
	})
}

// checkMcpImageChangeGateway enforces the MCP gateway prerequisite when an update switches
// an existing deployment to an image that requires a gateway, so a direct PATCH cannot skip
// the check on create. Only a deployment whose own gateway is still usable can be switched.
// A deployment that already runs such an image keeps working: the edit form always sends the
// current image, and blocking other edits (for example env vars) while the gateway is down
// would not stop anything from being deployed. It writes the error response and returns
// false when the update must not go ahead.
func checkMcpImageChangeGateway(
	app *api.App,
	w http.ResponseWriter,
	r *http.Request,
	repo mcpDeploymentRepository,
	gatewayReader redhatrepos.MCPLifecycleOperatorReader,
	client k8s.KubernetesClientInterface,
	namespace, name string,
	image *string,
) bool {
	if image == nil || !mcpImageRequiresGateway(*image) { //nolint:staticcheck // Deprecated helper is used until catalog metadata exists.
		return true
	}

	// The gateway status is read with the BFF service account, so confirm the caller may make
	// this change before revealing it, for every auth method. The repository applies updates
	// as a Kubernetes patch, so check that verb.
	if !requireMcpServersAccess(app, w, r, namespace, "patch") {
		return false
	}

	current, err := repo.Get(r.Context(), client, namespace, name)
	if err != nil {
		handleMcpDeploymentError(app, w, r, err)
		return false
	}
	if mcpImageRequiresGateway(current.Image) { //nolint:staticcheck // Deprecated helper is used until catalog metadata exists.
		return true
	}
	// The gateway is chosen on create; an update cannot add one.
	if current.Gateway == nil {
		app.Conflict(w, r, "This MCP server requires an MCP gateway. This deployment has none, so deploy the server again and select a gateway.")
		return false
	}

	readiness := evaluateMcpGatewayReadiness(r.Context(), app, gatewayReader, "namespace", namespace, "name", name, "image", *image)
	if !readiness.Deployable {
		app.Conflict(w, r, "This MCP server requires an MCP gateway. "+mcpGatewayNotUsableMessage(readiness.Reason))
		return false
	}

	// Another usable gateway does not help: the deployment keeps the one it was created with.
	ref, err := repo.GatewayRef(r.Context(), client, namespace, current.Gateway.ConfigRef)
	if errors.Is(err, redhatrepos.ErrMcpGatewayConfigNotFound) {
		app.Conflict(w, r, "This MCP server requires an MCP gateway. The gateway configuration of this deployment is missing, so deploy the server again and select a gateway.")
		return false
	}
	if err != nil {
		handleMcpDeploymentError(app, w, r, err)
		return false
	}
	if !gatewayRefAvailable(readiness.Gateways, ref) {
		app.Conflict(w, r, "This MCP server requires an MCP gateway. The MCP gateway or listener that this deployment uses is no longer available.")
		return false
	}
	return true
}

func overrideMcpDeploymentDelete(app *api.App, buildDefault func() httprouter.Handle) httprouter.Handle {
	if !shouldUseRedHatOverrides(app) {
		return buildDefault()
	}

	repo := newMcpDeploymentRepository(app)

	return app.AttachNamespace(func(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
		namespace, ok := namespaceFromContext(app, w, r)
		if !ok {
			return
		}

		if !requireMcpDeploymentAccess(app, w, r, namespace, "delete") {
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

		// Best-effort: read RegistryServer before deleting so the registry access
		// endpoint cascade below knows whether (and what) to clean up. A failure here
		// (including not-found) just skips the cascade -- Delete still runs and reports
		// the real error/outcome.
		deployment, getErr := repo.Get(r.Context(), client, namespace, name)

		if err := repo.Delete(r.Context(), client, namespace, name); err != nil {
			handleMcpDeploymentError(app, w, r, err)
			return
		}

		if getErr == nil {
			scheduleRegistryAccessEndpointCascadeDelete(r.Context(), app, deployment)
		}

		w.WriteHeader(http.StatusNoContent)
	})
}
