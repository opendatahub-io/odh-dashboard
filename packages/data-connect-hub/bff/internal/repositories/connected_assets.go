package repositories

import (
	"context"
	"fmt"
	"net/http"
	"net/url"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/bffclient"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/models"
)

// ConnectionAssetsRepository reads Data Registry assets that reference a DCH
// connection. Data Registry is called through its BFF so the registry service
// URL and authorization boundary stay owned by that module.
type ConnectionAssetsRepository struct{}

func NewConnectionAssetsRepository() *ConnectionAssetsRepository {
	return &ConnectionAssetsRepository{}
}

type connectedAssetsResponse struct {
	Assets []models.ConnectedAsset `json:"assets"`
}

func (r *ConnectionAssetsRepository) List(
	ctx context.Context,
	client bffclient.BFFClientInterface,
	namespace string,
	connectionID string,
) ([]models.ConnectedAsset, error) {
	path := "/" + url.PathEscape(namespace) + "/connections/dch/" + url.PathEscape(connectionID) + "/assets"

	var response connectedAssetsResponse
	if err := client.Call(ctx, http.MethodGet, path, nil, &response); err != nil {
		return nil, fmt.Errorf("failed to list connected assets: %w", err)
	}
	if response.Assets == nil {
		return nil, &InvalidUpstreamResponseError{Err: fmt.Errorf("connected assets response is missing an assets array")}
	}
	for i := range response.Assets {
		if err := models.ValidateConnectedAsset(&response.Assets[i]); err != nil {
			return nil, &InvalidUpstreamResponseError{Err: fmt.Errorf("invalid connected asset at index %d: %w", i, err)}
		}
	}
	return response.Assets, nil
}
