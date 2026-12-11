// Package branding documents brand validity and how individual UIs surface brand-derived fields.
//
// A single ConfigMap, dashboard-brand-default, holds the brand. ParseStored maps data and
// binaryData into a Stored value or rejects the entire brand with a single error. Stored.For
// yields one UI's slice, and Brand.PageData carries the fields injected into that UI's page.
// Validation on read matches validation on save, so brands applied with oc face identical
// constraints to brands edited in the Branding UI.
//
// Nothing here talks to the Kubernetes API, exposes HTTP, or emits logs.
package branding

// ConfigMapName identifies the ConfigMap where brand configuration lives.
const ConfigMapName = "dashboard-brand-default"

// UI identifies which user-facing surface core-bff supplies brand data for.
type UI string

const (
	// UINone disables branding.
	UINone UI = ""
	// UIDashboard targets the RHOAI dashboard.
	UIDashboard UI = "dashboard"
	// UIPortal targets the MaaS portal.
	UIPortal UI = "portal"
)
