package api

import "github.com/opendatahub-io/data-connect-hub/bff/internal/models"

func mockConnectionAssets(connectionID string) models.ConnectionAssets {
	assets := models.ConnectionAssets{Assets: []models.ConnectionAssetSummary{}}
	if connectionID != "550e8400-e29b-41d4-a716-446655440001" {
		return assets
	}
	description := "Claims data"
	assets.Assets = []models.ConnectionAssetSummary{
		{
			UUID:        "3fa85f64-5717-4562-b3fc-2c963f66afa7",
			Name:        "source-documents",
			DisplayName: "Source Documents",
			Owner:       "data-team",
			AssetType:   "volume",
			Format:      "documents",
			Collection:  "archive",
		},
		{
			UUID:        "3fa85f64-5717-4562-b3fc-2c963f66afa6",
			Name:        "claims",
			DisplayName: "Claims",
			Description: &description,
			Owner:       "data-team",
			AssetType:   "table",
			Format:      "parquet",
			Collection:  "underwriting",
		},
	}
	return assets
}
