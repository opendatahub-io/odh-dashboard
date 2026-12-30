package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/julienschmidt/httprouter"
	k8sErrors "k8s.io/apimachinery/pkg/api/errors"

	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
	"github.com/opendatahub-io/maas-library/bff/internal/repositories"
)

type AppHandler func(app *App, w http.ResponseWriter, r *http.Request, params httprouter.Params)

func handlerWithApp(app *App, handle AppHandler) httprouter.Handle {
	return func(w http.ResponseWriter, r *http.Request, p httprouter.Params) {
		handle(app, w, r, p)
	}
}

// handlerWithMaasApi wraps a handler that depends on the upstream maas-api URL.
// Returns 503 while discovery is still in progress or maas-api is absent.
func handlerWithMaasApi(app *App, handle AppHandler) httprouter.Handle {
	return func(w http.ResponseWriter, r *http.Request, p httprouter.Params) {
		maasAPIURL, ok := app.resolveTenantMaaSAPIURL(w, r)
		if !ok {
			return
		}
		requestRepositories, repoErr := app.repositoriesForMaasAPIURL(maasAPIURL)
		if repoErr != nil {
			app.serverErrorResponse(w, r, repoErr)
			return
		}
		if !maasRepositoriesReady(requestRepositories) {
			app.serviceUnavailableResponse(w, r, "maas-api is not available")
			return
		}
		ctx := context.WithValue(r.Context(), constants.RequestRepositoriesKey, requestRepositories)
		handle(app, w, r.WithContext(ctx), p)
	}
}

// attachSubscriptionHandlers registers the subscription routes.
func attachSubscriptionHandlers(apiRouter *httprouter.Router, app *App) {
	apiRouter.GET(constants.SubscriptionListPath, handlerWithTenantNamespace(app, ListSubscriptionsHandler))
	apiRouter.GET(constants.SubscriptionInfoPath, handlerWithTenantNamespace(app, GetSubscriptionInfoHandler))
	apiRouter.GET(constants.GroupsListPath, handlerWithApp(app, ListGroupsHandler))
	apiRouter.POST(constants.SubscriptionCreatePath, handlerWithTenantNamespace(app, CreateSubscriptionHandler))
	apiRouter.PUT(constants.SubscriptionUpdatePath, handlerWithTenantNamespace(app, UpdateSubscriptionHandler))
	apiRouter.DELETE(constants.SubscriptionDeletePath, handlerWithTenantNamespace(app, DeleteSubscriptionHandler))
}

// ListSubscriptionsHandler handles GET /api/v1/all-subscriptions
// K8s calls: GET /k8s/v1/maassubscription
func ListSubscriptionsHandler(app *App, w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()

	subscriptions, err := app.requestRepositories(r).Subscriptions.ListSubscriptions(ctx)
	if err != nil {
		app.callerKubernetesErrorResponse(w, r, err)
		return
	}

	app.writeSubscriptionsResponse(w, r, subscriptions)
}

