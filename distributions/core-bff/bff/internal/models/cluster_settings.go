package models

import "github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/ptr"

// ModelServingPlatformEnabled indicates which model serving platforms are enabled.
type ModelServingPlatformEnabled struct {
	KServe bool `json:"kServe"`
	LLMd   bool `json:"LLMd"`
}

// ClusterSettings holds admin-configurable cluster settings derived from DashboardConfig and ConfigMaps.
type ClusterSettings struct {
	PVCSize                         int                         `json:"pvcSize"`
	CullerTimeout                   int                         `json:"cullerTimeout"`
	UserTrackingEnabled             bool                        `json:"userTrackingEnabled"`
	ModelServingPlatformEnabled     ModelServingPlatformEnabled `json:"modelServingPlatformEnabled"`
	IsDistributedInferencingDefault *bool                       `json:"isDistributedInferencingDefault,omitempty"`
	DefaultDeploymentStrategy       string                      `json:"defaultDeploymentStrategy,omitempty"`

	// UserTrackingOmitted indicates that a PUT body did not supply a tracking value.
	UserTrackingOmitted bool `json:"-"`
}

// DefaultClusterSettings provides sensible defaults when no CRD or ConfigMap values are available.
var DefaultClusterSettings = ClusterSettings{
	PVCSize:                         20,
	CullerTimeout:                   31536000,
	UserTrackingEnabled:             false,
	IsDistributedInferencingDefault: ptr.To(true),
	ModelServingPlatformEnabled: ModelServingPlatformEnabled{
		KServe: true,
		LLMd:   true,
	},
}
