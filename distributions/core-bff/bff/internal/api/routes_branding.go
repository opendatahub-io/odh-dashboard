package api

import (
	"net/http"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
)

// BrandConfigPath is the read API of the brand this core-bff serves. No path names a brand:
// --branding-ui picks it.
const BrandConfigPath = APIPathPrefix + APIVersion + "/branding/config"

// registerBrandRoutes registers the read API when --branding-ui names a UI; otherwise the path is 404.
func (app *App) registerBrandRoutes(r *httprouter.Router) {
	if app.brand == nil {
		return
	}
	r.GET(BrandConfigPath, app.secureRoute(app.GetBrandConfigHandler))
}

// registerPublicBrandRoutes mounts /branding/<file> without a token check, since the browser loads
// these files as images and the favicon. It is mounted even with branding off, so /branding/ paths
// answer 404 there instead of the SPA page.
func (app *App) registerPublicBrandRoutes(mux *http.ServeMux) {
	mux.Handle("/"+branding.URLPathSegment+"/", app.publicRouteFunc(app.BrandFileHandler))
}
