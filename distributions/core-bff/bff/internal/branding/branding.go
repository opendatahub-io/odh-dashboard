// Package branding defines validity rules for brands and how each UI surfaces them.
//
// Brand material is kept in one ConfigMap, dashboard-brand-default. ParseStored either maps
// data and binaryData into a Stored value or fails the whole brand with one error. Stored.For
// returns the portion for a given UI, and Brand.PageData holds fields wired into that UI's page.
// Checks at read time mirror save-time validation, so brands set via oc obey the same limits as
// those changed through the Branding UI.
//
// This package does not call the Kubernetes API, serve HTTP, or write logs.
package branding

// ConfigMapName is the name of the ConfigMap that stores brand configuration.
const ConfigMapName = "dashboard-brand-default"

// UI names which user-facing surface receives brand data from core-bff.
type UI string

const (
	// UINone turns branding off.
	UINone UI = ""
	// UIDashboard is the RHOAI dashboard surface.
	UIDashboard UI = "dashboard"
	// UIPortal is the MaaS portal surface.
	UIPortal UI = "portal"
)
