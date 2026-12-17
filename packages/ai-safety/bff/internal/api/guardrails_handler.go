package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	apierrors "k8s.io/apimachinery/pkg/api/errors"

	"github.com/opendatahub-io/ai-safety/bff/internal/config"
	"github.com/opendatahub-io/ai-safety/bff/internal/constants"
	"github.com/opendatahub-io/ai-safety/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/ai-safety/bff/internal/models"
	"github.com/opendatahub-io/ai-safety/bff/internal/repositories"

	"github.com/julienschmidt/httprouter"
)

type GuardrailTemplatesEnvelope Envelope[[]models.GuardrailTemplate, None]
type GuardrailConfigurationsEnvelope Envelope[[]models.GuardrailConfiguration, None]
type GuardrailConfigurationEnvelope Envelope[models.GuardrailConfigurationDetail, None]
type GuardrailTemplateEnvelope Envelope[models.GuardrailTemplateDetail, None]
type GuardrailServersEnvelope Envelope[[]models.GuardrailServer, None]
type GuardrailServerEnvelope Envelope[models.GuardrailServerDetail, None]
type ServingModelsEnvelope Envelope[[]models.ServingModel, None]
type GuardrailTestResultEnvelope Envelope[models.GuardrailTestResult, None]
type UpsertedGuardrailConfigurationEnvelope Envelope[models.GuardrailConfiguration, None]

