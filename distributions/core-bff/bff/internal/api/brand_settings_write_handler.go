package api

import (
	"context"
	"errors"
	"fmt"
	"io"
	"maps"
	"mime"
	"mime/multipart"
	"net/http"
	"strings"
	"time"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/constants"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/httpcontract"
	corev1 "k8s.io/api/core/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
)

const (
	// maxBrandRequestBytes bounds a save request: six 128 KiB files and the text fit in it.
	maxBrandRequestBytes = 1 << 20
	// maxBrandTextPartBytes bounds each text part of a save; 1,000 characters of About text fit.
	maxBrandTextPartBytes = 8 << 10
	// brandUserLookupTimeout bounds the user-name lookup for the change log line.
	brandUserLookupTimeout = 2 * time.Second

	brandFormRemove    = "remove"
	brandActionSave    = "branding.save"
	brandActionReset   = "branding.reset"
	brandChangeLogLine = "branding settings changed"
)

// The settings API's refusal texts (docs/branding-settings.md, "Refusals"). They name a field or a
// slot from the fixed lists at most, never a value, a file name or file bytes.
const (
	brandMsgNotMultipart   = "the request is not valid multipart/form-data"
	brandMsgWriteForbidden = "your account is not allowed to change the brand settings"
	brandMsgNoIfMatch      = "send If-Match with the resourceVersion you loaded, or If-None-Match: * when it was empty; reload the branding settings and try again"
	brandMsgChanged        = "the branding settings were changed since they were loaded; reload them and try again"
	brandMsgTooLarge       = "the request is larger than 1 MiB"
	brandMsgUnknownField   = "the form has a field that is not a branding setting"
	brandMsgSentTwice      = "%s: the field is sent more than once; send it once"
	brandMsgFileAndRemove  = "%s: the request uploads a file and removes it; send one or the other"
	brandMsgTextTooLarge   = "%s: the value is larger than 8 KiB"
	brandMsgRemoveNotSlot  = "remove: the value is not a file slot"
)

// brandWriter writes the brand ConfigMap (repositories.BrandRepository): CallerMayUpdate is the
// caller's access review, CreateEmpty creates with the service account and no content, Update
// writes with the caller's credentials.
type brandWriter interface {
	CallerMayUpdate(ctx context.Context) (bool, error)
	CreateEmpty(ctx context.Context) (*corev1.ConfigMap, error)
	Update(ctx context.Context, cm *corev1.ConfigMap) (*corev1.ConfigMap, error)
}

// brandRefusal is a refused save or reset: its status, its fixed text and, for a refusal by the API
// server, the error that names the cause in the log.
type brandRefusal struct {
	status  int
	message string
	cause   error
}

func (e *brandRefusal) Error() string { return e.message }

func refuseBrand(status int, message string) *brandRefusal {
	return &brandRefusal{status: status, message: message}
}

