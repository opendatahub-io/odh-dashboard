package api

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/runtime/schema"

	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/httpcontract"
	k8s "github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/models"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/repositories"
)

// formPart is one part of a save request; a file name makes it a file part.
type formPart struct {
	name, fileName string
	data           []byte
}

func text(name, value string) formPart { return formPart{name: name, data: []byte(value)} }
func file(slot, name string, data []byte) formPart {
	return formPart{name: slot, fileName: name, data: data}
}

// saveForm encodes parts as multipart/form-data and returns the body and its Content-Type.
func saveForm(t *testing.T, parts ...formPart) ([]byte, string) {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	for _, p := range parts {
		var w io.Writer
		var err error
		if p.fileName != "" {
			w, err = mw.CreateFormFile(p.name, p.fileName)
		} else {
			w, err = mw.CreateFormField(p.name)
		}
		require.NoError(t, err)
		_, err = w.Write(p.data)
		require.NoError(t, err)
	}
	require.NoError(t, mw.Close())
	return body.Bytes(), mw.FormDataContentType()
}

// brandWrite is a PUT or DELETE to the settings API.
type brandWrite struct {
	method, ifMatch, ifNoneMatch, contentType, token string
	body                                             io.Reader
	// chunked sends the body without a stated length.
	chunked bool
	// ctx is the request's context when set.
	ctx context.Context
}

func serveWrite(app *App, wr brandWrite) *httptest.ResponseRecorder {
	if wr.token == "" {
		wr.token = settingsAdmin.Token
	}
	req := httptest.NewRequest(wr.method, BrandSettingsPath, wr.body)
	req.Header.Set(app.config.AuthTokenHeader, app.config.AuthTokenPrefix+wr.token)
	if wr.ifMatch != "" {
		req.Header.Set("If-Match", wr.ifMatch)
	}
	if wr.ifNoneMatch != "" {
		req.Header.Set("If-None-Match", wr.ifNoneMatch)
	}
	if wr.contentType != "" {
		req.Header.Set("Content-Type", wr.contentType)
	}
	if wr.chunked {
		req.ContentLength = -1
	}
	if wr.ctx != nil {
		req = req.WithContext(wr.ctx)
	}
	rr := httptest.NewRecorder()
	app.Routes().ServeHTTP(rr, req)
	return rr
}

// save sends a PUT of parts with If-Match ifMatch.
func save(t *testing.T, app *App, ifMatch string, parts ...formPart) *httptest.ResponseRecorder {
	t.Helper()
	body, contentType := saveForm(t, parts...)
	return serveWrite(app, brandWrite{method: http.MethodPut, ifMatch: ifMatch, contentType: contentType, body: bytes.NewReader(body)})
}

func reset(app *App, ifMatch string) *httptest.ResponseRecorder {
	return serveWrite(app, brandWrite{method: http.MethodDelete, ifMatch: ifMatch})
}

// saveToMissing sends a PUT of parts with If-None-Match: *, as a client that loaded the empty version.
func saveToMissing(t *testing.T, app *App, parts ...formPart) *httptest.ResponseRecorder {
	t.Helper()
	body, contentType := saveForm(t, parts...)
	return serveWrite(app, brandWrite{method: http.MethodPut, ifNoneMatch: "*", contentType: contentType, body: bytes.NewReader(body)})
}

// writeApp is the dashboard's core-bff on OpenShift serving stored, with debug logs in logs.
func writeApp(t *testing.T, stored *corev1.ConfigMap) (*App, *memoryBrandSource, *bytes.Buffer) {
	t.Helper()
	var logs bytes.Buffer
	src := storedSource(stored)
	app := newBrandApp(t, branding.UIDashboard, src, stored, onOpenShiftWithTokens, debugLogs(&logs))
	return app, src, &logs
}

// errorBody decodes a refusal.
func errorBody(t *testing.T, rr *httptest.ResponseRecorder) (code, message string) {
	t.Helper()
	var body struct {
		Error struct {
			Code, Message, RequestID string
		}
	}
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &body), rr.Body.String())
	assert.NotEmpty(t, body.Error.RequestID)
	return body.Error.Code, body.Error.Message
}

func labelledBrandCM(rv string) *corev1.ConfigMap {
	cm := brandCM(rv)
	cm.Labels = map[string]string{"app.kubernetes.io/part-of": "dashboard"}
	cm.Annotations = map[string]string{"other": "kept"}
	return cm
}

// A valid save: the ConfigMap holds the normalised text and the files, uploads and kept ones
// alike, keeps its labels and other annotations, and drops keys that are not brand settings. The
// answer is the saved settings, which this core-bff already serves, and one line logs the change.
func TestBrandSettingsSave(t *testing.T) {
	stored := labelledBrandCM("7")
	stored.Data["stray"] = "dropped"
	app, src, logs := writeApp(t, stored)

	rr := save(t, app, "7",
		text("productName", "  Other AI  "),
		text("aboutText", "Line one\r\nLine two  \n"),
		file("logoDark", "SECRET-NAME.PNG", testPNG(7)),
		text("remove", "favicon"),
	)
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var out models.BrandSettings
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &out))
	assert.Equal(t, "8", out.ResourceVersion)
	assert.Equal(t, "Other AI", out.ProductName)
	assert.Empty(t, out.PortalName, "a name left out is cleared")
	assert.Equal(t, "Line one\nLine two", out.AboutText)
	assert.Equal(t, "2026-12-16T15:30:00Z", out.ChangedAt)
	assert.Equal(t, map[string]models.BrandSettingsFile{
		"logoLight": settingsFile("logo-light.png", "image/png", testPNG(1)),
		"logoDark":  settingsFile("logo-dark.png", "image/png", testPNG(7)),
	}, out.Files)
	assert.Equal(t, models.BrandingStatus{State: models.BrandingStateLive}, out.Status)

	saved, err := src.Get(context.Background())
	require.NoError(t, err)
	assert.Equal(t, map[string]string{branding.KeyProductName: "Other AI", branding.KeyAboutText: "Line one\nLine two"}, saved.Data)
	assert.Equal(t, map[string][]byte{"logo-light.png": testPNG(1), "logo-dark.png": testPNG(7)}, saved.BinaryData)
	assert.Equal(t, stored.Labels, saved.Labels)
	assert.Equal(t, "kept", saved.Annotations["other"])

	assert.Equal(t, int32(0), src.reviews.Load(), "a stored ConfigMap needs no access review: the caller's update is the check")
	assert.Equal(t, int32(0), src.creates.Load(), "nothing is created")
	assert.Equal(t, "8", app.brand.current().version, "this core-bff serves the saved version at once")
	assert.Equal(t, "Other AI", app.brand.current().brand.Name)
	assertLogged(t, logs.String(), brandChangeLogLine, "user="+settingsAdmin.UserName+" action=branding.save", "save")
	assert.Equal(t, 1, changeLogLines(logs.String()), "one change log line")
	for _, secret := range []string{"Other AI", "Line one", "SECRET-NAME", string(testPNG(7))} {
		assert.NotContains(t, logs.String(), secret)
	}
}

