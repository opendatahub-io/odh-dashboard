package api

import (
	"net/http"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/config"
)

// BrandConfigPath is the read API of the brand this core-bff serves. No path names a brand:
// --branding-ui picks it.
const BrandConfigPath = APIPathPrefix + APIVersion + "/branding/config"

// Paths of the admin settings API: what the brand ConfigMap stores, and one stored file.
const (
	BrandSettingsPath     = APIPathPrefix + APIVersion + "/branding/settings"
	BrandSettingsFilePath = BrandSettingsPath + "/files/:slot"
)

// registerBrandRoutes registers the read API when --branding-ui names a UI; otherwise the path is 404.
func (app *App) registerBrandRoutes(r *httprouter.Router) {
	if app.brand == nil {
		return
	}
	r.GET(BrandConfigPath, app.secureRoute(app.GetBrandConfigHandler))
}

// registerBrandSettingsRoutes registers the admin settings API on the core-bff that serves the
// dashboard's brand (--branding-ui=dashboard), and only on OpenShift. Elsewhere the paths are 404:
// the Branding page is part of the dashboard, not the portal, and branding is not part of xKS
// (RHAII) in 3.7, whose build has no Settings area (docs/branding.md, "Out of Scope").
func (app *App) registerBrandSettingsRoutes(r *httprouter.Router) {
	if app.brand == nil || app.brand.ui != branding.UIDashboard {
		return
	}
	admin := func(h httprouter.Handle) httprouter.Handle {
		return app.requirePlatform(config.PlatformOpenShift, app.secureAdminRoute(h))
	}
	r.GET(BrandSettingsPath, admin(app.GetBrandSettingsHandler))
	r.PUT(BrandSettingsPath, admin(app.PutBrandSettingsHandler))
	r.DELETE(BrandSettingsPath, admin(app.DeleteBrandSettingsHandler))
	r.GET(BrandSettingsFilePath, admin(app.GetBrandSettingsFileHandler))
}

// registerPublicBrandRoutes mounts /branding/<file> without a token check, since the browser loads
// these files as images and the favicon. It is mounted even with branding off, so /branding/ paths
// answer 404 there instead of the SPA page.
//
// It also mounts /page-branding, which checks the peer address instead of a token. It is mounted
// even with branding off, so Node gets 204 there instead of the SPA page.
func (app *App) registerPublicBrandRoutes(mux *http.ServeMux) {
	mux.Handle("/"+branding.URLPathSegment+"/", app.publicRouteFunc(app.BrandFileHandler))
	mux.Handle(PageBrandingPath, app.publicRouteFunc(app.PageBrandingHandler))
}