// PutBrandSettingsHandler serves PUT /api/v1/branding/settings: it saves the brand from a
// multipart form with one update of the brand ConfigMap, made with the caller's token. The checks
// run in this order: the admin check (the route), the service-account read, the precondition
// (If-Match, or If-None-Match: * for a missing ConfigMap), the body (413 over 1 MiB, 400 for a form
// that is not valid), the merged brand's rules (400), and the write (403, 409). When the ConfigMap
// is missing, the write starts with an access review as the caller for update on it (403 when
// denied, and nothing is created), then the service account creates it empty and the caller's
// token updates it. A refusal writes nothing, except that an update that fails after that create
// leaves the ConfigMap empty (unless another write or a delete came first), which readers treat as
// the default look. This core-bff then reads
// the saved version, so it serves it at once, and the change is logged. A save that leaves no value
// and no file stores an empty brand, as a reset does; when the ConfigMap is missing or already
// empty there is nothing to write, so nothing is reviewed, created, written or logged; the
// precondition is checked again after the form instead (409 when the stored brand changed while the
// body was read).
func (app *App) PutBrandSettingsHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	r.Body = http.MaxBytesReader(w, r.Body, maxBrandRequestBytes)
	cm, ok := app.brandForWrite(w, r)
	if !ok {
		return
	}
	if r.ContentLength > maxBrandRequestBytes {
		app.brandRefused(w, r, refuseBrand(http.StatusRequestEntityTooLarge, brandMsgTooLarge))
		return
	}
	form, err := readBrandForm(r)
	if err != nil {
		app.brandRefused(w, r, err)
		return
	}
	merged := cm
	if merged == nil {
		merged = &corev1.ConfigMap{}
	}
	data, binaryData, err := form.merge(merged)
	if err != nil {
		app.brandRefused(w, r, err)
		return
	}
	var saved *corev1.ConfigMap
	if len(data) == 0 && len(binaryData) == 0 && storesNoBrand(cm) {
		// No create or update follows that would refuse a change made while the body was read, so the
		// precondition is checked again.
		if saved, ok = app.brandForWrite(w, r); !ok {
			return
		}
		app.readBrandVersion(r, saved)
	} else if saved, ok = app.writeBrand(w, r, cm, data, binaryData, brandActionSave); !ok {
		return
	}
	out := brandSettingsFrom(saved)
	out.Status = app.brand.current().statusFor(out.ResourceVersion)
	if err := app.WriteJSON(w, http.StatusOK, out, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

// DeleteBrandSettingsHandler serves DELETE /api/v1/branding/settings: it empties data and
// binaryData of the brand ConfigMap with the caller's token and keeps the object. The checks run
// as for a save; the precondition is checked before the "already empty" case, which writes and
// logs nothing. A missing ConfigMap with If-None-Match: * is the default brand already: 204, and
// nothing is created. In every case this core-bff then reads the stored version, so it serves the
// default look at once.
func (app *App) DeleteBrandSettingsHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	cm, ok := app.brandForWrite(w, r)
	if !ok {
		return
	}
	if storesNoBrand(cm) {
		app.readBrandVersion(r, cm)
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if _, ok := app.writeBrand(w, r, cm, nil, nil, brandActionReset); !ok {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// storesNoBrand reports whether the brand ConfigMap cm is missing (nil) or has no data, so clearing
// the brand has nothing to write.
func storesNoBrand(cm *corev1.ConfigMap) bool {
	return cm == nil || (len(cm.Data) == 0 && len(cm.BinaryData) == 0)
}

// readBrandVersion makes this core-bff read the version of cm (nil when missing) unless it already
// has, for a save or reset with nothing to write: it then serves the state it answers for.
func (app *App) readBrandVersion(r *http.Request, cm *corev1.ConfigMap) {
	ctx, cancel := app.brandReadContext(r)
	defer cancel()
	app.brand.readUnlessCurrent(ctx, brandSettingsFrom(cm).ResourceVersion)
}

// brandForWrite reads the brand ConfigMap with the service account and checks the request's one
// precondition against it: If-Match with the stored resourceVersion (a quoted or weak value never
// is), or If-None-Match: * when the ConfigMap is missing (the empty version a read gives). It
// answers the request and reports false when the read fails, when neither or both headers are
// sent or If-None-Match is not *, and when the precondition does not hold (409 "changed"). It
// yields nil for a missing ConfigMap with If-None-Match: *.
func (app *App) brandForWrite(w http.ResponseWriter, r *http.Request) (*corev1.ConfigMap, bool) {
	ctx, cancel := app.brandReadContext(r)
	defer cancel()
	cm, err := app.brand.source.Get(ctx)
	if err != nil {
		app.brandStoreErrorResponse(w, r, err, "read")
		return nil, false
	}
	ifMatch, ifNoneMatch := r.Header.Get(constants.HeaderIfMatch), r.Header.Get(constants.HeaderIfNoneMatch)
	switch {
	case (ifMatch == "") == (ifNoneMatch == ""), ifNoneMatch != "" && ifNoneMatch != "*":
		app.brandRefused(w, r, refuseBrand(http.StatusConflict, brandMsgNoIfMatch))
		return nil, false
	case ifNoneMatch != "" && cm != nil, ifMatch != "" && (cm == nil || ifMatch != cm.ResourceVersion):
		app.brandRefused(w, r, refuseBrand(http.StatusConflict, brandMsgChanged))
		return nil, false
	}
	return cm, true
}

// writeBrand writes data and binaryData to the brand ConfigMap stored as read, with the caller's
// token, then reads the saved version into this core-bff's loader and logs the change. When stored
// is nil (the read found no ConfigMap), it first asks, with an access review as the caller,
// whether the caller may update the brand ConfigMap: a denial is 403, a review without an answer
// is an error, and neither creates anything. Only then does the service account create the
// ConfigMap empty, and the update writes to the created object; AlreadyExists means another writer
// got there first and is a conflict. The caller's access can change between the review and the
// update; the update is still the caller's own write, so when it is refused or fails otherwise, the
// empty ConfigMap is all that is left. It answers the request and reports false when the review or
// the API server refuses. A client that has already gone gets no review and no write. Once they
// start, a client that goes away does not cancel the review, the writes, the loader's read or the
// change log line: they share one deadline of their own, with the request's values (the caller's
// token). The body was read before they start.
func (app *App) writeBrand(w http.ResponseWriter, r *http.Request, stored *corev1.ConfigMap, data map[string]string, binaryData map[string][]byte, action string) (*corev1.ConfigMap, bool) {
	if r.Context().Err() != nil {
		httpcontract.Log(app.logger, r).Debug("branding write skipped: the client went away", "method", r.Method)
		return nil, false
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), app.brand.readTimeout)
	defer cancel()
	if stored == nil {
		allowed, err := app.brandWrites.CallerMayUpdate(ctx)
		switch {
		case err != nil:
			// No answer is not a yes. The status is the local one for the failure (500; 502, 503
			// or 504 when the API server cannot be reached or does not answer in time; 401 when the
			// caller's identity cannot be resolved), never the 403 of a denial.
			app.LogError(r, err)
			httpcontract.WriteLocal(w, r, httpcontract.Classify(err, http.StatusInternalServerError).StatusCode)
			return nil, false
		case !allowed:
			app.brandRefused(w, r, refuseBrand(http.StatusForbidden, brandMsgWriteForbidden))
			return nil, false
		}
		created, err := app.brandWrites.CreateEmpty(ctx)
		switch {
		case k8serrors.IsAlreadyExists(err):
			app.brandRefused(w, r, &brandRefusal{status: http.StatusConflict, message: brandMsgChanged, cause: err})
			return nil, false
		case err != nil:
			app.brandStoreErrorResponse(w, r, err, "create")
			return nil, false
		}
		stored = created
	}
	next := stored.DeepCopy()
	next.Data, next.BinaryData = data, binaryData
	saved, err := app.brandWrites.Update(ctx, next)
	switch {
	case k8serrors.IsForbidden(err):
		app.brandRefused(w, r, &brandRefusal{status: http.StatusForbidden, message: brandMsgWriteForbidden, cause: err})
		return nil, false
	case k8serrors.IsConflict(err), k8serrors.IsNotFound(err):
		app.brandRefused(w, r, &brandRefusal{status: http.StatusConflict, message: brandMsgChanged, cause: err})
		return nil, false
	case err != nil:
		app.serverErrorResponse(w, r, err)
		return nil, false
	}
	app.brand.readUnlessCurrent(ctx, saved.ResourceVersion)
	app.logBrandChange(r, action)
	return saved, true
}

// brandRefused answers a refused save or reset with its status and text and logs it at that
// status. A refusal that is not a brandRefusal is a server error.
func (app *App) brandRefused(w http.ResponseWriter, r *http.Request, err error) {
	var refusal *brandRefusal
	if !errors.As(err, &refusal) {
		app.serverErrorResponse(w, r, err)
		return
	}
	code := httpcontract.Local(refusal.status).Error.Code
	cause := code
	if refusal.cause != nil {
		cause = httpcontract.SafeErrorCode(refusal.cause)
	}
	httpcontract.Log(app.logger, r).Warn("request rejected", "code", code, "cause", cause, "method", r.Method)
	httpcontract.WriteMessage(w, r, refusal.status, refusal.message)
}

// logBrandChange logs one Info line for a save or reset that wrote, with the caller's user name
// and the action; never names, About text or file bytes. The write is done, so the name lookup is
// best effort: it gets brandUserLookupTimeout, also when the client has gone, and on a timeout or
// an error the user is "unknown".
func (app *App) logBrandChange(r *http.Request, action string) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), brandUserLookupTimeout)
	defer cancel()
	found := make(chan string, 1)
	go func() {
		name := ""
		if client, err := app.kubernetesClientFactory.GetClient(ctx); err == nil {
			name, _ = client.GetUser(ctx, nil)
		}
		found <- name
	}()
	user := "unknown"
	select {
	case name := <-found:
		if name != "" {
			user = name
		}
	case <-ctx.Done():
	}
	httpcontract.Log(app.logger, r).Info(brandChangeLogLine, "user", user, "action", action)
}