// No value is required: a save stores only the values that are set, and this core-bff serves them at once.
func TestBrandSettingsSaveWithoutAProductName(t *testing.T) {
	removeAll := []formPart{text("remove", "logoLight"), text("remove", "logoDark"), text("remove", "favicon")}
	for _, tc := range []struct {
		name       string
		parts      []formPart
		data       map[string]string
		binaryData map[string][]byte
	}{
		{"only a new logo, the other values left out", append([]formPart{file("logoLight", "new.png", testPNG(9))}, removeAll[1:]...),
			nil, map[string][]byte{"logo-light.png": testPNG(9)}},
		{"only a kept logo, the other values blank", append([]formPart{text("productName", " \t"), text("portalName", ""), text("aboutText", "\r\n ")}, removeAll[1:]...),
			nil, map[string][]byte{"logo-light.png": testPNG(1)}},
		{"only a portal name", append([]formPart{text("productName", ""), text("portalName", " Acme Portal ")}, removeAll...),
			map[string]string{branding.KeyPortalName: "Acme Portal"}, nil},
		{"only an About text", append([]formPart{text("aboutText", "About")}, removeAll...),
			map[string]string{branding.KeyAboutText: "About"}, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app, src, logs := writeApp(t, brandCM("7"))
			rr := save(t, app, "7", tc.parts...)
			require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
			var out models.BrandSettings
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &out))
			assert.Empty(t, out.ProductName)
			assert.Equal(t, models.BrandingStatus{State: models.BrandingStateLive}, out.Status)

			saved, err := src.Get(context.Background())
			require.NoError(t, err)
			assert.Equal(t, tc.data, saved.Data, "a blank value is not written")
			assert.Equal(t, tc.binaryData, saved.BinaryData)
			require.NotNil(t, app.brand.current().brand)
			assert.Empty(t, app.brand.current().brand.Name)
			assert.Equal(t, 1, changeLogLines(logs.String()))
		})
	}
}

// A save that clears the last value has the result of a reset: 200, the same object with no data
// and no files, and this core-bff serves the default look at once.
func TestBrandSettingsSaveThatClearsTheLastValue(t *testing.T) {
	logoOnly := labelledBrandCM("7")
	logoOnly.Data, logoOnly.BinaryData = nil, map[string][]byte{"logo-light.png": testPNG(1)}
	strayOnly := emptyCM("7")
	strayOnly.Data = map[string]string{"stray": "x"}
	for _, tc := range []struct {
		name   string
		stored *corev1.ConfigMap
		parts  []formPart
	}{
		{"the fields sent blank", nameOnlyCM("Acme", "7"), []formPart{text("productName", " "), text("portalName", ""), text("aboutText", " \n")}},
		{"names of only invisible characters", nameOnlyCM("Acme", "7"), []formPart{text("productName", string([]rune{0x200D})), text("portalName", string([]rune{0x200E, 0x200F}))}},
		{"the fields left out", nameOnlyCM("Acme", "7"), nil},
		{"the last file removed", logoOnly, []formPart{text("productName", ""), text("remove", "logoLight")}},
		{"blank values stored with oc", nameOnlyCM("  ", "7"), nil},
		{"a refused brand of only keys that are not settings", strayOnly, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app, src, logs := writeApp(t, tc.stored)
			rr := save(t, app, "7", tc.parts...)
			require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
			var out models.BrandSettings
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &out))
			assert.Equal(t, models.BrandSettings{Files: map[string]models.BrandSettingsFile{}, ResourceVersion: "8",
				ChangedAt: "2026-12-16T15:30:00Z", Status: models.BrandingStatus{State: models.BrandingStateNone}}, out)

			saved, err := src.Get(context.Background())
			require.NoError(t, err)
			assert.Nil(t, saved.Data)
			assert.Nil(t, saved.BinaryData)
			assert.Equal(t, tc.stored.Labels, saved.Labels)
			assert.Nil(t, app.brand.current().brand, "the default look")
			assert.Equal(t, "8", app.brand.current().version)
			assertLogged(t, logs.String(), brandChangeLogLine, "user="+settingsAdmin.UserName+" action=branding.save", "save")
		})
	}
}

// A save with every field empty over a missing or already empty ConfigMap has nothing to write, as a
// reset: 200, no access review, nothing created, written or logged. The answer's state is current
// also when this core-bff still served a brand that was deleted since its last read.
func TestBrandSettingsEmptySaveWithNothingStored(t *testing.T) {
	for _, tc := range []struct {
		name    string
		stored  *corev1.ConfigMap
		version string
		save    func(*testing.T, *App) *httptest.ResponseRecorder
	}{
		{"a missing ConfigMap", nil, "", func(t *testing.T, app *App) *httptest.ResponseRecorder {
			return saveToMissing(t, app, text("productName", ""), text("remove", "logoLight"))
		}},
		{"an empty ConfigMap", emptyCM("8"), "8", func(t *testing.T, app *App) *httptest.ResponseRecorder {
			return save(t, app, "8", text("productName", " "))
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app, src, logs := writeApp(t, brandCM("7"))
			src.set(tc.stored)
			rr := tc.save(t, app)
			require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
			var out models.BrandSettings
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &out))
			assert.Equal(t, models.BrandSettings{Files: map[string]models.BrandSettingsFile{}, ResourceVersion: tc.version,
				Status: models.BrandingStatus{State: models.BrandingStateNone}}, out)
			assert.Nil(t, app.brand.current().brand, "the default look")
			assert.Equal(t, int32(0), src.reviews.Load(), "no access review")
			assert.Equal(t, int32(0), src.creates.Load(), "nothing is created")
			assert.Equal(t, int32(0), src.updates.Load(), "nothing is written")
			assert.Equal(t, 0, changeLogLines(logs.String()))
		})
	}
}

// A save with every field empty over a missing or already empty ConfigMap writes nothing, so no
// create or update refuses it when the stored brand changes while its body is read: the precondition
// is checked again after the form. It answers 409, the other write stands, and this core-bff still
// serves the brand the other save stored.
func TestBrandSettingsEmptySaveRacingWrite(t *testing.T) {
	for _, tc := range []struct {
		name                 string
		stored               *corev1.ConfigMap
		ifMatch, ifNoneMatch string
		other                func(*testing.T, *App) *httptest.ResponseRecorder
	}{
		{"a missing ConfigMap", nil, "", "*", func(t *testing.T, app *App) *httptest.ResponseRecorder {
			return saveToMissing(t, app, text("productName", "Racer"))
		}},
		{"an empty ConfigMap", emptyCM("7"), "7", "", func(t *testing.T, app *App) *httptest.ResponseRecorder {
			return save(t, app, "7", text("productName", "Racer"))
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app, src, logs := writeApp(t, tc.stored)
			body, contentType := saveForm(t, text("productName", ""))
			rr := serveWrite(app, brandWrite{method: http.MethodPut, ifMatch: tc.ifMatch, ifNoneMatch: tc.ifNoneMatch, contentType: contentType,
				body: &racingBody{Reader: bytes.NewReader(body), race: func() {
					other := tc.other(t, app)
					require.Equal(t, http.StatusOK, other.Code, other.Body.String())
				}}})
			require.Equal(t, http.StatusConflict, rr.Code, rr.Body.String())
			_, message := errorBody(t, rr)
			assert.Equal(t, brandMsgChanged, message)
			stored, err := src.Get(context.Background())
			require.NoError(t, err)
			require.NotNil(t, stored)
			assert.Equal(t, "Racer", stored.Data[branding.KeyProductName], "the other save stands")
			served := app.brand.current()
			assert.Equal(t, stored.ResourceVersion, served.version)
			require.NotNil(t, served.brand, "this core-bff serves the other save's brand")
			assert.Equal(t, "Racer", served.brand.Name)
			assert.Equal(t, int32(1), src.updates.Load(), "only the other save writes")
			assert.Equal(t, 1, changeLogLines(logs.String()), "only the other save is logged")
		})
	}

	t.Run("an empty ConfigMap deleted in between", func(t *testing.T) {
		app, src, logs := writeApp(t, emptyCM("7"))
		body, contentType := saveForm(t, text("productName", ""))
		rr := serveWrite(app, brandWrite{method: http.MethodPut, ifMatch: "7", contentType: contentType,
			body: &racingBody{Reader: bytes.NewReader(body), race: func() { src.set(nil) }}})
		assertRefused(t, rr, src, logs, 409, brandMsgChanged, "deleted in between")
		assert.Equal(t, int32(0), src.creates.Load(), "nothing is created")
	})
}

// racingBody runs race once, when the handler starts to read the request's body.
type racingBody struct {
	io.Reader
	race func()
	once sync.Once
}

func (b *racingBody) Read(p []byte) (int, error) {
	b.once.Do(b.race)
	return b.Reader.Read(p)
}

