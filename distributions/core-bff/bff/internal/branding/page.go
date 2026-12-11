package branding

// URLPathSegment names the route piece used to serve a brand file: <publicPath>branding/<file>.
const URLPathSegment = "branding"

// PageBranding captures how the page exposes brand settings inside its branding-json block. File
// fields resolve to URLs rooted at the UI public path.
type PageBranding struct {
	AppName string `json:"appName"`
	// AboutText stays plain text; no UI treats it as HTML.
	AboutText string `json:"aboutText,omitempty"`
	LogoLight string `json:"logoLight,omitempty"`
	LogoDark  string `json:"logoDark,omitempty"`
	Favicon   string `json:"favicon,omitempty"`
}

// PageData yields the payload embedded in the page of the UI this brand targets.
func (b *Brand) PageData() PageBranding {
	publicPath := publicPathFor(b.ui)
	return PageBranding{
		AppName:   b.Name,
		AboutText: b.AboutText,
		LogoLight: assetURL(publicPath, b.LogoLight),
		LogoDark:  assetURL(publicPath, b.LogoDark),
		Favicon:   assetURL(publicPath, b.Favicon),
	}
}

// publicPathFor yields the prefix where that UI's users hit core-bff: "/" for the dashboard,
// "/maas-portal/" for the portal. The choice follows the UI, not whichever page is branded.
func publicPathFor(ui UI) string {
	if ui == UIPortal {
		return "/maas-portal/"
	}
	return "/"
}

// assetURL builds a brand-file URL. It omits the brand label and appends a content hash so each
// distinct byte stream gets a stable cache key in the browser.
func assetURL(publicPath string, a *Asset) string {
	if a == nil {
		return ""
	}
	return publicPath + URLPathSegment + "/" + a.Name + "?v=" + a.Hash
}
