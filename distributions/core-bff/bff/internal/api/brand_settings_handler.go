package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"log/slog"
	"net/http"
	"strconv"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/constants"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/httpcontract"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/models"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/repositories"
	corev1 "k8s.io/api/core/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
)

// GetBrandSettingsHandler serves GET /api/v1/branding/settings: what the brand ConfigMap stores,
// read with core-bff's service account, and whether this core-bff serves it. The stored values are
// returned as stored, also when the brand is refused, so an admin can see and fix them. When this
// core-bff has not read the stored version yet, it reads it first, so the state is current. Both
// reads share one deadline, the loader's read timeout, so the request waits at most that long for
// the API server.
func (app *App) GetBrandSettingsHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx, cancel := app.brandReadContext(r)
	defer cancel()
	cm, err := app.brand.source.Get(ctx)
	if err != nil {
		app.brandStoreErrorResponse(w, r, err, "read")
		return
	}
	out := brandSettingsFrom(cm)
	app.brand.readUnlessCurrent(ctx, out.ResourceVersion)
	out.Status = app.brand.current().statusFor(out.ResourceVersion)
	if err := app.WriteJSON(w, http.StatusOK, out, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// GetBrandSettingsFileHandler serves GET /api/v1/branding/settings/files/<slot>: the stored file of
// one slot, for the Branding page's previews. It has the safety headers of the public brand files
// and is never cached. An unknown or empty slot, or a missing ConfigMap, is 404, logged at debug
// level with the reason.
func (app *App) GetBrandSettingsFileHandler(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
	log := httpcontract.Log(app.logger, r)
	slot, ok := branding.SlotByFormName(ps.ByName("slot"))
	if !ok {
		log.Debug("brand settings file not found", slog.String("reason", "not a slot"))
		app.notFoundResponse(w, r)
		return
	}
	ctx, cancel := app.brandReadContext(r)
	defer cancel()
	cm, err := app.brand.source.Get(ctx)
	if err != nil {
		app.brandStoreErrorResponse(w, r, err, "read")
		return
	}
	if cm == nil {
		log.Debug("brand settings file not found", slog.String("reason", "the brand ConfigMap is missing"),
			slog.String("slot", slot.FormName))
		app.notFoundResponse(w, r)
		return
	}
	key, data, ok := storedSlotFile(cm, slot)
	if !ok {
		log.Debug("brand settings file not found", slog.String("reason", "the slot is empty"),
			slog.String("slot", slot.FormName), slog.String("version", cm.ResourceVersion))
		app.notFoundResponse(w, r)
		return
	}
	contentType, _ := branding.ContentTypeFor(key)
	h := w.Header()
	h.Set(constants.HeaderContentType, contentType)
	h.Set(constants.HeaderXContentTypeOptions, constants.XContentTypeOptionsNoSniff)
	h.Set(constants.HeaderContentSecurityPolicy, brandFileCSP)
	h.Set(constants.HeaderCrossOriginResourcePolicy, constants.CrossOriginResourcePolicySameOrigin)
	h.Set(constants.HeaderCacheControl, constants.CacheControlNoStore)
	h.Set(constants.HeaderContentLength, strconv.Itoa(len(data)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data) // #nosec G705 -- a stored slot file sent with its slot's fixed image type, nosniff and a sandbox CSP
}

// brandReadContext gives a settings read request one deadline for all its calls to the API server,
// the loader's read timeout, like the loader's own reads (brand_loader.go read) and the token
// client's calls. It ends sooner when the request does.
func (app *App) brandReadContext(r *http.Request) (context.Context, context.CancelFunc) {
	return context.WithTimeout(r.Context(), app.brand.readTimeout)
}

// brandStoreErrorResponse answers a failed call on the brand ConfigMap with core-bff's service
// account; verb names the call in the log ("read", or "create" for a save to a missing ConfigMap).
// Forbidden or Unauthorized there is about core-bff's own access, an install problem, not about the
// caller, whose admin check has already passed with their own token: it answers 500 with the cause in
// the log, so it reads neither as "you are not an admin" nor as an expired session. Any other failure
// answers as on every other route (serverErrorResponse).
func (app *App) brandStoreErrorResponse(w http.ResponseWriter, r *http.Request, err error, verb string) {
	if !k8serrors.IsForbidden(err) && !k8serrors.IsUnauthorized(err) {
		app.serverErrorResponse(w, r, err)
		return
	}
	httpcontract.Log(app.logger, r).Error("service account may not "+verb+" the brand ConfigMap",
		"code", httpcontract.Local(http.StatusInternalServerError).Error.Code,
		"cause", httpcontract.SafeErrorCode(err), "method", r.Method)
	httpcontract.WriteLocal(w, r, http.StatusInternalServerError)
}

// brandSettingsFrom is the settings body for the stored ConfigMap cm (nil when missing), without
// the status: the values as stored and each slot's file metadata.
func brandSettingsFrom(cm *corev1.ConfigMap) models.BrandSettings {
	out := models.BrandSettings{Files: map[string]models.BrandSettingsFile{}}
	if cm == nil {
		return out
	}
	out.ProductName = cm.Data[branding.KeyProductName]
	out.PortalName = cm.Data[branding.KeyPortalName]
	out.AboutText = cm.Data[branding.KeyAboutText]
	out.ResourceVersion = cm.ResourceVersion
	out.ChangedAt = cm.Annotations[repositories.BrandChangedAtAnnotation]
	for _, slot := range branding.Slots() {
		key, data, ok := storedSlotFile(cm, slot)
		if !ok {
			continue
		}
		contentType, _ := branding.ContentTypeFor(key)
		sum := sha256.Sum256(data)
		out.Files[slot.FormName] = models.BrandSettingsFile{
			Key: key, ContentType: contentType, Size: len(data), SHA256: hex.EncodeToString(sum[:]),
		}
	}
	return out
}

// storedSlotFile finds the stored file of slot in the order the brand rules look for it: the slot's
// extensions in order, binaryData before data. It reports false when the slot has no file.
func storedSlotFile(cm *corev1.ConfigMap, slot branding.Slot) (string, []byte, bool) {
	for _, ext := range slot.Extensions() {
		key := slot.Key(ext)
		if b, ok := cm.BinaryData[key]; ok {
			return key, b, true
		}
		if d, ok := cm.Data[key]; ok {
			return key, []byte(d), true
		}
	}
	return "", nil, false
}