// Two saves in a row, each with the version the last one returned, both succeed.
func TestBrandSettingsTwoSavesInARow(t *testing.T) {
	app, src, _ := writeApp(t, brandCM("7"))
	rr := save(t, app, "7", text("productName", "First"))
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var first models.BrandSettings
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &first))

	rr = save(t, app, first.ResourceVersion, text("productName", "Second"))
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	saved, err := src.Get(context.Background())
	require.NoError(t, err)
	assert.Equal(t, "Second", saved.Data[branding.KeyProductName])
	assert.Equal(t, "9", saved.ResourceVersion)
	assert.Equal(t, int32(2), src.updates.Load())
}

// assertRefused checks a refusal: its status, code and text, that the ConfigMap was not written,
// that the log has the refusal at its own status, and that nothing uploaded is echoed.
func assertRefused(t *testing.T, rr *httptest.ResponseRecorder, src *memoryBrandSource, logs *bytes.Buffer, status int, message, what string) {
	t.Helper()
	require.Equal(t, status, rr.Code, "%s: %s", what, rr.Body.String())
	code, got := errorBody(t, rr)
	assert.Equal(t, message, got, what)
	assert.Equal(t, int32(0), src.updates.Load(), "%s: no write", what)
	assert.Equal(t, int32(0), src.creates.Load(), "%s: nothing created", what)
	assert.Contains(t, logs.String(), `msg="request rejected"`, what)
	assert.Contains(t, logs.String(), "code="+code, what)
	if status < http.StatusInternalServerError {
		assert.NotContains(t, logs.String(), "cause=INTERNAL_SERVER_ERROR", what)
	}
	for _, secret := range []string{"SECRET", "CANARY"} {
		assert.NotContains(t, rr.Body.String(), secret, what)
		assert.NotContains(t, logs.String(), secret, what)
	}
}

// Each refusal of a save answers its status and text and leaves the ConfigMap's version unchanged.
func TestBrandSettingsSaveRefusals(t *testing.T) {
	big := bytes.Repeat([]byte("a"), maxBrandTextPartBytes+1)
	logoLight, _ := branding.SlotByFormName("logoLight")
	for _, tc := range []struct {
		name    string
		ifMatch string
		parts   []formPart
		status  int
		message string
	}{
		{"a rule of the brand", "7", []formPart{text("productName", "A <b>")}, 400, "productName: must not contain <, > or control characters"},
		{"a file over 128 KiB", "7", []formPart{text("productName", "A"), file("logoLight", "SECRET.png", append(testPNG(1), make([]byte, branding.MaxFileBytes)...))},
			400, "logoLight: the file must be 1 to 131072 bytes (128 KiB); upload another file or remove it"},
		{"a file that is not what its name says", "7", []formPart{text("productName", "A"), file("favicon", "SECRET.ico", []byte("CANARY"))},
			400, "favicon: the file is not an ICO icon; upload another file or remove it"},
		{"a file type the slot does not take", "7", []formPart{text("productName", "A"), file("logoLight", "SECRET.gif", []byte("CANARY"))},
			400, branding.FileTypeRefusal(logoLight)},
		{"a slot sent without a file name", "7", []formPart{text("productName", "A"), text("logoLight", "CANARY")},
			400, branding.FileTypeRefusal(logoLight)},
		{"a field sent twice", "7", []formPart{text("productName", "A"), text("productName", "B")}, 400, "productName: the field is sent more than once; send it once"},
		{"a file sent twice", "7", []formPart{file("logoLight", "a.png", testPNG(1)), file("logoLight", "b.png", testPNG(2))},
			400, "logoLight: the field is sent more than once; send it once"},
		{"an unknown form field", "7", []formPart{text("productName", "A"), text("SECRET", "CANARY")}, 400, "the form has a field that is not a branding setting"},
		{"an unknown file part", "7", []formPart{file("SECRET", "SECRET.png", testPNG(1))}, 400, "the form has a field that is not a branding setting"},
		{"a file and a remove for one slot", "7", []formPart{text("productName", "A"), file("logoDark", "SECRET.png", testPNG(1)), text("remove", "logoDark")},
			400, "logoDark: the request uploads a file and removes it; send one or the other"},
		{"a remove that names no slot", "7", []formPart{text("productName", "A"), text("remove", "SECRET")}, 400, "remove: the value is not a file slot"},
		{"a text part over 8 KiB", "7", []formPart{text("aboutText", string(big))}, 400, "aboutText: the value is larger than 8 KiB"},
		{"no If-Match", "", []formPart{text("productName", "A")}, 409, brandMsgNoIfMatch},
		{"a stale If-Match", "6", []formPart{text("productName", "A")}, 409, brandMsgChanged},
		{"a quoted If-Match", `"7"`, []formPart{text("productName", "A")}, 409, brandMsgChanged},
		{"a weak If-Match", `W/"7"`, []formPart{text("productName", "A")}, 409, brandMsgChanged},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app, src, logs := writeApp(t, brandCM("7"))
			assertRefused(t, save(t, app, tc.ifMatch, tc.parts...), src, logs, tc.status, tc.message, tc.name)
		})
	}
}

// A slot with two stored files: a save that does not touch the slot is refused with the rules'
// "keep one" text and writes nothing, also for one key in both data and binaryData; an upload for
// the slot leaves only the new file, and a remove clears every stored file of the slot.
func TestBrandSettingsSaveWithTwoStoredFilesForASlot(t *testing.T) {
	twoFiles := func() *corev1.ConfigMap {
		cm := brandCM("7")
		cm.BinaryData["favicon.png"] = testPNG(4)
		return cm
	}
	sameKeyTwice := brandCM("7")
	sameKeyTwice.Data["favicon.ico"] = string(testICO(5))
	for _, tc := range []struct {
		name    string
		stored  *corev1.ConfigMap
		message string
	}{
		{"favicon.png and favicon.ico", twoFiles(), `favicon: there are two files, "favicon.png" and "favicon.ico"; keep one`},
		{"one key in data and in binaryData", sameKeyTwice, `favicon: there are two files, "favicon.ico" and "favicon.ico"; keep one`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app, src, logs := writeApp(t, tc.stored)
			assertRefused(t, save(t, app, "7", text("productName", "A")), src, logs, 400, tc.message, tc.name)
		})
	}

	t.Run("an upload leaves only the new file", func(t *testing.T) {
		app, src, _ := writeApp(t, twoFiles())
		rr := save(t, app, "7", text("productName", "A"), file("favicon", "new.ico", testICO(9)))
		require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
		saved, err := src.Get(context.Background())
		require.NoError(t, err)
		assert.Equal(t, map[string][]byte{"logo-light.png": testPNG(1), "logo-dark.png": testPNG(2), "favicon.ico": testICO(9)}, saved.BinaryData)
	})
	t.Run("a remove clears every stored file of the slot", func(t *testing.T) {
		app, src, _ := writeApp(t, twoFiles())
		rr := save(t, app, "7", text("productName", "A"), text("remove", "favicon"))
		require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
		saved, err := src.Get(context.Background())
		require.NoError(t, err)
		assert.Equal(t, map[string][]byte{"logo-light.png": testPNG(1), "logo-dark.png": testPNG(2)}, saved.BinaryData)
	})
}

// A text part of exactly 8 KiB passes the part limit; one byte more is refused. The About text is
// one letter and trailing spaces, which the brand rules trim, so the 8 KiB part is a valid save.
func TestBrandSettingsTextPartLimit(t *testing.T) {
	about := "A" + strings.Repeat(" ", maxBrandTextPartBytes-1)
	app, src, _ := writeApp(t, brandCM("7"))
	rr := save(t, app, "7", text("productName", "A"), text("aboutText", about))
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	saved, err := src.Get(context.Background())
	require.NoError(t, err)
	assert.Equal(t, "A", saved.Data[branding.KeyAboutText])

	app, src, logs := writeApp(t, brandCM("7"))
	assertRefused(t, save(t, app, "7", text("productName", "A"), text("aboutText", about+" ")), src, logs,
		400, "aboutText: the value is larger than 8 KiB", "one byte over 8 KiB")
}

