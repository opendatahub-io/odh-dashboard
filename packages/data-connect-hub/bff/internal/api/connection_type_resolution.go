package api

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/models"
)

func (app *App) resolveConnectionTypesParameter(w http.ResponseWriter, r *http.Request, namespace string, identity *kubernetes.RequestIdentity) (resolve, ok bool) {
	query, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		app.badRequestResponse(w, r, fmt.Errorf("invalid query parameters: %w", err))
		return false, false
	}
	values, present := query["resolve_connection_types"]
	if !present {
		return false, true
	}
	if len(values) != 1 || (values[0] != "true" && values[0] != "false") {
		app.badRequestResponse(w, r, fmt.Errorf("query parameter 'resolve_connection_types' must be true or false"))
		return false, false
	}
	resolve = values[0] == "true"
	if resolve && !app.authorizeNamespace(w, r, namespace, identity, "get", "data-connection-types") {
		return false, false
	}
	return resolve, true
}

// Resolve all referenced types with one upstream list operation, including when
// multiple connections reference the same type. Leave unavailable types unresolved
// so a dangling reference does not prevent returning the connections list.
func resolveConnectionTypes(ctx context.Context, repository dataConnectHubReader, connections []Connection) error {
	ids := make([]string, len(connections))
	for i := range connections {
		ids[i] = connections[i].Resource.DataConnectionTypeID
	}
	types, err := repository.ListConnectionTypesByIDs(ctx, ids)
	if err != nil {
		return err
	}
	byID := make(map[string]*ConnectionType, len(types))
	for i := range types {
		byID[strings.ToLower(types[i].Metadata.ID)] = &types[i]
	}
	for i := range connections {
		id := connections[i].Resource.DataConnectionTypeID
		connectionType := byID[strings.ToLower(id)]
		if connectionType == nil {
			continue
		}
		if err := validateResolvedConnectionType(connectionType, id); err != nil {
			return err
		}
		connections[i].Resource.DataConnectionType = connectionType
	}
	return nil
}

func validateResolvedConnectionType(connectionType *ConnectionType, id string) error {
	if connectionType == nil || !strings.EqualFold(connectionType.Metadata.ID, id) {
		return fmt.Errorf("invalid resolved connection type for %q", id)
	}
	return models.ValidateConnectionType(*connectionType)
}