// brandForm is a parsed save request. The values are checked after the merge with the stored files.
type brandForm struct {
	texts   map[string]string
	files   map[string]brandUpload // by slot API name
	removes map[string]bool        // by slot API name
}

type brandUpload struct {
	key  string
	data []byte
}

// readBrandForm reads the multipart body, up to its end, and refuses a part that does not belong
// in a save: a field that is not a branding setting, a field sent twice, a text part over 8 KiB, a
// file of a type its slot does not take, and a file and a remove for one slot.
func readBrandForm(r *http.Request) (*brandForm, error) {
	mediaType, params, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "multipart/form-data" || params["boundary"] == "" {
		return nil, refuseBrand(http.StatusBadRequest, brandMsgNotMultipart)
	}
	// A field left out is cleared, so a body that breaks off must not pass as a shorter form.
	// NextPart answers io.EOF for the closing boundary and also for a body that ends early;
	// unclosedFormReader keeps the two apart. The added line ends a closing boundary sent without a
	// line break; its space is allowed after a boundary and never completes a part's headers. It is
	// CRLF, as the form's own lines must be: a form with bare LF lines needs a line break at its end.
	mr := multipart.NewReader(unclosedFormReader{io.MultiReader(r.Body, strings.NewReader(" \r\n"))}, params["boundary"])
	form := &brandForm{texts: map[string]string{}, files: map[string]brandUpload{}, removes: map[string]bool{}}
	for {
		part, err := mr.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, bodyReadRefusal(err)
		}
		err = form.add(part)
		_ = part.Close()
		if err != nil {
			return nil, err
		}
	}
	// Bytes after the closing boundary count toward the 1 MiB limit like the rest of the body.
	if _, err := io.Copy(io.Discard, r.Body); err != nil {
		return nil, bodyReadRefusal(err)
	}
	for _, slot := range branding.Slots() {
		if _, upload := form.files[slot.FormName]; upload && form.removes[slot.FormName] {
			return nil, refuseBrand(http.StatusBadRequest, fmt.Sprintf(brandMsgFileAndRemove, slot.FormName))
		}
	}
	return form, nil
}

