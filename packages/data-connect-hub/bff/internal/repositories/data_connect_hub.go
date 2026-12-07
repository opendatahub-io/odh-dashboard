package repositories

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/url"
	"strings"

	"github.com/google/uuid"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/models"
)

// DataConnectHubHTTPClient is the transport required by the DCH read operations.
type DataConnectHubHTTPClient interface {
	GETWithContext(context.Context, string) ([]byte, error)
}

// DataConnectHubRepository exposes typed DCH API operations. Construct one per
// request with the caller's identity and tenant headers on its HTTP client.
type DataConnectHubRepository struct {
	client       DataConnectHubHTTPClient
	logger       *slog.Logger
	warnings     *ConnectionTypeWarnings
	warningScope string
}

func NewDataConnectHubRepository(client DataConnectHubHTTPClient, logger *slog.Logger, warnings *ConnectionTypeWarnings, warningScope string) *DataConnectHubRepository {
	if logger == nil {
		logger = slog.Default()
	}
	if warnings == nil {
		warnings = &ConnectionTypeWarnings{}
	}
	return &DataConnectHubRepository{client: client, logger: logger, warnings: warnings, warningScope: warningScope}
}

const dataConnectionsPath = "/api/v1alpha1/data/connections"
const dataConnectionTypesPath = "/api/v1alpha1/data/connection-types"

func (r *DataConnectHubRepository) ListConnections(ctx context.Context) ([]models.Connection, error) {
	var response struct {
		Items []models.UpstreamConnection `json:"items"`
	}
	if err := r.get(ctx, dataConnectionsPath, &response); err != nil {
		return nil, fmt.Errorf("failed to list data connections: %w", err)
	}
	if response.Items == nil {
		return nil, &InvalidUpstreamResponseError{Err: fmt.Errorf("failed to list data connections: response is missing an items array")}
	}
	connections := make([]models.Connection, len(response.Items))
	for i := range response.Items {
		connections[i] = models.Connection(response.Items[i])
		if err := models.ValidateConnection(connections[i]); err != nil {
			return nil, &InvalidUpstreamResponseError{Err: fmt.Errorf("invalid data connection at index %d: %w", i, err)}
		}
		models.NormalizeConnection(&connections[i])
	}
	return connections, nil
}

func (r *DataConnectHubRepository) GetConnection(ctx context.Context, id string) (models.Connection, error) {
	var response models.UpstreamConnection
	if err := r.get(ctx, dataConnectionsPath+"/"+url.PathEscape(id), &response); err != nil {
		return models.Connection{}, fmt.Errorf("failed to get data connection: %w", err)
	}
	connection := models.Connection(response)
	if err := models.ValidateConnection(connection); err != nil {
		return connection, &InvalidUpstreamResponseError{Err: err}
	}
	if !strings.EqualFold(connection.Metadata.ID, id) {
		return connection, &InvalidUpstreamResponseError{Err: fmt.Errorf("data connection response ID does not match the requested ID")}
	}
	models.NormalizeConnection(&connection)
	return connection, nil
}

// ListConnectionTypes omits malformed entries so valid types remain available.
func (r *DataConnectHubRepository) ListConnectionTypes(ctx context.Context) ([]models.ConnectionType, error) {
	return r.listConnectionTypes(ctx, nil)
}

// ListConnectionTypesByIDs validates only referenced types while retaining a
// single upstream list request. An invalid referenced type fails resolution.
func (r *DataConnectHubRepository) ListConnectionTypesByIDs(ctx context.Context, ids []string) ([]models.ConnectionType, error) {
	referenced := make(map[string]struct{}, len(ids))
	for _, id := range ids {
		referenced[strings.ToLower(id)] = struct{}{}
	}
	return r.listConnectionTypes(ctx, referenced)
}

func (r *DataConnectHubRepository) listConnectionTypes(ctx context.Context, referenced map[string]struct{}) ([]models.ConnectionType, error) {
	var response struct {
		Items []json.RawMessage `json:"items"`
	}
	if err := r.get(ctx, dataConnectionTypesPath, &response); err != nil {
		return nil, fmt.Errorf("failed to list connection types: %w", err)
	}
	if response.Items == nil {
		return nil, &InvalidUpstreamResponseError{Err: fmt.Errorf("failed to list connection types: response is missing an items array")}
	}
	types := make([]models.ConnectionType, 0, len(response.Items))
	var droppedIndices []int
	for i, item := range response.Items {
		if referenced != nil {
			var identity struct {
				Metadata struct {
					ID string `json:"id"`
				} `json:"metadata"`
			}
			if err := json.Unmarshal(item, &identity); err != nil {
				continue
			}
			if _, needed := referenced[strings.ToLower(identity.Metadata.ID)]; !needed {
				continue
			}
		}
		var connectionType models.ConnectionType
		err := json.Unmarshal(item, &connectionType)
		if err == nil {
			err = models.ValidateConnectionType(connectionType)
		}
		if err != nil {
			if referenced != nil {
				return nil, &InvalidUpstreamResponseError{Err: fmt.Errorf("invalid connection type at index %d: %w", i, err)}
			}
			droppedIndices = append(droppedIndices, i)
			r.logger.DebugContext(ctx, "Ignoring invalid upstream connection type", "index", i, "error", err)
			continue
		}
		types = append(types, connectionType)
	}
	if len(droppedIndices) > 0 && r.warnings.shouldLog(r.warningScope, droppedIndices) {
		r.logger.WarnContext(ctx, "Ignoring invalid upstream connection types", "dropped_count", len(droppedIndices))
	}
	return types, nil
}

func (r *DataConnectHubRepository) GetConnectionType(ctx context.Context, id string) (models.ConnectionType, error) {
	var connectionType models.ConnectionType
	parsedID, err := uuid.Parse(id)
	if err != nil || !strings.EqualFold(parsedID.String(), id) {
		return connectionType, fmt.Errorf("connection type ID must be a valid UUID")
	}
	if err := r.get(ctx, dataConnectionTypesPath+"/"+url.PathEscape(id), &connectionType); err != nil {
		return connectionType, fmt.Errorf("failed to get connection type: %w", err)
	}
	if err := models.ValidateConnectionType(connectionType); err != nil {
		return connectionType, &InvalidUpstreamResponseError{Err: err}
	}
	if !strings.EqualFold(connectionType.Metadata.ID, id) {
		return connectionType, &InvalidUpstreamResponseError{Err: fmt.Errorf("connection type response ID does not match the requested ID")}
	}
	return connectionType, nil
}

func (r *DataConnectHubRepository) get(ctx context.Context, path string, result any) error {
	body, err := r.client.GETWithContext(ctx, path)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(body, result); err != nil {
		return &InvalidUpstreamResponseError{Err: fmt.Errorf("failed to decode DCH response: %w", err)}
	}
	return nil
}
