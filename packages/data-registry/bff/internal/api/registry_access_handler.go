package api

import (
	"fmt"
	"net/http"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-registry/bff/internal/constants"
	"github.com/opendatahub-io/data-registry/bff/internal/integrations/kubernetes"
	"k8s.io/apimachinery/pkg/util/validation"
)

type RegistryAccessEnvelope Envelope[kubernetes.RegistryAccess, None]

func (app *App) GetRegistryAccessHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	namespace := r.URL.Query().Get("namespace")
	if len(validation.IsDNS1123Label(namespace)) > 0 {
		app.badRequestResponse(w, r, fmt.Errorf("invalid project namespace"))
		return
	}

	ctx := r.Context()
	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil || identity.Token == "" {
		app.unauthorizedResponse(w, r, fmt.Errorf("missing user identity"))
		return
	}
	if app.kubernetesClientFactory == nil {
		app.serverErrorResponse(w, r, fmt.Errorf("kubernetes client factory is unavailable"))
		return
	}

	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}

	// Advisory for the UI. Feast still enforces each write.
	access, err := client.GetRegistryAccess(ctx, namespace)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}

	if err := app.WriteJSON(w, http.StatusOK, RegistryAccessEnvelope{Data: access}, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}
