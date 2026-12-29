package branding

// URLPathSegment is the URL component core-bff attaches so a brand file is served at <publicPath>branding/<file>.
const URLPathSegment = "branding"

// PageBranding holds brand values that appear in the page's branding-json block. Fields tied to
// assets are emitted as absolute URL paths using that UI's public path prefix.
type PageBranding struct {
	// AppName is left out when the brand sets no name for this UI.
	AppName string `json:"appName,omitempty"`
	// AboutText is plain text; nothing in the UI treats it as HTML or other markup.
	AboutText string `json:"aboutText,omitempty"`
	LogoLight string `json:"logoLight,omitempty"`
	LogoDark  string `json:"logoDark,omitempty"`
	Favicon   string `json:"favicon,omitempty"`
}

// PageData is the payload embedded in the destination UI page. When Brand is nil, the result is an
// empty struct and callers should not overwrite branding already present on the page.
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

// publicPathFor is the path prefix browsers hit to load core-bff for a UI: "/" for the dashboard,
// "/maas-portal/" for the portal—chosen from UI type, not from the specific branded page.
func publicPathFor(ui UI) string {
	if ui == UIPortal {
		return "/maas-portal/"
	}
	return "/"
}

// assetURL builds the client URL for a persisted brand asset. The path omits brand name; the hash
// in the ?v= query lets caches key reliably on each distinct file contents.
func assetURL(publicPath string, a *Asset) string {
	if a == nil {
		return ""
	}
	return publicPath + URLPathSegment + "/" + a.Name + "?v=" + a.Hash
}
