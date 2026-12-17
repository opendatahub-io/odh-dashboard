package models

type ModelCatalogModel struct {
	Name          string `json:"name"`
	DisplayName   string `json:"displayName"`
	Description   string `json:"description"`
	ServerAddress string `json:"serverAddress"`
	// ExternalServerAddress is the route address for an off-cluster BFF.
	// In-cluster callers use ServerAddress. Not serialized.
	ExternalServerAddress string `json:"-"`
	IsHTTPS               bool   `json:"isHttps"`
}