// unclosedFormReader ends with io.ErrUnexpectedEOF in place of io.EOF: a form reader that gets to the
// end of the body has not seen the closing boundary.
type unclosedFormReader struct{ io.Reader }

func (u unclosedFormReader) Read(p []byte) (int, error) {
	n, err := u.Reader.Read(p)
	if err == io.EOF {
		err = io.ErrUnexpectedEOF
	}
	return n, err
}

// add reads one part. The form name decides what a part is; a file name only gives a file its type.
func (f *brandForm) add(part *multipart.Part) error {
	name := part.FormName()
	switch name {
	case branding.KeyProductName, branding.KeyPortalName, branding.KeyAboutText:
		if _, twice := f.texts[name]; twice {
			return refuseBrand(http.StatusBadRequest, fmt.Sprintf(brandMsgSentTwice, name))
		}
		value, err := readBrandText(part, name)
		if err != nil {
			return err
		}
		f.texts[name] = value
		return nil
	case brandFormRemove:
		value, err := readBrandText(part, name)
		if err != nil {
			return err
		}
		slot, ok := branding.SlotByFormName(value)
		if !ok {
			return refuseBrand(http.StatusBadRequest, brandMsgRemoveNotSlot)
		}
		f.removes[slot.FormName] = true
		return nil
	}
	slot, ok := branding.SlotByFormName(name)
	if !ok {
		return refuseBrand(http.StatusBadRequest, brandMsgUnknownField)
	}
	if _, twice := f.files[slot.FormName]; twice {
		return refuseBrand(http.StatusBadRequest, fmt.Sprintf(brandMsgSentTwice, slot.FormName))
	}
	ext, ok := slot.ExtensionFor(part.FileName())
	if !ok {
		return refuseBrand(http.StatusBadRequest, branding.FileTypeRefusal(slot))
	}
	// One byte over the file limit is enough for the brand rules to refuse the file.
	data, err := io.ReadAll(io.LimitReader(part, branding.MaxFileBytes+1))
	if err != nil {
		return bodyReadRefusal(err)
	}
	f.files[slot.FormName] = brandUpload{key: slot.Key(ext), data: data}
	return nil
}