// A file stored under data: a save that does not touch its slot is refused with the rules' text
// and writes nothing; an upload or a remove for the slot, or a reset, clears it from data.
func TestBrandSettingsSaveWithAFileStoredUnderData(t *testing.T) {
	underData := func() *corev1.ConfigMap {
		cm := brandCM("7")
		delete(cm.BinaryData, "favicon.ico")
		cm.Data["favicon.ico"] = string(testICO(3))
		return cm
	}
	app, src, logs := writeApp(t, underData())
	assertRefused(t, save(t, app, "7", text("productName", "A")), src, logs, 400, "favicon: must be under binaryData, not data", "a name-only save")

	for _, tc := range []struct {
		name  string
		write func(app *App) *httptest.ResponseRecorder
		want  map[string][]byte
	}{
		{"an upload", func(app *App) *httptest.ResponseRecorder {
			return save(t, app, "7", text("productName", "A"), file("favicon", "new.ico", testICO(9)))
		}, map[string][]byte{"logo-light.png": testPNG(1), "logo-dark.png": testPNG(2), "favicon.ico": testICO(9)}},
		{"a remove", func(app *App) *httptest.ResponseRecorder {
			return save(t, app, "7", text("productName", "A"), text("remove", "favicon"))
		}, map[string][]byte{"logo-light.png": testPNG(1), "logo-dark.png": testPNG(2)}},
		{"a reset", func(app *App) *httptest.ResponseRecorder { return reset(app, "7") }, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app, src, _ := writeApp(t, underData())
			rr := tc.write(app)
			require.Less(t, rr.Code, 300, rr.Body.String())
			saved, err := src.Get(context.Background())
			require.NoError(t, err)
			assert.NotContains(t, saved.Data, "favicon.ico")
			assert.Equal(t, tc.want, saved.BinaryData)
		})
	}
}