// CreateGuardrailConfigurationHandler creates a guardrail configuration
// from hand-authored YAML or by cloning a catalog template. Access is
// gated by a SelfSubjectAccessReview for ConfigMap creation in the
// namespace.
func (app *App) CreateGuardrailConfigurationHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	body, ok := app.readRequestBody(w, r)
	if !ok {
		return
	}
	var request models.GuardrailConfigurationUpsertRequest
	if err := json.Unmarshal(body, &request); err != nil {
		app.badRequestResponse(w, r, fmt.Errorf("invalid request body: %w", err))
		return
	}
	if request.Name == "" || request.Namespace == "" {
		app.badRequestResponse(w, r, fmt.Errorf("name and namespace are required"))
		return
	}
	if request.TemplateName == "" && request.ConfigYAML == "" {
		app.badRequestResponse(w, r, fmt.Errorf("either templateName or configYAML is required"))
		return
	}
	// templateName with configYAML is allowed: the template's full file set
	// is cloned and the provided config.yaml replaces the template's — the
	// other files (rails.co, actions.py) ride along unedited.
	if request.Namespace == app.config.GuardrailsTemplateNamespace {
		app.badRequestResponse(w, r, fmt.Errorf("templates cannot be created in the platform template namespace %s", app.config.GuardrailsTemplateNamespace))
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	allowed, err := client.CanCreateConfigMaps(ctx, identity, request.Namespace)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if !allowed {
		app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to create configmaps in namespace %s", request.Namespace))
		return
	}

	if request.TemplateName != "" {
		// Cloning reads the source template. Platform catalog templates
		// are readable to authenticated users by design; a template in
		// any other namespace additionally requires get permission on
		// that specific ConfigMap — the destination permission does not
		// authorize reading the source.
		if request.TemplateNamespace != "" && request.TemplateNamespace != app.config.GuardrailsTemplateNamespace {
			allowed, permErr := client.CanGetConfigMap(ctx, identity, request.TemplateNamespace, request.TemplateName)
			if permErr != nil {
				app.serverErrorResponse(w, r, permErr)
				return
			}
			if !allowed {
				app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to get template %s in namespace %s", request.TemplateName, request.TemplateNamespace))
				return
			}
		}

		// Step one of the two-step flow: clone a catalog template as a
		// configuration. No server is involved; attaching is a separate action.
		if request.Model != nil {
			if _, err := repositories.ValidateModelWiring(request.Model); err != nil {
				app.badRequestResponse(w, r, err)
				return
			}
		}

		internalClient, err := app.kubernetesClientFactory.GetInternalClient()
		if err != nil {
			app.serverErrorResponse(w, r, fmt.Errorf("failed to get internal Kubernetes client: %w", err))
			return
		}

		configuration, err := app.repositories.Guardrails.CreateConfigurationFromTemplate(
			client, internalClient, ctx, app.config.GuardrailsTemplateNamespace, request)
		if err != nil {
			switch {
			case apierrors.IsNotFound(err):
				app.notFoundResponse(w, r)
			case apierrors.IsAlreadyExists(err):
				app.conflictResponse(w, r, err)
			case apierrors.IsForbidden(err):
				app.forbiddenResponse(w, r, err.Error())
			default:
				// Validation errors from the repository (name, model
				// wiring, YAML) are client errors, not server faults.
				app.badRequestResponse(w, r, err)
			}
			return
		}

		envelope := GuardrailConfigurationEnvelope{Data: models.GuardrailConfigurationDetail{
			GuardrailConfiguration: *configuration,
		}}
		if err := app.WriteJSON(w, http.StatusCreated, envelope, nil); err != nil {
			app.serverErrorResponse(w, r, err)
		}
		return
	}

	template, err := app.repositories.Guardrails.CreateConfiguration(client, ctx, request)
	if err != nil {
		switch {
		case apierrors.IsAlreadyExists(err):
			app.conflictResponse(w, r, err)
		case apierrors.IsForbidden(err):
			app.forbiddenResponse(w, r, err.Error())
		case apierrors.IsNotFound(err):
			app.notFoundResponse(w, r)
		default:
			// Validation errors from the repository (name, model
			// wiring, YAML) are client errors, not server faults.
			app.badRequestResponse(w, r, err)
		}
		return
	}

	envelope := UpsertedGuardrailConfigurationEnvelope{Data: *template}
	if err := app.WriteJSON(w, http.StatusCreated, envelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// UpdateGuardrailConfigurationHandler updates a dashboard-managed
// configuration's files (config.yaml and description). Access is gated by a
// SelfSubjectAccessReview for ConfigMap updates in the namespace;
// hand-authored ConfigMaps are rejected.
func (app *App) UpdateGuardrailConfigurationHandler(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
	ctx := r.Context()
	name := ps.ByName("name")
	namespace := r.URL.Query().Get(string(constants.NamespaceHeaderParameterKey))
	if namespace == "" {
		app.badRequestResponse(w, r, fmt.Errorf("namespace query parameter is required"))
		return
	}

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	if namespace == app.config.GuardrailsTemplateNamespace {
		app.badRequestResponse(w, r, fmt.Errorf("platform templates cannot be edited"))
		return
	}

	body, ok := app.readRequestBody(w, r)
	if !ok {
		return
	}
	var request models.GuardrailConfigurationUpsertRequest
	if err := json.Unmarshal(body, &request); err != nil {
		app.badRequestResponse(w, r, fmt.Errorf("invalid request body: %w", err))
		return
	}
	// A JSON null body decodes to a zero request without error; it is
	// not a valid update.
	if strings.TrimSpace(string(body)) == "null" {
		app.badRequestResponse(w, r, fmt.Errorf("request body must be an object"))
		return
	}
	// configYAML is optional on update: omitting it performs a
	// description-only edit without re-validating the existing YAML.
	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	allowed, err := client.CanUpdateConfigMaps(ctx, identity, namespace, name)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if !allowed {
		app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to update configmaps in namespace %s", namespace))
		return
	}

	template, err := app.repositories.Guardrails.UpdateConfiguration(client, ctx, namespace, name, request)
	if err != nil {
		var notManaged *repositories.NotDashboardManagedError
		switch {
		case apierrors.IsNotFound(err):
			app.notFoundResponse(w, r)
		case errors.As(err, &notManaged):
			app.forbiddenResponse(w, r, err.Error())
		case apierrors.IsForbidden(err):
			app.forbiddenResponse(w, r, err.Error())
		case apierrors.IsConflict(err):
			app.conflictResponse(w, r, err)
		default:
			// Validation errors from the repository (name, model
			// wiring, YAML) are client errors, not server faults.
			app.badRequestResponse(w, r, err)
		}
		return
	}

	envelope := UpsertedGuardrailConfigurationEnvelope{Data: *template}
	if err := app.WriteJSON(w, http.StatusOK, envelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// GetServingModelsHandler lists the models served in the requested namespace
// that a guardrail deployment can be wired to. Access is gated by
// SelfSubjectAccessReviews for the KServe serving resources; when the user may
// list neither, the request is forbidden.
func (app *App) GetServingModelsHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()
	namespace, ok := ctx.Value(constants.NamespaceHeaderParameterKey).(string)
	if !ok || namespace == "" {
		app.badRequestResponse(w, r, fmt.Errorf("missing namespace in request context"))
		return
	}

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	canListIS, err := client.CanListInferenceServices(ctx, identity, namespace)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	canListLLM, err := client.CanListLLMInferenceServices(ctx, identity, namespace)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if !canListIS && !canListLLM {
		app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to list serving models in namespace %s", namespace))
		return
	}

	servingModels, err := app.repositories.Guardrails.GetServingModels(
		client, ctx, namespace, canListIS, canListLLM)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	envelope := ServingModelsEnvelope{Data: servingModels}
	if err := app.WriteJSON(w, http.StatusOK, envelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// GetGuardrailTemplatesHandler lists the platform catalog: guardrail
// templates shipped in the shared namespace. Read-only; the BFF's
// credentials are used, so the requester's own credentials are verified
// first — the catalog is readable to all authenticated users, but not to
// anonymous ones.
func (app *App) GetGuardrailTemplatesHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}
	userClient, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}
	if err := userClient.ValidateRequesterToken(ctx, identity); err != nil {
		app.unauthorizedResponse(w, r, "requester credentials rejected")
		return
	}

	internalClient, err := app.kubernetesClientFactory.GetInternalClient()
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get internal Kubernetes client: %w", err))
		return
	}

	templates, err := app.repositories.Guardrails.GetTemplates(
		internalClient, ctx, app.config.GuardrailsTemplateNamespace)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	envelope := GuardrailTemplatesEnvelope{Data: templates}
	if err := app.WriteJSON(w, http.StatusOK, envelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// GetGuardrailConfigurationsHandler lists every guardrail configuration in
// the user's namespace, with server attachment information.
func (app *App) GetGuardrailConfigurationsHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()
	namespace := r.URL.Query().Get(string(constants.NamespaceHeaderParameterKey))
	if namespace == "" {
		app.badRequestResponse(w, r, fmt.Errorf("missing required query parameter: namespace"))
		return
	}

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	allowed, err := client.CanListConfigMaps(ctx, identity, namespace)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if !allowed {
		app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to list ConfigMaps in namespace %s", namespace))
		return
	}

	configurations, err := app.repositories.Guardrails.GetConfigurations(client, ctx, identity, namespace)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	envelope := GuardrailConfigurationsEnvelope{Data: configurations}
	if err := app.WriteJSON(w, http.StatusOK, envelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// GetGuardrailConfigurationHandler returns a single configuration with its
// full file contents.
func (app *App) GetGuardrailConfigurationHandler(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
	ctx := r.Context()
	name := ps.ByName("name")
	namespace := r.URL.Query().Get(string(constants.NamespaceHeaderParameterKey))
	if namespace == "" {
		app.badRequestResponse(w, r, fmt.Errorf("missing required query parameter: namespace"))
		return
	}

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	// The primary operation is a named get — a name-aware review lets
	// resourceNames-scoped grants through, where a list review would
	// reject users authorized to read exactly this configuration.
	allowed, err := client.CanGetConfigMap(ctx, identity, namespace, name)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if !allowed {
		app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to get configuration %s in namespace %s", name, namespace))
		return
	}

	detail, err := app.repositories.Guardrails.GetConfiguration(client, ctx, identity, namespace, name)
	if err != nil {
		if apierrors.IsNotFound(err) {
			app.notFoundResponse(w, r)
			return
		}
		app.serverErrorResponse(w, r, err)
		return
	}

	envelope := GuardrailConfigurationEnvelope{Data: *detail}
	if err := app.WriteJSON(w, http.StatusOK, envelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// GetGuardrailTemplateHandler returns a single guardrail configuration
// template with its full file contents. Platform templates are read with the
// BFF's credentials; user-namespace templates with the requesting user's.
func (app *App) GetGuardrailTemplateHandler(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
	ctx := r.Context()
	name := ps.ByName("name")
	namespace := r.URL.Query().Get(string(constants.NamespaceHeaderParameterKey))

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}
	// The requester's credentials are verified before any BFF-credential
	// read: the platform catalog is readable to all authenticated users,
	// but not to anonymous ones. User-namespace reads go through the
	// requester's own client, where Kubernetes enforces authorization.
	userClient, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}
	if err := userClient.ValidateRequesterToken(ctx, identity); err != nil {
		app.unauthorizedResponse(w, r, "requester credentials rejected")
		return
	}

	var client kubernetes.KubernetesClientInterface
	if namespace != "" && namespace != app.config.GuardrailsTemplateNamespace {
		// Reading a user-namespace template requires get permission on
		// that specific ConfigMap — access to the platform catalog (or
		// to the destination of a clone) does not authorize reading an
		// arbitrary namespace's guardrail files.
		allowed, permErr := userClient.CanGetConfigMap(ctx, identity, namespace, name)
		if permErr != nil {
			app.serverErrorResponse(w, r, permErr)
			return
		}
		if !allowed {
			app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to get configuration %s in namespace %s", name, namespace))
			return
		}
		client = userClient
	} else {
		namespace = app.config.GuardrailsTemplateNamespace
		client, err = app.kubernetesClientFactory.GetInternalClient()
	}
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get internal Kubernetes client: %w", err))
		return
	}

	template, err := app.repositories.Guardrails.GetTemplate(client, ctx, app.config.GuardrailsTemplateNamespace, namespace, name)
	if err != nil {
		switch {
		case apierrors.IsNotFound(err):
			app.notFoundResponse(w, r)
		case apierrors.IsForbidden(err):
			// A user-namespace template the caller may not read.
			app.forbiddenResponse(w, r, err.Error())
		default:
			app.serverErrorResponse(w, r, err)
		}
		return
	}

	envelope := GuardrailTemplateEnvelope{Data: *template}
	if err := app.WriteJSON(w, http.StatusOK, envelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// ApplyGuardrailServerHandler creates or updates a guardrails server to
// match the requested state in one atomic operation. Access is gated by
// SelfSubjectAccessReviews covering ConfigMap reads and NemoGuardrails
// create or update (matching the operation performed).
func (app *App) ApplyGuardrailServerHandler(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
	ctx := r.Context()
	serverName := ps.ByName("name")
	namespace, ok := ctx.Value(constants.NamespaceHeaderParameterKey).(string)
	if !ok || namespace == "" {
		app.badRequestResponse(w, r, fmt.Errorf("missing namespace in request context"))
		return
	}

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	body, ok := app.readRequestBody(w, r)
	if !ok {
		return
	}
	var request models.GuardrailServerApplyRequest
	if err := json.Unmarshal(body, &request); err != nil {
		app.badRequestResponse(w, r, fmt.Errorf("invalid request body: %w", err))
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	// Determine the operation from the server's existence, then require
	// the permission matching it. An either-or gate would let a
	// create-only caller replace an existing server's configuration list,
	// or an update-only caller create one, wherever the write runs on the
	// backend's own credentials.
	_, getErr := client.GetNemoGuardrails(ctx, namespace, serverName)
	// The existence state this authorization decision was made from: the
	// repository fails with a conflict when its own read observes a
	// different state, forcing a retry and re-authorization instead of
	// performing a write the authorized verb does not cover.
	authorizedExisting := getErr == nil
	switch {
	case getErr == nil:
		canUpdate, permErr := client.CanUpdateNemoGuardrails(ctx, identity, namespace, serverName)
		if permErr != nil {
			app.serverErrorResponse(w, r, permErr)
			return
		}
		if !canUpdate {
			app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to update guardrails servers in namespace %s", namespace))
			return
		}
	case apierrors.IsNotFound(getErr):
		canCreate, permErr := client.CanCreateNemoGuardrails(ctx, identity, namespace)
		if permErr != nil {
			app.serverErrorResponse(w, r, permErr)
			return
		}
		if !canCreate {
			app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to create guardrails servers in namespace %s", namespace))
			return
		}
	case apierrors.IsForbidden(getErr):
		// The server may exist but the caller cannot read it — the
		// existence check itself is the denial.
		app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to access guardrails servers in namespace %s", namespace))
		return
	default:
		app.serverErrorResponse(w, r, getErr)
		return
	}

	detail, err := app.repositories.Guardrails.ApplyServer(client, ctx, identity, namespace, serverName, request, authorizedExisting)
	if err != nil {
		var gatewayManaged *repositories.GatewayManagedError
		var conflict *repositories.ServerConflictError
		switch {
		case apierrors.IsNotFound(err):
			app.notFoundResponse(w, r)
		case apierrors.IsAlreadyExists(err):
			app.conflictResponse(w, r, err)
		case apierrors.IsForbidden(err):
			app.forbiddenResponse(w, r, err.Error())
		case errors.As(err, &gatewayManaged), errors.As(err, &conflict):
			app.conflictResponse(w, r, err)
		default:
			// Validation errors from the repository (name, configuration
			// list, model wiring) are client errors, not server faults.
			app.badRequestResponse(w, r, err)
		}
		return
	}

	envelope := GuardrailServerEnvelope{Data: *detail}
	if err := app.WriteJSON(w, http.StatusOK, envelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// GetGuardrailServersHandler lists the guardrails servers
// (NemoGuardrails resources) in the namespace with their configurations.
func (app *App) GetGuardrailServersHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()
	namespace, ok := ctx.Value(constants.NamespaceHeaderParameterKey).(string)
	if !ok || namespace == "" {
		app.badRequestResponse(w, r, fmt.Errorf("missing namespace in request context"))
		return
	}

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	allowed, err := client.CanListNemoGuardrails(ctx, identity, namespace)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if !allowed {
		app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to list NemoGuardrails in namespace %s", namespace))
		return
	}

	servers, err := app.repositories.Guardrails.GetServers(client, ctx, identity, namespace)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	envelope := GuardrailServersEnvelope{Data: servers}
	if err := app.WriteJSON(w, http.StatusOK, envelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// GetGuardrailServerHandler returns a single guardrails server with its
// full specification.
func (app *App) GetGuardrailServerHandler(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
	ctx := r.Context()
	name := ps.ByName("name")
	namespace, ok := ctx.Value(constants.NamespaceHeaderParameterKey).(string)
	if !ok || namespace == "" {
		app.badRequestResponse(w, r, fmt.Errorf("missing namespace in request context"))
		return
	}

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	// The primary operation is a named get — a name-aware review lets
	// resourceNames-scoped grants through, where a list review would
	// reject users authorized to read exactly this server.
	allowed, err := client.CanGetNemoGuardrails(ctx, identity, namespace, name)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if !allowed {
		app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to get server %s in namespace %s", name, namespace))
		return
	}

	server, err := app.repositories.Guardrails.GetServer(client, ctx, identity, namespace, name)
	if err != nil {
		if apierrors.IsNotFound(err) {
			app.notFoundResponse(w, r)
			return
		}
		app.serverErrorResponse(w, r, err)
		return
	}

	envelope := GuardrailServerEnvelope{Data: *server}
	if err := app.WriteJSON(w, http.StatusOK, envelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// SetDefaultGuardrailConfigHandler changes a guardrails server's default
// configuration (the one applied to requests that do not pass
// guardrails.config_id). Access is gated by a SelfSubjectAccessReview for
// NemoGuardrails updates.
func (app *App) SetDefaultGuardrailConfigHandler(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
	ctx := r.Context()
	serverName := ps.ByName("name")
	namespace, ok := ctx.Value(constants.NamespaceHeaderParameterKey).(string)
	if !ok || namespace == "" {
		app.badRequestResponse(w, r, fmt.Errorf("missing namespace in request context"))
		return
	}

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	body, ok := app.readRequestBody(w, r)
	if !ok {
		return
	}
	var request models.GuardrailSetDefaultRequest
	if err := json.Unmarshal(body, &request); err != nil {
		app.badRequestResponse(w, r, fmt.Errorf("invalid request body: %w", err))
		return
	}
	if request.ConfigID == "" {
		app.badRequestResponse(w, r, fmt.Errorf("configId is required"))
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	allowed, err := client.CanUpdateNemoGuardrails(ctx, identity, namespace, serverName)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if !allowed {
		app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to update guardrails servers in namespace %s", namespace))
		return
	}

	server, err := app.repositories.Guardrails.SetDefaultConfig(client, ctx, identity, namespace, serverName, request.ConfigID)
	if err != nil {
		var configNotFound *repositories.ConfigNotFoundError
		var conflict *repositories.ServerConflictError
		switch {
		case apierrors.IsNotFound(err):
			app.notFoundResponse(w, r)
		case errors.As(err, &configNotFound):
			app.notFoundResponse(w, r)
		case errors.As(err, &conflict):
			// The preconditioned last-entry delete found the server
			// changed — the client retries and recomputes.
			app.conflictResponse(w, r, err)
		default:
			var gatewayManaged *repositories.GatewayManagedError
			if errors.As(err, &gatewayManaged) {
				app.conflictResponse(w, r, err)
				return
			}
			app.serverErrorResponse(w, r, err)
		}
		return
	}

	envelope := GuardrailServerEnvelope{Data: *server}
	if err := app.WriteJSON(w, http.StatusOK, envelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// AttachGuardrailServerConfigHandler attaches an existing guardrail
// configuration to a guardrails server, creating the server when it does not
// exist. This is step two of the two-step flow. Access is gated by
// SelfSubjectAccessReviews covering ConfigMap reads and NemoGuardrails
// creation or update.
func (app *App) AttachGuardrailServerConfigHandler(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
	ctx := r.Context()
	serverName := ps.ByName("name")
	namespace, ok := ctx.Value(constants.NamespaceHeaderParameterKey).(string)
	if !ok || namespace == "" {
		app.badRequestResponse(w, r, fmt.Errorf("missing namespace in request context"))
		return
	}

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	body, ok := app.readRequestBody(w, r)
	if !ok {
		return
	}
	var request models.GuardrailConfigAttachRequest
	if err := json.Unmarshal(body, &request); err != nil {
		app.badRequestResponse(w, r, fmt.Errorf("invalid request body: %w", err))
		return
	}
	if request.ConfigID == "" || request.ConfigurationName == "" {
		app.badRequestResponse(w, r, fmt.Errorf("configId and configurationName are required"))
		return
	}
	if err := repositories.ValidateServerName(serverName); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	if err := repositories.ValidateConfigID(request.ConfigID); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	// Determine the operation from the server's existence, then require
	// the permission matching it (same rationale as the apply handler:
	// an either-or gate lets a create-only caller modify an existing
	// server, or an update-only caller create one, wherever the write
	// runs on the backend's own credentials).
	_, getErr := client.GetNemoGuardrails(ctx, namespace, serverName)
	// The existence state this authorization decision was made from: the
	// repository fails with a conflict when its own read observes a
	// different state, forcing a retry and re-authorization.
	authorizedExisting := getErr == nil
	switch {
	case getErr == nil:
		canUpdate, permErr := client.CanUpdateNemoGuardrails(ctx, identity, namespace, serverName)
		if permErr != nil {
			app.serverErrorResponse(w, r, permErr)
			return
		}
		if !canUpdate {
			app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to update guardrails servers in namespace %s", namespace))
			return
		}
	case apierrors.IsNotFound(getErr):
		canCreate, permErr := client.CanCreateNemoGuardrails(ctx, identity, namespace)
		if permErr != nil {
			app.serverErrorResponse(w, r, permErr)
			return
		}
		if !canCreate {
			app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to create guardrails servers in namespace %s", namespace))
			return
		}
	case apierrors.IsForbidden(getErr):
		app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to access guardrails servers in namespace %s", namespace))
		return
	default:
		app.serverErrorResponse(w, r, getErr)
		return
	}

	server, err := app.repositories.Guardrails.AttachConfigurationToServer(
		client, ctx, identity, namespace, serverName, request, authorizedExisting)
	if err != nil {
		var configExists *repositories.ConfigIDExistsError
		var alreadyHosted *repositories.ConfigurationAlreadyHostedError
		var conflict *repositories.ServerConflictError
		switch {
		case apierrors.IsNotFound(err):
			app.notFoundResponse(w, r)
		case errors.As(err, &configExists), errors.As(err, &alreadyHosted):
			app.conflictResponse(w, r, err)
		case errors.As(err, &conflict):
			// The server's existence changed between authorization and
			// the write — the client retries and re-authorizes.
			app.conflictResponse(w, r, err)
		case apierrors.IsForbidden(err):
			// The repository requires the permission matching the actual
			// operation (create when the server is absent, update when it
			// exists); surface a denial as 403 rather than a raw 500.
			app.forbiddenResponse(w, r, err.Error())
		default:
			var gatewayManaged *repositories.GatewayManagedError
			if errors.As(err, &gatewayManaged) {
				app.conflictResponse(w, r, err)
				return
			}
			app.serverErrorResponse(w, r, err)
		}
		return
	}

	detail := &models.GuardrailServerDetail{GuardrailServer: *server}
	envelope := GuardrailServerEnvelope{Data: *detail}
	if err := app.WriteJSON(w, http.StatusCreated, envelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// RemoveGuardrailServerConfigHandler removes a configuration from a
// guardrails server; removing the last configuration deletes the server.
// Access is gated by SelfSubjectAccessReviews for updating and deleting
// NemoGuardrails (the CR is deleted when the last configuration goes).
func (app *App) RemoveGuardrailServerConfigHandler(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
	ctx := r.Context()
	serverName := ps.ByName("name")
	configID := ps.ByName("configId")
	namespace, ok := ctx.Value(constants.NamespaceHeaderParameterKey).(string)
	if !ok || namespace == "" {
		app.badRequestResponse(w, r, fmt.Errorf("missing namespace in request context"))
		return
	}

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	allowed, err := client.CanUpdateNemoGuardrails(ctx, identity, namespace, serverName)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if !allowed {
		app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to update guardrails servers in namespace %s", namespace))
		return
	}
	// Removing the last configuration deletes the NemoGuardrails CR, so
	// delete permission is required up front rather than surfacing a raw
	// Kubernetes Forbidden as a 500.
	canDelete, err := client.CanDeleteNemoGuardrails(ctx, identity, namespace, serverName)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if !canDelete {
		// Deleting permission is required because removing the last
		// configuration deletes the server; on multi-config servers the
		// removal itself only needs update permission, but the verbs are
		// checked together to keep the gate ahead of the mutation.
		app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to update and delete guardrails servers in namespace %s (removing the last configuration deletes the server)", namespace))
		return
	}

	serverDeleted, err := app.repositories.Guardrails.RemoveConfigFromServer(client, ctx, namespace, serverName, configID)
	if err != nil {
		var configNotFound *repositories.ConfigNotFoundError
		var conflict *repositories.ServerConflictError
		switch {
		case apierrors.IsNotFound(err):
			app.notFoundResponse(w, r)
		case errors.As(err, &configNotFound):
			app.notFoundResponse(w, r)
		case errors.As(err, &conflict):
			// The preconditioned last-entry delete found the server
			// changed — the client retries and recomputes.
			app.conflictResponse(w, r, err)
		default:
			var gatewayManaged *repositories.GatewayManagedError
			if errors.As(err, &gatewayManaged) {
				app.conflictResponse(w, r, err)
				return
			}
			app.serverErrorResponse(w, r, err)
		}
		return
	}

	if serverDeleted {
		// The last configuration was removed, taking the server with it.
		w.WriteHeader(http.StatusNoContent)
		return
	}

	server, err := app.repositories.Guardrails.GetServer(client, ctx, identity, namespace, serverName)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	envelope := GuardrailServerEnvelope{Data: *server}
	if err := app.WriteJSON(w, http.StatusOK, envelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// DeleteGuardrailServerHandler deletes a guardrails server CR only — its
// configuration ConfigMaps remain as detached configurations. Access is
// gated by a SelfSubjectAccessReview for deleting NemoGuardrails in the
// namespace.
func (app *App) DeleteGuardrailServerHandler(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
	ctx := r.Context()
	name := ps.ByName("name")
	namespace, ok := ctx.Value(constants.NamespaceHeaderParameterKey).(string)
	if !ok || namespace == "" {
		app.badRequestResponse(w, r, fmt.Errorf("missing namespace in request context"))
		return
	}

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	allowed, err := client.CanDeleteNemoGuardrails(ctx, identity, namespace, name)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if !allowed {
		app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to delete NemoGuardrails in namespace %s", namespace))
		return
	}

	if err := app.repositories.Guardrails.DeleteServer(client, ctx, namespace, name); err != nil {
		switch {
		case apierrors.IsNotFound(err):
			app.notFoundResponse(w, r)
		default:
			app.serverErrorResponse(w, r, err)
		}
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// DeleteGuardrailConfigurationHandler deletes a dashboard-managed guardrail
// configuration. Access is gated by a SelfSubjectAccessReview for deleting
// ConfigMaps in the namespace; configurations referenced by a server and
// hand-authored ConfigMaps are rejected.
func (app *App) DeleteGuardrailConfigurationHandler(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
	ctx := r.Context()
	name := ps.ByName("name")
	namespace := r.URL.Query().Get(string(constants.NamespaceHeaderParameterKey))
	if namespace == "" {
		app.badRequestResponse(w, r, fmt.Errorf("missing required query parameter: namespace"))
		return
	}

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	// The platform template namespace holds the operator-managed catalog;
	// deleting from it is rejected like create and update.
	if namespace == app.config.GuardrailsTemplateNamespace {
		app.badRequestResponse(w, r, fmt.Errorf("templates cannot be deleted in the platform template namespace %s", app.config.GuardrailsTemplateNamespace))
		return
	}

	allowed, err := client.CanDeleteConfigMaps(ctx, identity, namespace, name)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if !allowed {
		app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to delete ConfigMaps in namespace %s", namespace))
		return
	}

	if err := app.repositories.Guardrails.DeleteConfiguration(client, ctx, identity, namespace, name); err != nil {
		var inUse *repositories.ConfigurationInUseError
		var notManaged *repositories.NotDashboardManagedError
		var attachmentsUnavailable *repositories.AttachmentsUnavailableError
		switch {
		case apierrors.IsNotFound(err):
			app.notFoundResponse(w, r)
		case errors.As(err, &inUse):
			app.conflictResponse(w, r, err)
		case errors.As(err, &notManaged):
			// Matching the update handler: hand-authored ConfigMaps are
			// visible but not managed by the dashboard.
			app.forbiddenResponse(w, r, err.Error())
		case errors.As(err, &attachmentsUnavailable):
			// Deletion fails closed when attachments cannot be verified:
			// the requester cannot list servers, so references cannot be
			// ruled out.
			app.forbiddenResponse(w, r, err.Error())
		default:
			app.serverErrorResponse(w, r, err)
		}
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// TestGuardrailServerConfigHandler runs a test message through one
// configuration of a guardrails server: the BFF proxies the check and chat
// completion calls to the guardrail service with the requesting user's
// token, selecting the configuration through its config id. Access is gated
// by a SelfSubjectAccessReview for the nemoguardrails resource in the
// namespace; the guardrail's own kube-rbac-proxy additionally authorizes
// the forwarded token against the service resource.
func (app *App) TestGuardrailServerConfigHandler(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
	ctx := r.Context()
	serverName := ps.ByName("name")
	configID := ps.ByName("configId")
	namespace, ok := ctx.Value(constants.NamespaceHeaderParameterKey).(string)
	if !ok || namespace == "" {
		app.badRequestResponse(w, r, fmt.Errorf("missing namespace in request context"))
		return
	}

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	// Testing forwards the requester's credential to the guardrail
	// workload. In internal authentication mode the client's bearer token
	// is the backend's own credential — forwarding it to a
	// tenant-controlled workload would expose it — so the operation is
	// unavailable in that mode until a safe mechanism exists.
	if app.config.AuthMethod == config.AuthMethodInternal {
		app.forbiddenResponse(w, r, "guardrail testing is not available in internal authentication mode")
		return
	}

	body, ok := app.readRequestBody(w, r)
	if !ok {
		return
	}
	var request models.GuardrailTestRequest
	if err := json.Unmarshal(body, &request); err != nil {
		app.badRequestResponse(w, r, fmt.Errorf("invalid request body: %w", err))
		return
	}
	if strings.TrimSpace(request.Message) == "" {
		app.badRequestResponse(w, r, fmt.Errorf("message is required"))
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	// The primary operation reads one named server — a name-aware review
	// is the matching gate: resourceNames-scoped grants pass, and the
	// credential-forwarding test call stays behind the requester's own
	// authorization.
	allowed, err := client.CanGetNemoGuardrails(ctx, identity, namespace, serverName)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	if !allowed {
		app.forbiddenResponse(w, r, fmt.Sprintf("user is not allowed to get guardrails server %s in namespace %s", serverName, namespace))
		return
	}

	result, err := app.repositories.Guardrails.TestServerConfig(client, ctx, namespace, serverName, configID, request)
	if err != nil {
		var notReady *repositories.DeploymentNotReadyError
		var noRoute *repositories.NoExposedRouteError
		var notWired *repositories.ModelNotWiredError
		var nameRequired *repositories.ModelNameRequiredError
		var upstream *repositories.GuardrailUpstreamError
		var configNotFound *repositories.ConfigNotFoundError
		switch {
		case apierrors.IsNotFound(err):
			app.notFoundResponse(w, r)
		case errors.As(err, &configNotFound):
			app.notFoundResponse(w, r)
		case errors.As(err, &notReady), errors.As(err, &noRoute):
			app.conflictResponse(w, r, err)
		case errors.As(err, &notWired), errors.As(err, &nameRequired):
			app.badRequestResponse(w, r, err)
		case errors.As(err, &upstream):
			app.badGatewayResponse(w, r, err)
		default:
			app.serverErrorResponse(w, r, err)
		}
		return
	}

	envelope := GuardrailTestResultEnvelope{Data: *result}
	if err := app.WriteJSON(w, http.StatusOK, envelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// AccessReviewHandler performs a generic SelfSubjectAccessReview for the
// requester. The standalone frontend's permission checks call it (federated
// mode uses the host dashboard's equivalent); the review always evaluates
// the caller's own identity, so it reveals only what the caller may
// already ask the apiserver directly.
func (app *App) AccessReviewHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()

	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}

	body, ok := app.readRequestBody(w, r)
	if !ok {
		return
	}
	var request models.AccessReviewRequest
	if err := json.Unmarshal(body, &request); err != nil {
		app.badRequestResponse(w, r, fmt.Errorf("invalid request body: %w", err))
		return
	}
	if strings.TrimSpace(request.Verb) == "" || strings.TrimSpace(request.Resource) == "" {
		app.badRequestResponse(w, r, fmt.Errorf("verb and resource are required"))
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	allowed, err := client.SelfSubjectAccessReview(
		ctx, identity, request.Verb, request.Group, request.Resource, request.Namespace, request.Name)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	envelope := struct {
		Data models.AccessReviewResponse `json:"data"`
	}{Data: models.AccessReviewResponse{Allowed: allowed}}
	if err := app.WriteJSON(w, http.StatusOK, envelope, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}