// readBrandText reads a text part of at most maxBrandTextPartBytes.
func readBrandText(part *multipart.Part, name string) (string, error) {
	data, err := io.ReadAll(io.LimitReader(part, maxBrandTextPartBytes+1))
	if err != nil {
		return "", bodyReadRefusal(err)
	}
	if len(data) > maxBrandTextPartBytes {
		return "", refuseBrand(http.StatusBadRequest, fmt.Sprintf(brandMsgTextTooLarge, name))
	}
	return string(data), nil
}

// bodyReadRefusal answers a failed body read: 413 past the 1 MiB limit, else a form that is not valid.
func bodyReadRefusal(err error) *brandRefusal {
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		return refuseBrand(http.StatusRequestEntityTooLarge, brandMsgTooLarge)
	}
	return refuseBrand(http.StatusBadRequest, brandMsgNotMultipart)
}

// merge builds the brand a save writes: the sent text (one left out or blank is cleared),
// each slot's upload, no file for a removed slot, and the stored files of every other slot. An
// upload or a remove replaces or clears every stored file of its slot. A slot the save does not
// touch keeps every stored file in the map it is stored in, so the rules see the slot as a read
// does: a slot with two files, or one key in both data and binaryData, is refused with the rules'
// "keep one" text. The result goes through the brand rules every read uses
// (branding.ParseStored), so a save is refused with the text a read would give. The text is
// written as the rules normalise it and a blank one is not written, uploads go under binaryData, and
// a kept file stays in the map it is stored in (an SVG file may be under data); keys that are not
// brand settings drop out. With no value and no file left both maps are nil: an empty brand.
func (f *brandForm) merge(cm *corev1.ConfigMap) (map[string]string, map[string][]byte, error) {
	data := maps.Clone(f.texts)
	binaryData := map[string][]byte{}
	keptData := map[string]string{}
	for _, slot := range branding.Slots() {
		if upload, ok := f.files[slot.FormName]; ok {
			binaryData[upload.key] = upload.data
			continue
		}
		if f.removes[slot.FormName] {
			continue
		}
		for _, ext := range slot.Extensions() {
			key := slot.Key(ext)
			if stored, ok := cm.BinaryData[key]; ok {
				binaryData[key] = stored
			}
			if stored, ok := cm.Data[key]; ok {
				data[key] = stored
				keptData[key] = stored
			}
		}
	}
	brand, err := branding.ParseStored(data, binaryData)
	if err != nil {
		return nil, nil, refuseBrand(http.StatusBadRequest, err.Error())
	}
	if brand == nil {
		return nil, nil, nil
	}
	data = keptData
	for key, value := range map[string]string{
		branding.KeyProductName: brand.ProductName,
		branding.KeyPortalName:  brand.PortalName,
		branding.KeyAboutText:   brand.AboutText,
	} {
		if value != "" {
			data[key] = value
		}
	}
	if len(data) == 0 {
		data = nil
	}
	if len(binaryData) == 0 {
		binaryData = nil
	}
	return data, binaryData, nil
}
