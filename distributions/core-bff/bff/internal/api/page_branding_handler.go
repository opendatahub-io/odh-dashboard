package api

import (
	"errors"
	"io"
	"net"
	"net/http"
	"strconv"

	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/constants"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/httpcontract"
)

// PageBrandingPath is where the Node backend in the same pod sends the dashboard page it rendered,
// to get it back with the brand written in.
const PageBrandingPath = "/page-branding"

// maxPageBrandingBytes bounds the page a caller may send.
const maxPageBrandingBytes = 4 << 20

// pageBrandingCSP keeps the branded page, sent as text, from running anything if it is opened directly.
const pageBrandingCSP = "default-src 'none'; sandbox"

// pageBrand is the brand written into pages: nil when branding is off or no brand is set.
func (app *App) pageBrand() *branding.Brand {
	if app.brand == nil {
		return nil
	}
	return app.brand.current().brand
}

// isLoopbackPeer reports whether the request came over a loopback connection. It reads only
// RemoteAddr, which net/http sets from the TCP connection; X-Forwarded-For and Forwarded are text
// the client writes, so they are never read here.
func isLoopbackPeer(remoteAddr string) bool {
	host, _, err := net.SplitHostPort(remoteAddr)
	if err != nil {
		return false
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// PageBrandingHandler serves POST /page-branding: it writes the served brand into the page in the
// body and answers it as text. Only a loopback peer gets an answer; any other peer gets 404 for any
// method, so the route is not visible from outside the pod. With branding off or no brand it answers
// 204 without reading the body, and the caller serves its own page.
func (app *App) PageBrandingHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set(constants.HeaderCacheControl, constants.CacheControlNoStore)
	if !isLoopbackPeer(r.RemoteAddr) {
		app.notFoundResponse(w, r)
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set(constants.HeaderAllow, http.MethodPost)
		app.methodNotAllowedResponse(w, r)
		return
	}
	b := app.pageBrand()
	if b == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxPageBrandingBytes)
	page, err := io.ReadAll(r.Body)
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			app.logRejection(r, err, http.StatusRequestEntityTooLarge)
			httpcontract.WriteLocal(w, r, http.StatusRequestEntityTooLarge)
			return
		}
		app.badRequestResponse(w, r, err)
		return
	}
	out, err := branding.RenderPage(page, b)
	if err != nil {
		app.serverErrorResponse(w, r, err)
		return
	}
	h := w.Header()
	h.Set(constants.HeaderContentType, "text/plain; charset=utf-8")
	h.Set(constants.HeaderXContentTypeOptions, constants.XContentTypeOptionsNoSniff)
	h.Set(constants.HeaderContentSecurityPolicy, pageBrandingCSP)
	h.Set(constants.HeaderContentLength, strconv.Itoa(len(out)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(out) // #nosec G705 -- sent as text/plain with nosniff and a sandbox CSP, to a loopback peer only
}
