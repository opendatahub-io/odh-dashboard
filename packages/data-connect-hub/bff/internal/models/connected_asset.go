package models

import (
	"fmt"
	"strings"
)

// ConnectedAsset is the compact Data Registry summary returned for an asset
// linked to a Data Connect Hub connection.
type ConnectedAsset struct {
	UUID        string `json:"uuid"`
	Name        string `json:"name"`
	DisplayName string `json:"display_name"`
	Description string `json:"description,omitempty"`
	Owner       string `json:"owner,omitempty"`
	AssetType   string `json:"asset_type"`
	Format      string `json:"format"`
	Collection  string `json:"collection"`
}

// ValidateConnectedAsset checks the fields the UI depends on and fills the
// display-name fallback the Data Registry contract promises for legacy assets.
func ValidateConnectedAsset(asset *ConnectedAsset) error {
	if asset == nil {
		return fmt.Errorf("connected asset must not be null")
	}
	if !connectionUUIDPattern.MatchString(asset.UUID) {
		return fmt.Errorf("connected asset uuid must be a valid UUID")
	}
	if strings.TrimSpace(asset.Name) == "" {
		return fmt.Errorf("connected asset name must not be empty")
	}
	switch asset.AssetType {
	case "table", "volume":
	default:
		return fmt.Errorf("connected asset has unsupported asset_type %q", asset.AssetType)
	}
	if strings.TrimSpace(asset.Format) == "" {
		return fmt.Errorf("connected asset format must not be empty")
	}
	if strings.TrimSpace(asset.Collection) == "" {
		return fmt.Errorf("connected asset collection must not be empty")
	}
	if strings.TrimSpace(asset.DisplayName) == "" {
		asset.DisplayName = asset.Name
	}
	return nil
}
