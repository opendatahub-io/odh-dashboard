package api

import (
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/constants"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/httpcontract"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/models"
)

// brandFileCSP keeps a brand file opened on its own from running anything.
const brandFileCSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox"

// BrandFileHandler serves GET and HEAD /branding/<file>, a file of the brand this core-bff serves.
// The path names the file, not the brand. With branding off every request is 404, whatever the method.
// Each 404 and each catch-up read is logged at debug level with the reason and the versions; a
// requested name is logged only when it is a served name, and no brand names, About text or bytes.
func (app *App) BrandFileHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set(constants.HeaderCacheControl, constants.CacheControlNoStore)
	log := httpcontract.Log(app.logger, r)
	if app.brand == nil {
		log.Debug("brand file not found", slog.String("reason", "branding is off"))
		app.notFoundResponse(w, r)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set(constants.HeaderAllow, "GET, HEAD")
		app.methodNotAllowedResponse(w, r)
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/"+branding.URLPathSegment+"/")
	want := r.URL.Query().Get("v")
	served := branding.IsServedName(name)
	snap := app.brand.current()
	asset := snap.brand.FindByName(name)
	// A version this core-bff does not serve may be one another replica already serves: catch up
	// (one bounded read at a time) before answering with what is served here. Only a name a brand
	// file is served under does so, so requests for other names, storage keys such as
	// portal-favicon.png included, cost the API server nothing.
	if want != "" && served && (asset == nil || asset.Hash != want) {
		before := snap.version
		app.brand.catchUp(r.Context())
		snap = app.brand.current()
		asset = snap.brand.FindByName(name)
		log.Debug("brand file catch-up", slog.String("file", name),
			slog.String("version_before", before), slog.String("version", snap.version),
			slog.Bool("requested_version_served", asset != nil && asset.Hash == want))
	}
	if asset == nil {
		if served {
			log.Debug("brand file not found", slog.String("reason", "the served brand has no such file"),
				slog.String("file", name), slog.String("version", snap.version))
		} else {
			log.Debug("brand file not found", slog.String("reason", "not a served file name"))
		}
		app.notFoundResponse(w, r)
		return
	}
	h := w.Header()
	h.Set(constants.HeaderContentType, asset.ContentType)
	h.Set(constants.HeaderXContentTypeOptions, constants.XContentTypeOptionsNoSniff)
	h.Set(constants.HeaderContentSecurityPolicy, brandFileCSP)
	h.Set(constants.HeaderCrossOriginResourcePolicy, constants.CrossOriginResourcePolicySameOrigin)
	h.Set(constants.HeaderContentLength, strconv.Itoa(len(asset.Data)))
	// The URL in the page carries the file's hash as ?v=, so that URL may be cached for good. Any
	// other request gets the file served now and must not cache it: a replica that still serves
	// older bytes cannot get them cached under the new URL.
	if want == asset.Hash {
		h.Set(constants.HeaderCacheControl, constants.CacheControlImmutable)
	}
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(asset.Data) // #nosec G705 -- checked PNG, ICO or SVG bytes sent with a fixed image type, nosniff and a sandbox CSP
	}
}

// GetBrandConfigHandler serves GET /api/v1/branding/config: the brand this core-bff serves now and
// the state of its last read, both from one snapshot. Any signed-in user may read it.
func (app *App) GetBrandConfigHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	s := app.brand.current()
	out := models.BrandConfig{Version: s.version, Status: s.status()}
	if s.brand != nil {
		page := s.brand.PageData()
		out.Page = &page
	}
	if err := app.WriteJSON(w, http.StatusOK, out, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}