// ListAdminSubscriptionsHandler handles GET /api/v1/admin-subscriptions.
// Serves maas-api subscriptions for which the caller has the admin role,
// mapped onto the all-subscriptions shape. maas-api must be reachable
// (503 otherwise).
func ListAdminSubscriptionsHandler(app *App, w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()

	tenant, ok := app.resolveRequestedTenant(w, r)
	if !ok {
		return
	}
	namespace := app.config.MaaSSubscriptionNamespace
	if tenant != nil {
		// Empty as long as tenant discovery does not send it. The namespace is not read from the AITenant
		// here: this route serves the MaaS Portal, whose service account may not read AITenants.
		namespace = tenant.TenantNamespace
	}

	items, err := app.requestRepositories(r).APIKeys.ListSubscriptionsForApiKeys(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	adminItems := make([]models.SubscriptionListItem, 0, len(items))
	for _, item := range items {
		if slices.Contains(item.Roles, "admin") {
			adminItems = append(adminItems, item)
		}
	}

	app.writeSubscriptionsResponse(
		w,
		r,
		repositories.ConvertSubscriptionListItemsToSubscriptions(adminItems, namespace),
	)
}

// writeSubscriptionsResponse writes the shared subscriptions list envelope
// used by both /all-subscriptions and /admin-subscriptions.
func (app *App) writeSubscriptionsResponse(w http.ResponseWriter, r *http.Request, subscriptions []models.MaaSSubscription) {
	response := Envelope[[]models.MaaSSubscription, None]{
		Data: subscriptions,
	}

	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// GetSubscriptionInfoHandler handles GET /api/v1/subscription-info/:name
// K8s calls: GET /k8s/v1/maassubscription/:name, GET /k8s/v1/maasmodelref, GET /k8s/v1/maasauthpolicy
func GetSubscriptionInfoHandler(app *App, w http.ResponseWriter, r *http.Request, params httprouter.Params) {
	ctx := r.Context()
	name := params.ByName("name")
	if name == "" {
		app.badRequestResponse(w, r, errors.New("subscription name is required"))
		return
	}

	subscription, err := app.requestRepositories(r).Subscriptions.GetSubscription(ctx, name)
	if err != nil {
		if k8sErrors.IsNotFound(err) {
			app.notFoundResponse(w, r)
		} else {
			app.callerKubernetesErrorResponse(w, r, err)
		}
		return
	}

	modelRefSummaries, err := app.requestRepositories(r).Subscriptions.GetModelRefSummaries(ctx, subscription.ModelRefs)
	if err != nil {
		app.callerKubernetesErrorResponse(w, r, err)
		return
	}

	authPolicies, err := app.requestRepositories(r).Subscriptions.GetAuthPoliciesForSubscription(ctx, name)
	if err != nil {
		app.callerKubernetesErrorResponse(w, r, err)
		return
	}

	response := Envelope[models.SubscriptionInfoResponse, None]{
		Data: models.SubscriptionInfoResponse{
			Subscription: *subscription,
			ModelRefs:    modelRefSummaries,
			AuthPolicies: authPolicies,
		},
	}

	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// ListGroupsHandler handles GET /api/v1/all-groups
// K8s calls: GET /k8s/v1/groups (falls back to system:authenticated)
func ListGroupsHandler(app *App, w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()

	groups, err := app.repositories.Subscriptions.ListGroups(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	response := Envelope[[]string, None]{
		Data: groups,
	}

	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// CreateSubscriptionHandler handles POST /api/v1/new-subscription
// K8s calls: CREATE /k8s/v1/maassubscription, CREATE /k8s/v1/maasauthpolicy
func CreateSubscriptionHandler(app *App, w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()

	var request Envelope[models.CreateSubscriptionRequest, None]
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}

	if strings.TrimSpace(request.Data.Name) == "" {
		app.badRequestResponse(w, r, errors.New("name is required"))
		return
	}
	if err := validateSubscriptionModelRefs(request.Data.ModelRefs); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}

	result, err := app.requestRepositories(r).Subscriptions.CreateSubscription(ctx, request.Data)
	if err != nil {
		if k8sErrors.IsAlreadyExists(err) {
			app.errorResponse(w, r, &HTTPError{
				StatusCode: http.StatusConflict,
				Error:      ErrorPayload{Code: "409", Message: err.Error()},
			})
		} else {
			app.callerKubernetesErrorResponse(w, r, err)
		}
		return
	}

	response := Envelope[*models.CreateSubscriptionResponse, None]{
		Data: result,
	}

	if err := app.WriteJSON(w, http.StatusCreated, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// UpdateSubscriptionHandler handles PUT /api/v1/update-subscription/:name
// K8s calls: PUT /k8s/v1/maassubscription/:name, PUT /k8s/v1/maasauthpolicy/:name
func UpdateSubscriptionHandler(app *App, w http.ResponseWriter, r *http.Request, params httprouter.Params) {
	ctx := r.Context()
	name := params.ByName("name")
	if name == "" {
		app.badRequestResponse(w, r, errors.New("subscription name is required"))
		return
	}

	var request Envelope[models.UpdateSubscriptionRequest, None]
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}

	if err := validateSubscriptionModelRefs(request.Data.ModelRefs); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}

	result, err := app.requestRepositories(r).Subscriptions.UpdateSubscription(ctx, name, request.Data)
	if err != nil {
		if k8sErrors.IsNotFound(err) {
			app.errorResponse(w, r, &HTTPError{
				StatusCode: http.StatusNotFound,
				Error:      ErrorPayload{Code: "404", Message: fmt.Sprintf("MaaSSubscription '%s' not found", name)},
			})
		} else if k8sErrors.IsConflict(err) {
			app.errorResponse(w, r, &HTTPError{
				StatusCode: http.StatusConflict,
				Error: ErrorPayload{
					Code:    "409",
					Message: "This subscription was modified by someone else. Refresh the page and try again.",
				},
			})
		} else {
			app.callerKubernetesErrorResponse(w, r, err)
		}
		return
	}

	response := Envelope[*models.CreateSubscriptionResponse, None]{
		Data: result,
	}

	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func validateSubscriptionModelRefs(refs []models.ModelSubscriptionRef) error {
	if len(refs) == 0 {
		return errors.New("at least one modelRef is required")
	}
	for _, ref := range refs {
		if !ref.Unlimited && len(ref.TokenRateLimits) == 0 {
			return fmt.Errorf("modelRef %q requires at least one tokenRateLimit or unlimited: true", ref.Name)
		}
	}
	return nil
}

// DeleteSubscriptionHandler handles DELETE /api/v1/subscription/:name
// K8s calls: DELETE /k8s/v1/maassubscription/:name
func DeleteSubscriptionHandler(app *App, w http.ResponseWriter, r *http.Request, params httprouter.Params) {
	ctx := r.Context()
	name := params.ByName("name")
	if name == "" {
		app.badRequestResponse(w, r, errors.New("subscription name is required"))
		return
	}

	if err := app.requestRepositories(r).Subscriptions.DeleteSubscription(ctx, name); err != nil {
		if k8sErrors.IsNotFound(err) {
			app.errorResponse(w, r, &HTTPError{
				StatusCode: http.StatusNotFound,
				Error:      ErrorPayload{Code: "404", Message: err.Error()},
			})
		} else {
			app.callerKubernetesErrorResponse(w, r, err)
		}
		return
	}

	response := Envelope[None, None]{
		Data: nil,
	}

	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}
