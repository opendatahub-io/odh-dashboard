package api

import (
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/constants"
	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
)

// ConnectionCredentialsPath exposes the credential values stored in the secret
// referenced by a connection. The Data Connect Hub REST API does not return
// secret data, so the BFF reads the secret directly with the caller's identity.
const ConnectionCredentialsPath = ApiPathPrefix + "/connections/:id/credentials"

type ConnectionCredentials struct {
	Credentials map[string]string `json:"credentials"`
}

type ConnectionCredentialsResponse Envelope[ConnectionCredentials, None]

func (app *App) GetConnectionCredentialsHandler(w http.ResponseWriter, r *http.Request, params httprouter.Params) {
	namespace := r.URL.Query().Get(string(constants.NamespaceHeaderParameterKey))
	if err := validateNamespace(namespace); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}

	identity, ok := r.Context().Value(constants.RequestIdentityKey).(*k8s.RequestIdentity)
	if !ok || identity == nil {
		app.badRequestResponse(w, r, fmt.Errorf("missing RequestIdentity in context"))
		return
	}
	if !app.authorizeNamespace(w, r, namespace, identity, "get", "data-connections") {
		return
	}

	connectionID := params.ByName("id")
	if err := validateID("path parameter", "id", connectionID); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	connectionID = strings.ToLower(connectionID)

	repository, err := app.dataConnectHubRepository(r.Context(), identity, namespace)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	connection, err := repository.GetConnection(r.Context(), connectionID)
	if err != nil {
		app.dataConnectHubErrorResponse(w, r, err)
		return
	}

	secretName := connection.Resource.CredentialsRef.Secret
	if secretName == "" {
		app.badRequestResponse(w, r, fmt.Errorf("connection does not reference a credentials secret"))
		return
	}

	responseHeaders := http.Header{}
	responseHeaders.Set("Cache-Control", "no-store")

	if app.config.MockK8Client {
		if err := app.WriteJSON(w, http.StatusOK, ConnectionCredentialsResponse{Data: mockConnectionCredentials()}, responseHeaders); err != nil {
			app.serverErrorResponse(w, r, err)
		}
		return
	}

	if !app.authorizeResource(w, r, namespace, identity, "get", "", "secrets") {
		return
	}
	client, err := app.kubernetesClientFactory.GetClient(r.Context())
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
		return
	}
	credentials, err := app.repositories.ConnectionCredentials.GetCredentials(client, r.Context(), namespace, secretName)
	if err != nil {
		if errors.Is(err, k8s.ErrSecretNotFound) {
			app.notFoundResponse(w, r)
			return
		}
		if errors.Is(err, k8s.ErrSecretBinaryData) {
			app.unprocessableEntityResponse(w, r, "connection credentials contain binary data and cannot be edited")
			return
		}
		if k8serrors.IsForbidden(err) || k8serrors.IsUnauthorized(err) {
			// The SSAR above only pre-checks access; an admission policy or an
			// RBAC change can still reject the actual Secret read.
			app.forbiddenResponse(w, r, "user does not have permission to read the connection credentials secret")
			return
		}
		app.serverErrorResponse(w, r, fmt.Errorf("failed to read connection credentials: %w", err))
		return
	}

	if err := app.WriteJSON(w, http.StatusOK, ConnectionCredentialsResponse{Data: ConnectionCredentials{Credentials: credentials}}, responseHeaders); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func mockConnectionCredentials() ConnectionCredentials {
	return ConnectionCredentials{
		Credentials: map[string]string{
			"url":      "postgresql://localhost:5432/database",
			"region":   "us-east-1",
			"username": "postgres",
			"password": "postgres",
		},
	}
}
