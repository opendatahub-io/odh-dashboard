package repositories

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strings"

	"github.com/google/uuid"
	"github.com/opendatahub-io/data-registry/bff/internal/integrations/bffclient"
	"github.com/opendatahub-io/data-registry/bff/internal/models"
)

const errCodeDCHListEndpointNotFound = "DCH_LIST_ENDPOINT_NOT_FOUND"

type classifiedDCHListError struct {
	*bffclient.BFFClientError
	cause error
}

func (e *classifiedDCHListError) Unwrap() error { return e.cause }

// As exposes the sanitized classification to callers while Unwrap preserves the original error
// for internal diagnostics.
func (e *classifiedDCHListError) As(target any) bool {
	classified, ok := target.(**bffclient.BFFClientError)
	if !ok {
		return false
	}
	*classified = e.BFFClientError
	return true
}

// Decode only fields needed for display. Credentials and arbitrary properties are never relayed.
type dchConnection struct {
	Metadata struct {
		ID       string          `json:"id"`
		TenantID json.RawMessage `json:"tenant_id"`
	} `json:"metadata"`
	Resource struct {
		Name               string             `json:"name"`
		TypeID             string             `json:"data_connection_type_id"`
		DataConnectionType *dchConnectionType `json:"data_connection_type"`
	} `json:"resource"`
}

type dchConnectionType struct {
	Metadata struct {
		ID string `json:"id"`
	} `json:"metadata"`
	Resource struct {
		Provider string `json:"provider"`
	} `json:"resource"`
}

// DCHFallbackAllowed deliberately uses error codes, not HTTP status alone: locally detected
// malformed responses and upstream UPSTREAM_INVALID_RESPONSE errors must not trigger Secret
// fallback. DCH can return Forbidden when its backing API and RBAC resources are not installed
// or the caller cannot read connection types, so that error falls back to the independently
// authorized project Secret lookup.
func DCHFallbackAllowed(err error) bool {
	var upstream *bffclient.BFFClientError
	if !errors.As(err, &upstream) {
		return false
	}
	switch upstream.Code {
	case bffclient.ErrCodeConnectionFailed,
		bffclient.ErrCodeTimeout,
		bffclient.ErrCodeServerUnavailable,
		bffclient.ErrCodeForbidden,
		errCodeDCHListEndpointNotFound:
		return true
	default:
		return false
	}
}

// A 404 from the DCH connections endpoint means the configured integration cannot serve
// connection lists (for example, when the DCH backend/API is not installed yet). Other 4xx
// responses and malformed contracts remain errors.
func reclassifyDCHListNotFound(err error) error {
	var upstream *bffclient.BFFClientError
	if !errors.As(err, &upstream) {
		return err
	}
	if upstream.Code != bffclient.ErrCodeNotFound {
		return err
	}
	return &classifiedDCHListError{
		BFFClientError: bffclient.NewBFFClientErrorWithTarget(
			errCodeDCHListEndpointNotFound,
			"DCH connection list endpoint is not available",
			bffclient.BFFTargetDCH,
			upstream.StatusCode,
		),
		cause: err,
	}
}

func invalidDCHResponse() error {
	return bffclient.NewInvalidResponseError(bffclient.BFFTargetDCH, "invalid DCH connection lookup response")
}

// DCH connection IDs are stored as UUID references by the Data Registry API.
func validDCHConnectionID(id string) bool {
	return len(id) == 36 && uuid.Validate(id) == nil
}

// DCH connector type IDs are opaque strings (for example, "s3" or "postgresql").
func validDCHTypeID(id string) bool {
	return strings.TrimSpace(id) != ""
}

// tenant_id is optional on DCH connections. The namespace-scoped list endpoint
// supplies the ownership scope; when DCH includes tenant_id, verify it agrees.
func validDCHTenantID(tenantID json.RawMessage, namespace string) bool {
	if len(tenantID) == 0 {
		return true
	}
	var value string
	if err := json.Unmarshal(tenantID, &value); err != nil {
		return false
	}
	return value == namespace
}

func (r *ConnectionRepository) GetDCHConnections(ctx context.Context, client bffclient.BFFClientInterface, namespace string, logger *slog.Logger) ([]models.ConnectionModel, *models.ConnectionsMetadata, error) {
	var connections struct {
		Data []dchConnection `json:"data"`
	}
	query := "?" + url.Values{
		"namespace":                {namespace},
		"resolve_connection_types": {"true"},
	}.Encode()
	if err := client.Call(ctx, http.MethodGet, "/connections"+query, nil, &connections); err != nil {
		return nil, nil, reclassifyDCHListNotFound(err)
	}
	if connections.Data == nil {
		return nil, nil, invalidDCHResponse()
	}
	result := make([]models.ConnectionModel, 0, len(connections.Data))
	var metadata *models.ConnectionsMetadata
	unresolvedTypeWarningAdded := false
	seen := make(map[string]bool, len(connections.Data))
	for _, connection := range connections.Data {
		// Contract violations fail the whole list; an absent embedded type only omits that connection.
		if !validDCHConnectionID(connection.Metadata.ID) || seen[connection.Metadata.ID] ||
			!validDCHTypeID(connection.Resource.TypeID) || strings.TrimSpace(connection.Resource.Name) == "" ||
			!validDCHTenantID(connection.Metadata.TenantID, namespace) {
			return nil, nil, invalidDCHResponse()
		}
		seen[connection.Metadata.ID] = true
		connectionType := connection.Resource.DataConnectionType
		if connectionType != nil &&
			(!validDCHTypeID(connectionType.Metadata.ID) ||
				!strings.EqualFold(connectionType.Metadata.ID, connection.Resource.TypeID) ||
				strings.TrimSpace(connectionType.Resource.Provider) == "") {
			return nil, nil, invalidDCHResponse()
		}
		if connectionType == nil {
			logger.Warn("DCH connection type could not be resolved", "namespace", namespace, "connection_id", connection.Metadata.ID, "type_id", connection.Resource.TypeID)
			if !unresolvedTypeWarningAdded {
				if metadata == nil {
					metadata = &models.ConnectionsMetadata{}
				}
				metadata.Warnings = append(metadata.Warnings, models.ConnectionWarning{
					Code: "UNRESOLVED_CONNECTION_TYPE", Message: "Some connections could not be loaded because their connector types are unavailable.",
				})
				unresolvedTypeWarningAdded = true
			}
			continue
		}
		provider := connectionType.Resource.Provider
		result = append(result, models.ConnectionModel{Type: "dch", ID: connection.Metadata.ID, Name: connection.Resource.Name, ConnectionType: &provider})
	}
	return result, metadata, nil
}
