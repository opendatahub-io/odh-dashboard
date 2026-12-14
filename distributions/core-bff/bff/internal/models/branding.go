package models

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
