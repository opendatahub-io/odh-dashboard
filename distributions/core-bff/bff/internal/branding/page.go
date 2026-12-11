package branding

// URLPathSegment is the path segment core-bff uses when exposing a brand asset at <publicPath>branding/<file>.
const URLPathSegment = "branding"

// PageBranding describes brand fields surfaced in the page's branding-json section. Asset-related
// members become absolute URLs built from that UI's public path prefix.
type PageBranding struct {
	AppName string `json:"appName"`
	// AboutText is literal copy only—no surface renders it as markup.
	AboutText string `json:"aboutText,omitempty"`
	LogoLight string `json:"logoLight,omitempty"`
	LogoDark  string `json:"logoDark,omitempty"`
	Favicon   string `json:"favicon,omitempty"`
}

// PageData returns what gets inlined on the target UI page. A nil Brand yields the zero struct;
// callers in that case should leave existing page branding as-is.
func (b *Brand) PageData() PageBranding {
	if b == nil {
		return PageBranding{}
	}
	publicPath := publicPathFor(b.ui)
	return PageBranding{
		AppName:   b.Name,
		AboutText: b.AboutText,
		LogoLight: assetURL(publicPath, b.LogoLight),
		LogoDark:  assetURL(publicPath, b.LogoDark),
		Favicon:   assetURL(publicPath, b.Favicon),
	}
}

// publicPathFor returns the base path end users use to reach core-bff for a given UI: "/" on the
// dashboard, "/maas-portal/" on the portal—driven by UI kind, not by which branded page is rendered.
func publicPathFor(ui UI) string {
	if ui == UIPortal {
		return "/maas-portal/"
	}
	return "/"
}

// assetURL composes the fetch URL for a stored brand file. Brand name is not part of the path; a
// version query from the file hash gives browsers a repeatable cache key per unique payload.
func assetURL(publicPath string, a *Asset) string {
	if a == nil {
		return ""
	}
	return publicPath + URLPathSegment + "/" + a.Name + "?v=" + a.Hash
}
