package models

import kubernetes "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"

// User and NamespaceModel remain aliases for canonical autox-core types.
type User = kubernetes.UserInfo
type NamespaceModel = kubernetes.NamespaceInfo

// SecretListItem is the AutoRAG response shape. Ownership metadata is derived
// from internal Kubernetes annotations and is intentionally separate from the
// product-agnostic autox-core SecretInfo model.
type SecretListItem struct {
	UUID              string            `json:"uuid"`
	Name              string            `json:"name"`
	Type              string            `json:"type,omitempty"`
	Data              map[string]string `json:"data"`
	DatabaseProviders []string          `json:"databaseProviders,omitempty"`
	DisplayName       string            `json:"displayName,omitempty"`
	Description       string            `json:"description,omitempty"`
	GeneratedBy       string            `json:"generatedBy,omitempty"`
	MaaSSubscription  string            `json:"maasSubscription,omitempty"`
}
