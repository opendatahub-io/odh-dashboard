package models

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/google/uuid"
)

// ConnectionAssetSummary is the consumed projection of the Data Registry contract.
// Keep it aligned with ConnectionAssetSummary in the vendored DR OpenAPI contract.
type ConnectionAssetSummary struct {
	UUID        string  `json:"uuid"`
	Name        string  `json:"name"`
	DisplayName string  `json:"display_name"`
	Description *string `json:"description,omitempty"`
	Owner       string  `json:"owner"`
	AssetType   string  `json:"asset_type"`
	Format      string  `json:"format"`
	Collection  string  `json:"collection"`
}

type ConnectionAssets struct {
	Assets []ConnectionAssetSummary `json:"assets"`
}

// UnmarshalJSON rejects incomplete upstream responses rather than treating them as
// successful empty lookups. Unknown fields are discarded by the typed projection.
func (a *ConnectionAssets) UnmarshalJSON(data []byte) error {
	var envelope struct {
		Assets *[]json.RawMessage `json:"assets"`
	}
	if err := json.Unmarshal(data, &envelope); err != nil {
		return err
	}
	if envelope.Assets == nil {
		return errors.New("data registry response must contain a non-null assets array")
	}
	assets := make([]ConnectionAssetSummary, 0, len(*envelope.Assets))
	for _, item := range *envelope.Assets {
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(item, &fields); err != nil {
			return err
		}
		for _, field := range []string{"uuid", "name", "display_name", "owner", "asset_type", "format", "collection"} {
			value, exists := fields[field]
			if !exists || bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
				return fmt.Errorf("data registry asset is missing required field %s", field)
			}
		}
		var asset ConnectionAssetSummary
		if err := json.Unmarshal(item, &asset); err != nil {
			return err
		}
		if len(asset.UUID) != 36 || uuid.Validate(asset.UUID) != nil || (asset.AssetType != "table" && asset.AssetType != "volume") {
			return errors.New("data registry asset has an invalid UUID or asset type")
		}
		assets = append(assets, asset)
	}
	a.Assets = assets
	return nil
}
