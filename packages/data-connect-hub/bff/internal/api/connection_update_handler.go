package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/constants"
	httpclient "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/httpclient"
	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/models"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/repositories"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/util/validation"
)

// UpdateConnectionRequest is the BFF-level payload used by the edit wizard.
// The connection type, format, and tenant cannot be changed.
type UpdateConnectionRequest struct {
	Name *string `json:"name,omitempty"`
	// Description is a raw value so that an omitted field can be distinguished
	// from an explicit null (which clears the description).
	Description json.RawMessage  `json:"description,omitempty"`
	Properties  stringProperties `json:"properties,omitempty"`
	Credentials stringProperties `json:"credentials,omitempty"`
}

func (app *App) UpdateConnectionHandler(w http.ResponseWriter, r *http.Request, params httprouter.Params) {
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
	if !app.authorizeNamespace(w, r, namespace, identity, "update", "data-connections") {
		return
	}

	connectionID := params.ByName("id")
	if err := validateID("path parameter", "id", connectionID); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	connectionID = strings.ToLower(connectionID)

	var request UpdateConnectionRequest
	if err := app.ReadJSON(w, r, &request); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	description, hasDescription, err := parseOptionalDescription(request.Description)
	if err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	if request.Name != nil {
		if *request.Name == "" {
			app.badRequestResponse(w, r, fmt.Errorf("name must not be empty"))
			return
		}
		if errors := validation.IsDNS1123Label(*request.Name); len(errors) > 0 {
			app.badRequestResponse(w, r, fmt.Errorf("invalid name: must be a valid RFC 1123 DNS label"))
			return
		}
	}
	if request.Credentials != nil && len(request.Credentials) == 0 {
		app.badRequestResponse(w, r, fmt.Errorf("credentials must not be empty"))
		return
	}
	for key := range request.Credentials {
		if errors := validation.IsConfigMapKey(key); len(errors) > 0 {
			app.badRequestResponse(w, r, fmt.Errorf("invalid credential key %q: %s", key, errors[0]))
			return
		}
	}
	if request.Name == nil && !hasDescription && request.Properties == nil && request.Credentials == nil {
		app.badRequestResponse(w, r, fmt.Errorf("request does not contain any changes"))
		return
	}

	repository, err := app.dataConnectHubRepository(r.Context(), identity, namespace)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	current, err := repository.GetConnection(r.Context(), connectionID)
	if err != nil {
		app.dataConnectHubErrorResponse(w, r, err)
		return
	}

	if app.config.MockHTTPClient {
		updated := applyConnectionUpdate(current, request.Name, description, hasDescription, request.Properties)
		if err := app.WriteJSON(w, http.StatusOK, ConnectionResponse{Data: updated}, nil); err != nil {
			app.serverErrorResponse(w, r, err)
		}
		return
	}

	var (
		k8sClient  k8s.KubernetesClientInterface
		secretName string
	)
	if request.Credentials != nil {
		secretName = current.Resource.CredentialsRef.Secret
		if secretName == "" {
			app.badRequestResponse(w, r, fmt.Errorf("connection does not reference a credentials secret"))
			return
		}
		if !app.authorizeResource(w, r, namespace, identity, "update", "", "secrets") {
			return
		}
		if app.kubernetesClientFactory == nil {
			app.serverErrorResponse(w, r, fmt.Errorf("kubernetes client is not configured"))
			return
		}
		k8sClient, err = app.kubernetesClientFactory.GetClient(r.Context())
		if err != nil {
			app.serverErrorResponse(w, r, fmt.Errorf("failed to get Kubernetes client: %w", err))
			return
		}

	}

	patch := map[string]any{}
	if request.Name != nil {
		patch["name"] = *request.Name
	}
	if hasDescription {
		if description == nil {
			patch["description"] = nil
		} else {
			patch["description"] = *description
		}
	}
	if request.Properties != nil {
		// DCH applies an RFC 7396 merge patch, so removed keys must be sent as
		// explicit nulls or they would be retained from the existing connection.
		propertiesPatch := make(map[string]any, len(request.Properties)+len(current.Resource.Properties))
		for key, value := range request.Properties {
			propertiesPatch[key] = value
		}
		for key := range current.Resource.Properties {
			if _, ok := request.Properties[key]; !ok {
				propertiesPatch[key] = nil
			}
		}
		patch["properties"] = propertiesPatch
	}
	if request.Credentials != nil && len(patch) == 0 {
		// Credentials-only updates still need an upstream connection PATCH so DCH
		// advances metadata.updated_at. The UI uses that timestamp to mark the old
		// verification result stale. Use an empty properties merge patch as a
		// metadata touch: it leaves existing properties unchanged and avoids
		// replaying any previously read connection fields.
		patch["properties"] = map[string]any{}
	}

	apiURL := app.config.DataConnectHubAPIURL
	if app.dataConnectHubAPIURL != nil {
		apiURL = app.dataConnectHubAPIURL.Get()
	}
	if apiURL == "" {
		app.serverErrorResponse(w, r, fmt.Errorf("data connect hub API URL is not configured"))
		return
	}
	headers, err := app.dataConnectHubHeaders(r.Context(), identity, namespace)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	client, err := app.newDataConnectHubHTTPClient(apiURL, headers)
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to create Data Connect Hub client: %w", err))
		return
	}

	// Update the secret first so a secret failure cannot leave the connection
	// metadata persisted without matching credentials. If the connection patch
	// later fails, restore the previous secret as a best-effort compensation.
	writtenSecretVersion := ""
	var previousCredentials map[string]string
	if request.Credentials != nil {
		version, previous, err := app.repositories.ConnectionCredentials.UpdateCredentials(k8sClient, r.Context(), namespace, secretName, request.Credentials)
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
				// RBAC change can still reject the actual Secret write.
				app.forbiddenResponse(w, r, "user does not have permission to update the connection credentials secret")
				return
			}
			app.serverErrorResponse(w, r, fmt.Errorf("failed to update connection credentials: %w", err))
			return
		}
		writtenSecretVersion = version
		previousCredentials = previous
	}

	// Only a definitive upstream rejection justifies restoring credentials.
	// Other failures are ambiguous: the provider may have committed the update,
	// so leave credentials in place and let the caller retry or refresh.
	maybeRestoreCredentials := func(patchErr error) {
		if request.Credentials == nil {
			return
		}
		if isDefinitiveConnectionPatchRejection(patchErr) || isTransportFailureBeforeSend(patchErr) {
			app.restoreSecretData(r.Context(), k8sClient, namespace, secretName, writtenSecretVersion, previousCredentials)
			return
		}
		app.logger.Warn(
			"not restoring connection credentials after uncertain connection patch failure",
			"connection_id", connectionID,
			"error", patchErr,
		)
	}

	var updated Connection
	if len(patch) > 0 {
		body, err := json.Marshal(patch)
		if err != nil {
			app.serverErrorResponse(w, r, fmt.Errorf("failed to encode update connection request: %w", err))
			return
		}
		responseBody, err := client.PATCH(
			"/api/v1alpha1/data/connections/"+url.PathEscape(connectionID),
			bytes.NewReader(body),
		)
		if err != nil {
			maybeRestoreCredentials(err)
			if app.upstreamErrorResponse(w, r, err) {
				return
			}
			app.serverErrorResponse(w, r, fmt.Errorf("failed to update data connection: %w", err))
			return
		}
		var upstream models.UpstreamConnection
		if err := json.Unmarshal(responseBody, &upstream); err != nil {
			decodeErr := &repositories.InvalidUpstreamResponseError{
				Err: fmt.Errorf("failed to decode updated data connection: %w", err),
			}
			maybeRestoreCredentials(decodeErr)
			app.dataConnectHubErrorResponse(w, r, decodeErr)
			return
		}
		updated = Connection(upstream)
		models.NormalizeConnection(&updated)
		if err := validateConnection(updated); err != nil {
			validateErr := &repositories.InvalidUpstreamResponseError{Err: err}
			maybeRestoreCredentials(validateErr)
			app.dataConnectHubErrorResponse(w, r, validateErr)
			return
		}
	} else {
		updated = current
	}

	if err := app.WriteJSON(w, http.StatusOK, ConnectionResponse{Data: updated}, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func (app *App) restoreSecretData(
	ctx context.Context,
	client k8s.KubernetesClientInterface,
	namespace string,
	secretName string,
	expectedVersion string,
	credentials map[string]string,
) {
	if client == nil || secretName == "" {
		return
	}
	if credentials == nil {
		// No previous-data snapshot was captured, so restoring would replace the
		// secret with empty data. Leave the credentials untouched instead.
		app.logger.Warn(
			"skipping connection credential rollback because no previous-data snapshot was captured",
			"namespace", namespace,
			"secret", secretName,
		)
		return
	}
	if err := app.repositories.ConnectionCredentials.RestoreCredentials(
		client,
		context.WithoutCancel(ctx),
		namespace,
		secretName,
		expectedVersion,
		credentials,
	); err != nil {
		if errors.Is(err, k8s.ErrSecretVersionConflict) {
			app.logger.Warn(
				"skipping connection credential rollback because the secret changed after the update",
				"namespace", namespace,
				"secret", secretName,
				"expected_version", expectedVersion,
				"error", err,
			)
			return
		}
		app.logger.Error(
			"failed to restore connection credentials after update failure",
			"namespace", namespace,
			"secret", secretName,
			"error", err,
		)
	}
}

func isDefinitiveConnectionPatchRejection(err error) bool {
	var upstreamErr *httpclient.HTTPError
	return errors.As(err, &upstreamErr) && upstreamErr.StatusCode >= 400 && upstreamErr.StatusCode < 500
}

func isTransportFailureBeforeSend(err error) bool {
	var transportErr *httpclient.TransportError
	// Only a failure that occurred before any connection was obtained (DNS, dial,
	// or TLS setup) proves the request was never sent. Once connected, the request
	// may have reached the provider, so the failure is ambiguous and must not
	// trigger a rollback.
	return errors.As(err, &transportErr) && !transportErr.Connected
}

func parseOptionalDescription(raw json.RawMessage) (*string, bool, error) {
	if len(raw) == 0 {
		return nil, false, nil
	}
	if string(raw) == "null" {
		return nil, true, nil
	}
	var description string
	if err := json.Unmarshal(raw, &description); err != nil {
		return nil, true, fmt.Errorf("description must be a string or null")
	}
	return &description, true, nil
}

func applyConnectionUpdate(
	connection Connection,
	name *string,
	description *string,
	hasDescription bool,
	properties map[string]string,
) Connection {
	if name != nil {
		connection.Resource.Name = *name
	}
	if hasDescription {
		connection.Resource.Description = description
	}
	if properties != nil {
		connection.Resource.Properties = properties
	}
	return connection
}
