package models

import "github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"

// Per core-bff branding phase, as inferred from that instance's brand ConfigMap lookups.
const (
	// BrandingStateNone: no brand is stored; the UI shows its default look.
	BrandingStateNone = "None"
	// BrandingStateLive — the instance applies the persisted branding configuration.
	BrandingStateLive = "Live"
	// BrandingStateLoading — ConfigMap data is not yet available here, or the most recent fetch errored.
	BrandingStateLoading = "Loading"
	// BrandingStateInvalid — persisted branding was rejected; see Message for the reason.
	BrandingStateInvalid = "Invalid"
)

// BrandingStatus reports how this core-bff is applying (or not applying) stored branding.
type BrandingStatus struct {
	State   string `json:"state"`
	Message string `json:"message"`
}

// BrandConfig is the body of GET /api/v1/branding/config: the brand this core-bff serves now.
type BrandConfig struct {
	// Version is the resourceVersion of the ConfigMap the served brand came from; "" when none.
	Version string         `json:"version"`
	Status  BrandingStatus `json:"status"`
	// Page holds the values for this UI's page; nil when this core-bff serves the default look.
	Page *branding.PageBranding `json:"page,omitempty"`
}

// BrandSettingsFile describes one stored brand file, without its bytes.
type BrandSettingsFile struct {
	// Key is the ConfigMap key the file is stored under, such as logo-light.png.
	Key         string `json:"key"`
	ContentType string `json:"contentType"`
	Size        int    `json:"size"`
	// SHA256 is the hex SHA-256 of the stored bytes.
	SHA256 string `json:"sha256"`
}

// BrandSettings is the body of GET /api/v1/branding/settings: what is stored in the brand
// ConfigMap, valid or not, and whether this core-bff serves it.
type BrandSettings struct {
	ProductName string `json:"productName"`
	PortalName  string `json:"portalName"`
	AboutText   string `json:"aboutText"`
	// Files holds the stored file of each slot that has one, by the slot's API name.
	Files map[string]BrandSettingsFile `json:"files"`
	// ResourceVersion is the ConfigMap's resourceVersion; "" when the ConfigMap is missing.
	ResourceVersion string `json:"resourceVersion"`
	// ChangedAt is the time of the last save or reset from the settings API; "" when none.
	ChangedAt string         `json:"changedAt"`
	Status    BrandingStatus `json:"status"`
}
