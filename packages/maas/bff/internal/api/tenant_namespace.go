package api

import (
	"context"
	"errors"
	"net/http"

	"github.com/julienschmidt/httprouter"
	k8sErrors "k8s.io/apimachinery/pkg/api/errors"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
	"github.com/opendatahub-io/maas-library/bff/internal/repositories"
)

// handlerWithTenantNamespace wraps a handler that works on the subscriptions and policies of one namespace.
// With the x-maas-tenant header, requestRepositories returns repositories for the namespace of that tenant.
// The caller's token is still used, so Kubernetes decides what the caller may do there. Without user token
// authentication there is no such token, only the BFF's own credentials, so the header is refused.
func handlerWithTenantNamespace(app *App, handle AppHandler) httprouter.Handle {
	return func(w http.ResponseWriter, r *http.Request, p httprouter.Params) {
		tenant, ok := app.resolveRequestedTenant(w, r)
		if !ok {
			return
		}
		// The mock repositories have the same data for every tenant.
		if tenant == nil || app.config.MockK8Client {
			handle(app, w, r, p)
			return
		}
		if app.config.AuthMethod != config.AuthMethodUser {
			app.logger.Error("Refused the tenant header: it needs user token authentication", "authMethod", app.config.AuthMethod)
			app.tenantErrorResponse(w, r, http.StatusServiceUnavailable, "configuration_error", "Selecting a tenant needs user token authentication")
			return
		}
		namespace, ok := app.resolveTenantNamespace(w, r, *tenant)
		if !ok {
			return
		}
		ctx := context.WithValue(r.Context(), constants.RequestRepositoriesKey, app.repositoriesForNamespace(namespace))
		handle(app, w, r.WithContext(ctx), p)
	}
}

// resolveTenantNamespace returns the namespace of the tenant, or writes an error and returns false.
func (app *App) resolveTenantNamespace(w http.ResponseWriter, r *http.Request, tenant models.TenantInfo) (string, bool) {
	namespace, err := app.repositories.AITenants.TenantNamespace(r.Context(), tenant)
	if err == nil {
		return namespace, true
	}
	app.logger.Warn("Tenant namespace lookup failed", "tenant", tenant.Name, "error", err)
	if errors.Is(err, repositories.ErrTenantNotFound) {
		app.tenantErrorResponse(w, r, http.StatusNotFound, "tenant_not_found", "The requested tenant was not found")
	} else {
		app.tenantErrorResponse(w, r, http.StatusServiceUnavailable, "tenant_lookup_unavailable", "The namespace of the requested tenant is not available")
	}
	return "", false
}

func (app *App) repositoriesForNamespace(namespace string) *repositories.Repositories {
	requestRepositories := *app.repositories
	requestRepositories.Subscriptions = repositories.NewSubscriptionsRepository(app.logger, app.kubernetesClientFactory, namespace)
	requestRepositories.Policies = repositories.NewPoliciesRepository(app.logger, app.kubernetesClientFactory, namespace)
	requestRepositories.Yaml = repositories.NewYamlRepository(app.logger, app.kubernetesClientFactory, namespace)
	return &requestRepositories
}

// callerKubernetesErrorResponse answers a failed Kubernetes call that used the caller's token. Unlike
// serverErrorResponse it keeps a 403, which would be wrong for a call with the BFF's service account.
func (app *App) callerKubernetesErrorResponse(w http.ResponseWriter, r *http.Request, err error) {
	if !k8sErrors.IsForbidden(err) {
		app.serverErrorResponse(w, r, err)
		return
	}
	// The Kubernetes message names the namespace of the tenant.
	if len(r.Header.Values(constants.MaaSTenantHeader)) > 0 {
		app.forbiddenResponse(w, r, err.Error())
		return
	}
	app.LogError(r, err)
	app.errorResponse(w, r, &HTTPError{
		StatusCode: http.StatusForbidden,
		Error:      ErrorPayload{Code: "403", Message: err.Error()},
	})
}