// An SVG file stored under data stays there when a save does not touch its slot, as a file kept
// under binaryData stays there.
func TestBrandSettingsSaveKeepsAnSVGStoredUnderData(t *testing.T) {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>`
	stored := brandCM("7")
	delete(stored.BinaryData, "logo-light.png")
	stored.Data["logo-light.svg"] = svg
	app, src, _ := writeApp(t, stored)

	rr := save(t, app, "7", text("productName", "Other AI"), file("logoDark", "dark.png", testPNG(7)))
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var out models.BrandSettings
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &out))
	assert.Equal(t, "logo-light.svg", out.Files["logoLight"].Key)

	saved, err := src.Get(context.Background())
	require.NoError(t, err)
	assert.Equal(t, map[string]string{branding.KeyProductName: "Other AI", "logo-light.svg": svg}, saved.Data)
	assert.Equal(t, map[string][]byte{"logo-dark.png": testPNG(7), "favicon.ico": testICO(3)}, saved.BinaryData)
}

// A body that is not multipart/form-data, or breaks off before its closing boundary, is refused as
// not valid: it is never read as a form with the missing fields left out, which would clear them.
func TestBrandSettingsSaveNotMultipart(t *testing.T) {
	body, contentType := saveForm(t, text("productName", "A"), text("portalName", "B"))
	headers := bytes.Index(body, []byte("Content-Disposition"))
	second := bytes.LastIndex(body, []byte("Content-Disposition"))
	for name, wr := range map[string]brandWrite{
		"JSON":        {contentType: "application/json", body: strings.NewReader(`{"productName":"CANARY"}`)},
		"no type":     {body: bytes.NewReader(body)},
		"cut off":     {contentType: contentType, body: bytes.NewReader(body[:len(body)-10])},
		"mixed":       {contentType: strings.Replace(contentType, "form-data", "mixed", 1), body: bytes.NewReader(body)},
		"no boundary": {contentType: "multipart/form-data", body: bytes.NewReader(body)},

		"empty":                       {contentType: contentType, body: strings.NewReader("")},
		"text that is no form":        {contentType: contentType, body: strings.NewReader("CANARY\r\n")},
		"another form's boundary":     {contentType: "multipart/form-data; boundary=other", body: bytes.NewReader(body)},
		"cut in the first boundary":   {contentType: contentType, body: bytes.NewReader(body[:5])},
		"cut after a boundary line":   {contentType: contentType, body: bytes.NewReader(body[:headers])},
		"cut in a part's headers":     {contentType: contentType, body: bytes.NewReader(body[:headers+30])},
		"cut before the second part":  {contentType: contentType, body: bytes.NewReader(body[:second])},
		"cut in the closing boundary": {contentType: contentType, body: bytes.NewReader(body[:len(body)-4])},
		"bare LF lines, none at the end": {contentType: contentType,
			body: bytes.NewReader(bytes.TrimSuffix(bytes.ReplaceAll(body, []byte("\r\n"), []byte("\n")), []byte("\n")))},
	} {
		t.Run(name, func(t *testing.T) {
			app, src, logs := writeApp(t, brandCM("7"))
			wr.method, wr.ifMatch = http.MethodPut, "7"
			assertRefused(t, serveWrite(app, wr), src, logs, 400, brandMsgNotMultipart, name)
		})
	}
}

// A form ends at its closing boundary, with or without a line break after it (a form with bare LF
// lines needs one); a closed form with no parts is a save with every field left out.
func TestBrandSettingsSaveClosedForm(t *testing.T) {
	named, namedType := saveForm(t, text("productName", "A"))
	noParts, noPartsType := saveForm(t)
	for _, tc := range []struct {
		name, contentType string
		body              []byte
		data              map[string]string
	}{
		{"a line break at the end", namedType, named, map[string]string{branding.KeyProductName: "A"}},
		{"no line break at the end", namedType, bytes.TrimSuffix(named, []byte("\r\n")), map[string]string{branding.KeyProductName: "A"}},
		{"bare LF lines and a line break at the end", namedType, bytes.ReplaceAll(named, []byte("\r\n"), []byte("\n")), map[string]string{branding.KeyProductName: "A"}},
		{"no parts", noPartsType, noParts, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app, src, _ := writeApp(t, nameOnlyCM("Acme", "7"))
			rr := serveWrite(app, brandWrite{method: http.MethodPut, ifMatch: "7", contentType: tc.contentType, body: bytes.NewReader(tc.body)})
			require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
			saved, err := src.Get(context.Background())
			require.NoError(t, err)
			assert.Equal(t, tc.data, saved.Data)
		})
	}
}

// A body over 1 MiB is refused with 413, with or without a stated length, also when the bytes
// past the limit come after the form's closing boundary.
func TestBrandSettingsSaveOver1MiB(t *testing.T) {
	body, contentType := saveForm(t, text("productName", "A"), file("logoLight", "SECRET.png", make([]byte, maxBrandRequestBytes)))
	small, smallType := saveForm(t, text("productName", "A"))
	trailing := append(small, bytes.Repeat([]byte("CANARY"), (2<<20)/6)...)
	for _, tc := range []struct {
		name, contentType string
		body              []byte
		chunked           bool
	}{
		{"stated length", contentType, body, false},
		{"chunked", contentType, body, true},
		{"chunked, 2 MiB after the closing boundary", smallType, trailing, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app, src, logs := writeApp(t, brandCM("7"))
			rr := serveWrite(app, brandWrite{method: http.MethodPut, ifMatch: "7", contentType: tc.contentType, body: bytes.NewReader(tc.body), chunked: tc.chunked})
			assertRefused(t, rr, src, logs, 413, brandMsgTooLarge, tc.name)
		})
	}
}

// The checks run in order: a stale If-Match is answered before a bad file, also on a missing
// ConfigMap, and a body over 1 MiB only after a current If-Match. With If-None-Match: * a missing
// ConfigMap is created only after the form and the brand rules pass.
func TestBrandSettingsSaveCheckOrder(t *testing.T) {
	bad, badType := saveForm(t, text("productName", "A"), file("logoLight", "SECRET.gif", []byte("CANARY")))
	huge, hugeType := saveForm(t, text("productName", "A"), file("logoLight", "SECRET.png", make([]byte, maxBrandRequestBytes)))

	app, src, logs := writeApp(t, brandCM("7"))
	rr := serveWrite(app, brandWrite{method: http.MethodPut, ifMatch: "6", contentType: badType, body: bytes.NewReader(bad)})
	assertRefused(t, rr, src, logs, 409, brandMsgChanged, "stale If-Match and a bad file")

	for name, chunked := range map[string]bool{"stated": false, "chunked": true} {
		app, src, logs = writeApp(t, brandCM("7"))
		rr = serveWrite(app, brandWrite{method: http.MethodPut, ifMatch: "6", contentType: hugeType, body: bytes.NewReader(huge), chunked: chunked})
		assertRefused(t, rr, src, logs, 409, brandMsgChanged, "stale If-Match and over 1 MiB, "+name)
	}

	app, src, logs = writeApp(t, nil)
	rr = serveWrite(app, brandWrite{method: http.MethodPut, ifMatch: "6", contentType: badType, body: bytes.NewReader(bad)})
	assertRefused(t, rr, src, logs, 409, brandMsgChanged, "missing ConfigMap with If-Match and a bad file")

	logoLight, _ := branding.SlotByFormName("logoLight")
	app, src, logs = writeApp(t, nil)
	rr = serveWrite(app, brandWrite{method: http.MethodPut, ifNoneMatch: "*", contentType: badType, body: bytes.NewReader(bad)})
	assertRefused(t, rr, src, logs, 400, branding.FileTypeRefusal(logoLight), "missing ConfigMap with If-None-Match and a bad file: nothing is created")

	app, src, logs = writeApp(t, nil)
	rr = saveToMissing(t, app, text("portalName", "Portal <b>"))
	assertRefused(t, rr, src, logs, 400, "portalName: must not contain <, > or control characters", "missing ConfigMap with If-None-Match and a brand the rules refuse: nothing is created")
}

// The API server's refusals of the update: a caller who may not update the ConfigMap gets 403 and
// nothing is written with another identity; a racing write or a delete in between is a conflict.
func TestBrandSettingsSaveRefusedByTheAPIServer(t *testing.T) {
	gr := schema.GroupResource{Resource: "configmaps"}
	for _, tc := range []struct {
		name    string
		err     error
		status  int
		message string
		cause   string
	}{
		{"forbidden", k8serrors.NewForbidden(gr, branding.ConfigMapName, errors.New("CANARY")), 403, brandMsgWriteForbidden, "Forbidden"},
		{"conflict", k8serrors.NewConflict(gr, branding.ConfigMapName, errors.New("CANARY")), 409, brandMsgChanged, "Conflict"},
		{"not found", k8serrors.NewNotFound(gr, branding.ConfigMapName), 409, brandMsgChanged, "NotFound"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app, src, logs := writeApp(t, brandCM("7"))
			src.setUpdateErr(tc.err)
			rr := save(t, app, "7", text("productName", "A"))
			require.Equal(t, tc.status, rr.Code, rr.Body.String())
			_, message := errorBody(t, rr)
			assert.Equal(t, tc.message, message)
			assert.Equal(t, int32(1), src.updates.Load(), "one write, with the caller's token")
			assert.Equal(t, "7", app.brand.current().version)
			assert.Contains(t, logs.String(), "cause="+tc.cause)
			assert.NotContains(t, logs.String(), brandChangeLogLine)
			assert.NotContains(t, rr.Body.String(), "CANARY")
		})
	}
}

// A racing save: the stored version moves between this save's read and its write.
func TestBrandSettingsSaveRacingWrite(t *testing.T) {
	app, src, logs := writeApp(t, brandCM("7"))
	racing := &racingBrandSource{memoryBrandSource: src}
	app.brand.source, app.brandWrites = racing, racing
	rr := save(t, app, "7", text("productName", "A"))
	require.Equal(t, http.StatusConflict, rr.Code, rr.Body.String())
	_, message := errorBody(t, rr)
	assert.Equal(t, brandMsgChanged, message)
	assert.Contains(t, logs.String(), "cause=Conflict")
	stored, err := src.Get(context.Background())
	require.NoError(t, err)
	assert.Equal(t, "8", stored.ResourceVersion, "the other write stands")
	assert.Equal(t, "Racer", stored.Data[branding.KeyProductName])
}

// racingBrandSource stores another save right after the first read.
type racingBrandSource struct {
	*memoryBrandSource
	raced atomic.Bool
}

func (s *racingBrandSource) Get(ctx context.Context) (*corev1.ConfigMap, error) {
	cm, err := s.memoryBrandSource.Get(ctx)
	if err == nil && cm != nil && s.raced.CompareAndSwap(false, true) {
		other := cm.DeepCopy()
		other.Data = map[string]string{branding.KeyProductName: "Racer"}
		if _, err := s.Update(ctx, other); err != nil {
			return nil, err
		}
		s.updates.Add(-1)
	}
	return cm, err
}

// A save to a missing ConfigMap with If-None-Match: * asks the caller's access review, creates the
// ConfigMap empty with the service account, then writes the brand with the caller's update of the
// created version; this core-bff serves it at once and one line logs the change.
func TestBrandSettingsSaveCreatesAMissingConfigMap(t *testing.T) {
	app, src, logs := writeApp(t, nil)
	rr := saveToMissing(t, app, text("productName", "First AI"), file("logoLight", "light.png", testPNG(4)))
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var out models.BrandSettings
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &out))
	assert.Equal(t, "2", out.ResourceVersion, "the update of the created version")
	assert.Equal(t, "First AI", out.ProductName)
	assert.Equal(t, models.BrandingStatus{State: models.BrandingStateLive}, out.Status)

	assert.Equal(t, int32(1), src.reviews.Load(), "one access review as the caller before the create")
	assert.Equal(t, int32(1), src.creates.Load())
	assert.Equal(t, emptyCM("1"), src.created, "created with its name only, no content")
	assert.Equal(t, int32(1), src.updates.Load(), "the content comes with the caller's update")
	saved, err := src.Get(context.Background())
	require.NoError(t, err)
	assert.Equal(t, map[string]string{branding.KeyProductName: "First AI"}, saved.Data)
	assert.Equal(t, map[string][]byte{"logo-light.png": testPNG(4)}, saved.BinaryData)
	assert.Equal(t, "2", app.brand.current().version)
	assertLogged(t, logs.String(), brandChangeLogLine, "user="+settingsAdmin.UserName+" action=branding.save", "save")
	assert.Equal(t, 1, changeLogLines(logs.String()), "one change log line")
}

// The precondition must match what is stored: If-Match for a stored ConfigMap, If-None-Match: *
// for a missing one, and exactly one of them. A refusal creates and writes nothing.
func TestBrandSettingsPreconditions(t *testing.T) {
	body, contentType := saveForm(t, text("productName", "A"))
	for _, tc := range []struct {
		name                 string
		stored               *corev1.ConfigMap
		ifMatch, ifNoneMatch string
		message              string
	}{
		{"deleted since it was loaded", nil, "7", "", brandMsgChanged},
		{"saved by someone else since the empty version was loaded", brandCM("7"), "", "*", brandMsgChanged},
		{"saved by someone else onto an empty ConfigMap", emptyCM("7"), "", "*", brandMsgChanged},
		{"neither header on a missing ConfigMap", nil, "", "", brandMsgNoIfMatch},
		{"both headers", brandCM("7"), "7", "*", brandMsgNoIfMatch},
		{"both headers on a missing ConfigMap", nil, "7", "*", brandMsgNoIfMatch},
		{"If-None-Match with a version", nil, "", "7", brandMsgNoIfMatch},
	} {
		for _, method := range []string{http.MethodPut, http.MethodDelete} {
			t.Run(tc.name+" "+method, func(t *testing.T) {
				app, src, logs := writeApp(t, tc.stored)
				rr := serveWrite(app, brandWrite{method: method, ifMatch: tc.ifMatch, ifNoneMatch: tc.ifNoneMatch, contentType: contentType, body: bytes.NewReader(body)})
				assertRefused(t, rr, src, logs, 409, tc.message, tc.name)
				stored, err := src.Get(context.Background())
				require.NoError(t, err)
				assert.Equal(t, tc.stored, stored)
			})
		}
	}
}

// Another writer creates the ConfigMap between this save's read and its create: AlreadyExists is
// the "changed" conflict, nothing is written, and the other write stands.
func TestBrandSettingsSaveCreateRace(t *testing.T) {
	app, src, logs := writeApp(t, nil)
	racing := &racingCreateSource{memoryBrandSource: src}
	app.brand.source, app.brandWrites = racing, racing
	rr := saveToMissing(t, app, text("productName", "A"))
	require.Equal(t, http.StatusConflict, rr.Code, rr.Body.String())
	_, message := errorBody(t, rr)
	assert.Equal(t, brandMsgChanged, message)
	assert.Contains(t, logs.String(), "cause=AlreadyExists")
	assert.Equal(t, int32(1), src.reviews.Load())
	assert.Equal(t, int32(1), src.creates.Load(), "the create was tried")
	assert.Equal(t, int32(0), src.updates.Load(), "no update")
	stored, err := src.Get(context.Background())
	require.NoError(t, err)
	assert.Equal(t, nameOnlyCM("Racer", "5"), stored, "the other write stands")
	assert.Equal(t, 0, changeLogLines(logs.String()))
}

// racingCreateSource stores another writer's brand right before this save's create.
type racingCreateSource struct {
	*memoryBrandSource
}

func (s *racingCreateSource) CreateEmpty(ctx context.Context) (*corev1.ConfigMap, error) {
	s.set(nameOnlyCM("Racer", "5"))
	return s.memoryBrandSource.CreateEmpty(ctx)
}

// The access review allows the update and the create succeeds, but the API server then refuses
// the caller's update (the caller's access changed in between): 403 as for a stored ConfigMap, and
// the empty ConfigMap stays, which readers treat as the default look. A service account that may
// not create is a server error, logged as a refused create, and nothing is updated.
func TestBrandSettingsSaveRefusedAfterTheCreate(t *testing.T) {
	gr := schema.GroupResource{Resource: "configmaps"}
	app, src, logs := writeApp(t, nil)
	src.setUpdateErr(k8serrors.NewForbidden(gr, branding.ConfigMapName, errors.New("CANARY")))
	rr := saveToMissing(t, app, text("productName", "A"))
	require.Equal(t, http.StatusForbidden, rr.Code, rr.Body.String())
	_, message := errorBody(t, rr)
	assert.Equal(t, brandMsgWriteForbidden, message)
	assert.Equal(t, int32(1), src.reviews.Load())
	assert.Equal(t, int32(1), src.creates.Load())
	assert.Equal(t, int32(1), src.updates.Load())
	stored, err := src.Get(context.Background())
	require.NoError(t, err)
	assert.Equal(t, emptyCM("1"), stored, "the empty ConfigMap stays")
	assert.Equal(t, 0, changeLogLines(logs.String()))
	assert.NotContains(t, rr.Body.String(), "CANARY")

	app, src, logs = writeApp(t, nil)
	src.setCreateErr(k8serrors.NewForbidden(gr, branding.ConfigMapName, errors.New("CANARY")))
	rr = saveToMissing(t, app, text("productName", "A"))
	require.Equal(t, http.StatusInternalServerError, rr.Code, rr.Body.String())
	assert.Contains(t, logs.String(), "service account may not create the brand ConfigMap")
	assert.NotContains(t, logs.String(), "may not read")
	assert.Equal(t, int32(0), src.updates.Load())
	assert.NotContains(t, rr.Body.String(), "CANARY")
}

// A save to a missing ConfigMap by a caller whose access review denies update on the brand
// ConfigMap is 403 with the "not allowed" text, and the service account creates nothing.
func TestBrandSettingsSaveToAMissingConfigMapDenied(t *testing.T) {
	app, src, logs := writeApp(t, nil)
	src.setReview(true, nil)
	rr := saveToMissing(t, app, text("productName", "First AI"))
	assertRefused(t, rr, src, logs, http.StatusForbidden, brandMsgWriteForbidden, "access review denied")
	assert.Equal(t, int32(1), src.reviews.Load())
	stored, err := src.Get(context.Background())
	require.NoError(t, err)
	assert.Nil(t, stored, "nothing is created")
	assert.Equal(t, 0, changeLogLines(logs.String()))
}

// An access review that gives no answer creates nothing: a failed review call is 500 (also when
// the API server refuses the review call itself, so it never reads as the caller's 403), a review
// call that runs out of time is 504, and a caller whose identity cannot be resolved is 401.
func TestBrandSettingsSaveToAMissingConfigMapReviewError(t *testing.T) {
	gr := schema.GroupResource{Group: "authorization.k8s.io", Resource: "selfsubjectaccessreviews"}
	for _, tc := range []struct {
		name   string
		err    error
		status int
	}{
		{"the review call fails", fmt.Errorf("access review: %w", k8serrors.NewServiceUnavailable("CANARY")), http.StatusInternalServerError},
		{"the review call is refused", fmt.Errorf("access review: %w", k8serrors.NewForbidden(gr, "", errors.New("CANARY"))), http.StatusInternalServerError},
		{"the review call runs out of time", fmt.Errorf("access review: %w", context.DeadlineExceeded), http.StatusGatewayTimeout},
		{"no caller clients", fmt.Errorf("%w: CANARY", repositories.ErrCallerClientsUnavailable), http.StatusInternalServerError},
		{"the caller is not resolved", fmt.Errorf("%w: %w", repositories.ErrCallerClientsUnavailable, httpcontract.ErrIdentityUnresolved), http.StatusUnauthorized},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app, src, logs := writeApp(t, nil)
			src.setReview(false, tc.err)
			rr := saveToMissing(t, app, text("productName", "First AI"))
			require.Equal(t, tc.status, rr.Code, rr.Body.String())
			_, message := errorBody(t, rr)
			assert.NotEqual(t, brandMsgWriteForbidden, message)
			assert.NotContains(t, rr.Body.String(), "CANARY")
			assert.Equal(t, int32(1), src.reviews.Load())
			assert.Equal(t, int32(0), src.creates.Load(), "nothing is created")
			assert.Equal(t, int32(0), src.updates.Load())
			stored, err := src.Get(context.Background())
			require.NoError(t, err)
			assert.Nil(t, stored)
			assert.Equal(t, 0, changeLogLines(logs.String()))
		})
	}
}

// A reset of a missing ConfigMap with If-None-Match: * is the default brand already: 204, and
// nothing is created, written or logged.
func TestBrandSettingsResetOnAMissingConfigMap(t *testing.T) {
	app, src, logs := writeApp(t, nil)
	rr := serveWrite(app, brandWrite{method: http.MethodDelete, ifNoneMatch: "*"})
	require.Equal(t, http.StatusNoContent, rr.Code, rr.Body.String())
	assert.Empty(t, rr.Body.String())
	assert.Equal(t, int32(0), src.reviews.Load())
	assert.Equal(t, int32(0), src.creates.Load())
	assert.Equal(t, int32(0), src.updates.Load())
	stored, err := src.Get(context.Background())
	require.NoError(t, err)
	assert.Nil(t, stored)
	assert.Equal(t, 0, changeLogLines(logs.String()))
}

// A reset with nothing stored writes and logs nothing, and this core-bff serves the default look
// at once, also when it still served a brand that another writer cleared or deleted since its last
// read.
func TestBrandSettingsResetWithNothingStored(t *testing.T) {
	for _, tc := range []struct {
		name   string
		stored *corev1.ConfigMap
		wr     brandWrite
	}{
		{"a missing ConfigMap", nil, brandWrite{method: http.MethodDelete, ifNoneMatch: "*"}},
		{"an empty ConfigMap", emptyCM("8"), brandWrite{method: http.MethodDelete, ifMatch: "8"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app, src, logs := writeApp(t, brandCM("7"))
			require.NotNil(t, app.brand.current().brand)
			src.set(tc.stored)
			rr := serveWrite(app, tc.wr)
			require.Equal(t, http.StatusNoContent, rr.Code, rr.Body.String())
			assert.Nil(t, app.brand.current().brand, "the default look")
			assert.Equal(t, brandSettingsFrom(tc.stored).ResourceVersion, app.brand.current().version)
			assert.Equal(t, int32(0), src.creates.Load(), "nothing is created")
			assert.Equal(t, int32(0), src.updates.Load(), "nothing is written")
			assert.Equal(t, 0, changeLogLines(logs.String()))
		})
	}
}

// Non-admins are refused by the admin check before anything is read or written; a refused
// service-account read is 500, and a failed read is never taken for a missing ConfigMap: no access
// review and no create, also with If-None-Match: *.
func TestBrandSettingsWriteAccess(t *testing.T) {
	app, src, _ := writeApp(t, brandCM("7"))
	body, contentType := saveForm(t, text("productName", "A"))
	for _, method := range []string{http.MethodPut, http.MethodDelete} {
		rr := serveWrite(app, brandWrite{method: method, ifMatch: "7", contentType: contentType, body: bytes.NewReader(body), token: settingsNonAdmin.Token})
		assert.Equal(t, http.StatusForbidden, rr.Code, method)
		assert.Contains(t, rr.Body.String(), `"code":"FORBIDDEN"`, method)
	}
	assert.Equal(t, int32(0), src.updates.Load())

	for _, readErr := range []error{
		k8serrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, branding.ConfigMapName, errors.New("denied")),
		errors.New("connection reset"),
	} {
		src.setErr(readErr)
		for _, method := range []string{http.MethodPut, http.MethodDelete} {
			rr := serveWrite(app, brandWrite{method: method, ifMatch: "7", contentType: contentType, body: bytes.NewReader(body)})
			assert.Equal(t, http.StatusInternalServerError, rr.Code, method)
			rr = serveWrite(app, brandWrite{method: method, ifNoneMatch: "*", contentType: contentType, body: bytes.NewReader(body)})
			assert.Equal(t, http.StatusInternalServerError, rr.Code, method)
		}
	}
	assert.Equal(t, int32(0), src.updates.Load())
	assert.Equal(t, int32(0), src.reviews.Load(), "no access review")
	assert.Equal(t, int32(0), src.creates.Load(), "no create")
}

// A reset empties data and binaryData of the same object, keeps its labels, and this core-bff
// serves the default look at once. A second reset writes and logs nothing.
func TestBrandSettingsReset(t *testing.T) {
	app, src, logs := writeApp(t, labelledBrandCM("7"))
	rr := reset(app, "7")
	require.Equal(t, http.StatusNoContent, rr.Code, rr.Body.String())
	assert.Empty(t, rr.Body.String())
	stored, err := src.Get(context.Background())
	require.NoError(t, err)
	assert.Empty(t, stored.Data)
	assert.Empty(t, stored.BinaryData)
	assert.Equal(t, "8", stored.ResourceVersion)
	assert.Equal(t, "dashboard", stored.Labels["app.kubernetes.io/part-of"])
	assert.Equal(t, "2026-12-16T15:30:00Z", stored.Annotations[repositories.BrandChangedAtAnnotation])
	assert.Nil(t, app.brand.current().brand, "the default look")
	assert.Equal(t, "8", app.brand.current().version)
	assertLogged(t, logs.String(), brandChangeLogLine, "user="+settingsAdmin.UserName+" action=branding.reset", "reset")
	assert.Equal(t, 1, changeLogLines(logs.String()), "one change log line")

	logs.Reset()
	rr = reset(app, "8")
	require.Equal(t, http.StatusNoContent, rr.Code, rr.Body.String())
	assert.Equal(t, int32(1), src.updates.Load(), "the second reset writes nothing")
	assert.Equal(t, 0, changeLogLines(logs.String()), "the second reset logs nothing")
}

// A reset needs If-Match, also on an empty ConfigMap, and a missing ConfigMap is refused.
func TestBrandSettingsResetRefusals(t *testing.T) {
	for _, tc := range []struct {
		name    string
		stored  *corev1.ConfigMap
		ifMatch string
		status  int
		message string
	}{
		{"no If-Match", brandCM("7"), "", 409, brandMsgNoIfMatch},
		{"no If-Match on an empty ConfigMap", emptyCM("7"), "", 409, brandMsgNoIfMatch},
		{"a stale If-Match on an empty ConfigMap", emptyCM("7"), "6", 409, brandMsgChanged},
		{"a stale If-Match", brandCM("7"), "6", 409, brandMsgChanged},
		{"a missing ConfigMap", nil, "7", 409, brandMsgChanged},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app, src, logs := writeApp(t, tc.stored)
			assertRefused(t, reset(app, tc.ifMatch), src, logs, tc.status, tc.message, tc.name)
		})
	}

	app, src, _ := writeApp(t, brandCM("7"))
	src.setUpdateErr(k8serrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, branding.ConfigMapName, errors.New("no")))
	rr := reset(app, "7")
	require.Equal(t, http.StatusForbidden, rr.Code)
	_, message := errorBody(t, rr)
	assert.Equal(t, brandMsgWriteForbidden, message)
}

// changeLogLines counts the change log lines in logs.
func changeLogLines(logs string) int {
	return strings.Count(logs, `msg="`+brandChangeLogLine+`"`)
}

// cancelAfterUpdate applies an update, then cancels the request, as a client that goes away while
// the API server answers; like client-go, the update then fails when its context is done.
type cancelAfterUpdate struct {
	*memoryBrandSource
	cancel context.CancelFunc
}

func (s *cancelAfterUpdate) Update(ctx context.Context, cm *corev1.ConfigMap) (*corev1.ConfigMap, error) {
	saved, err := s.memoryBrandSource.Update(ctx, cm)
	s.cancel()
	if ctxErr := ctx.Err(); ctxErr != nil {
		return nil, ctxErr
	}
	return saved, err
}

// A client that goes away after the update was applied: the change is in the ConfigMap, this
// core-bff serves it, the answer is the write's own, and exactly one change log line names the real
// user, for a save and a reset. A handler that answers through the cancelled request aborts it
// with a panic (http.ErrAbortHandler); the test recovers it and fails instead.
func TestBrandSettingsClientGoneAfterTheUpdate(t *testing.T) {
	body, contentType := saveForm(t, text("productName", "After"))
	for _, tc := range []struct {
		action string
		write  brandWrite
		status int
	}{
		{brandActionSave, brandWrite{method: http.MethodPut, contentType: contentType, body: bytes.NewReader(body)}, http.StatusOK},
		{brandActionReset, brandWrite{method: http.MethodDelete}, http.StatusNoContent},
	} {
		t.Run(tc.action, func(t *testing.T) {
			app, src, logs := writeApp(t, brandCM("7"))
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			app.brandWrites = &cancelAfterUpdate{memoryBrandSource: src, cancel: cancel}
			tc.write.ifMatch, tc.write.ctx = "7", ctx
			var rr *httptest.ResponseRecorder
			func() {
				defer func() {
					if p := recover(); p != nil {
						t.Errorf("the handler aborted the answer: %v", p)
					}
				}()
				rr = serveWrite(app, tc.write)
			}()
			if rr != nil {
				assert.Equal(t, tc.status, rr.Code, rr.Body.String())
			}
			assert.Equal(t, int32(1), src.updates.Load())
			assert.Equal(t, "8", app.brand.current().version, "this core-bff serves the saved version")
			assert.Equal(t, 1, changeLogLines(logs.String()), logs.String())
			assertLogged(t, logs.String(), brandChangeLogLine, "user="+settingsAdmin.UserName+" action="+tc.action, tc.action)
		})
	}
}

// cancelAfterRead cancels the request after the service-account read, as a client that goes away
// before the update.
type cancelAfterRead struct {
	*memoryBrandSource
	cancel context.CancelFunc
}

func (s *cancelAfterRead) Get(ctx context.Context) (*corev1.ConfigMap, error) {
	cm, err := s.memoryBrandSource.Get(ctx)
	s.cancel()
	return cm, err
}

// A client that goes away before the write gets no access review, no create, no update and no
// change log line.
func TestBrandSettingsClientGoneBeforeTheUpdate(t *testing.T) {
	body, contentType := saveForm(t, text("productName", "After"))
	for _, wr := range []brandWrite{
		{method: http.MethodPut, contentType: contentType, body: bytes.NewReader(body)},
		{method: http.MethodDelete},
	} {
		t.Run(wr.method, func(t *testing.T) {
			app, src, logs := writeApp(t, brandCM("7"))
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			app.brand.source = &cancelAfterRead{memoryBrandSource: src, cancel: cancel}
			wr.ifMatch, wr.ctx = "7", ctx
			serveWrite(app, wr)
			assert.Equal(t, int32(0), src.updates.Load(), "no write")
			assert.Equal(t, 0, changeLogLines(logs.String()))
		})
	}
	t.Run("PUT to a missing ConfigMap", func(t *testing.T) {
		app, src, logs := writeApp(t, nil)
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		app.brand.source = &cancelAfterRead{memoryBrandSource: src, cancel: cancel}
		serveWrite(app, brandWrite{method: http.MethodPut, ifNoneMatch: "*", contentType: contentType, body: bytes.NewReader(body), ctx: ctx})
		assert.Equal(t, int32(0), src.reviews.Load(), "no access review")
		assert.Equal(t, int32(0), src.creates.Load(), "no create")
		assert.Equal(t, int32(0), src.updates.Load(), "no update")
		assert.Equal(t, 0, changeLogLines(logs.String()))
	})
}

// slowUserFactory answers the admin check's user lookup, then lets every later lookup hang until
// the test ends, ignoring its context.
type slowUserFactory struct {
	k8s.KubernetesClientFactory
	lookups atomic.Int32
	release chan struct{}
}

func (f *slowUserFactory) GetClient(ctx context.Context) (k8s.KubernetesClientInterface, error) {
	client, err := f.KubernetesClientFactory.GetClient(ctx)
	if err != nil {
		return nil, err
	}
	return &slowUserClient{KubernetesClientInterface: client, factory: f}, nil
}

type slowUserClient struct {
	k8s.KubernetesClientInterface
	factory *slowUserFactory
}

func (c *slowUserClient) GetUser(ctx context.Context, identity *k8s.RequestIdentity) (string, error) {
	if c.factory.lookups.Add(1) > 1 {
		<-c.factory.release
	}
	return c.KubernetesClientInterface.GetUser(ctx, identity)
}

// A user-name lookup that hangs delays the answer by about 2 seconds, and the user is logged as
// unknown; the save itself succeeds. The upper bound is a fixed 3 s, so a lookup timeout above
// about 3 s fails the test.
func TestBrandSettingsSlowUserLookup(t *testing.T) {
	app, _, logs := writeApp(t, brandCM("7"))
	slow := &slowUserFactory{KubernetesClientFactory: app.kubernetesClientFactory, release: make(chan struct{})}
	t.Cleanup(func() { close(slow.release) })
	app.kubernetesClientFactory = slow

	start := time.Now()
	rr := save(t, app, "7", text("productName", "A"))
	took := time.Since(start)
	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	assert.GreaterOrEqual(t, took, brandUserLookupTimeout)
	assert.Less(t, took, 3*time.Second)
	assertLogged(t, logs.String(), brandChangeLogLine, "user=unknown action=branding.save", "slow lookup")
}

// A stale If-Match with a large body that the handler does not read: a real client over a real
// connection still gets the 409 answer.
func TestBrandSettingsEarlyRefusalOverARealConnection(t *testing.T) {
	app, _, _ := writeApp(t, brandCM("7"))
	server := httptest.NewServer(app.Routes())
	t.Cleanup(server.Close)
	body, contentType := saveForm(t, text("productName", "A"), file("logoLight", "a.png", make([]byte, 800<<10)))
	for name, chunked := range map[string]bool{"stated length": false, "chunked": true} {
		t.Run(name, func(t *testing.T) {
			var reader io.Reader = bytes.NewReader(body)
			if chunked {
				reader = io.MultiReader(reader)
			}
			req, err := http.NewRequest(http.MethodPut, server.URL+BrandSettingsPath, reader)
			require.NoError(t, err)
			req.Header.Set(app.config.AuthTokenHeader, app.config.AuthTokenPrefix+settingsAdmin.Token)
			req.Header.Set("If-Match", "6")
			req.Header.Set("Content-Type", contentType)
			resp, err := server.Client().Do(req)
			require.NoError(t, err)
			defer resp.Body.Close()
			got, err := io.ReadAll(resp.Body)
			require.NoError(t, err)
			assert.Equal(t, http.StatusConflict, resp.StatusCode)
			assert.Contains(t, string(got), brandMsgChanged)
		})
	}
}

// A client that sends the start of a large body and then stops still gets an early refusal at
// once: a stated length over 1 MiB is 413 and a stale If-Match is 409, both before the handler
// reads the body, and the server closes the connection. With 256 KiB or more of the stated length
// unread, Go's server answers without reading the rest. With less left it reads the rest first
// and the answer waits for the client or the read timeout; that case is not tested here.
func TestBrandSettingsEarlyAnswerToAStalledClient(t *testing.T) {
	app, src, _ := writeApp(t, brandCM("7"))
	server := httptest.NewServer(app.Routes())
	t.Cleanup(server.Close)
	body, contentType := saveForm(t, text("productName", "A"), file("logoLight", "a.png", make([]byte, 2<<20)))
	sent := body[:4<<10]
	for _, tc := range []struct {
		name          string
		ifMatch       string
		contentLength int
		status        int
		message       string
	}{
		{"a stated length over 1 MiB", "7", 2 << 20, http.StatusRequestEntityTooLarge, brandMsgTooLarge},
		{"a stale If-Match with a stated length of 900 KiB", "6", 900 << 10, http.StatusConflict, brandMsgChanged},
	} {
		t.Run(tc.name, func(t *testing.T) {
			conn, err := net.Dial("tcp", server.Listener.Addr().String())
			require.NoError(t, err)
			t.Cleanup(func() { _ = conn.Close() })
			head := fmt.Sprintf("PUT %s HTTP/1.1\r\nHost: core-bff\r\n%s: %s%s\r\nIf-Match: %s\r\nContent-Type: %s\r\nContent-Length: %d\r\n\r\n",
				BrandSettingsPath, app.config.AuthTokenHeader, app.config.AuthTokenPrefix, settingsAdmin.Token, tc.ifMatch, contentType, tc.contentLength)
			// The writes may block until the server reads; the client then stalls with the
			// connection open.
			go func() {
				if _, err := conn.Write([]byte(head)); err == nil {
					_, _ = conn.Write(sent)
				}
			}()
			start := time.Now()
			require.NoError(t, conn.SetReadDeadline(start.Add(time.Second)))
			resp, err := http.ReadResponse(bufio.NewReader(conn), nil)
			require.NoError(t, err, "an answer within 1 s")
			defer resp.Body.Close()
			got, err := io.ReadAll(resp.Body)
			require.NoError(t, err)
			assert.Less(t, time.Since(start), time.Second)
			assert.Equal(t, tc.status, resp.StatusCode, string(got))
			assert.Contains(t, string(got), tc.message)
			assert.True(t, resp.Close, "the server closes the connection")
			assert.Equal(t, int32(0), src.updates.Load())
		})
	}
}
