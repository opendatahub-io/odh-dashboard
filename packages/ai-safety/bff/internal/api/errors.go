package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
)

type HTTPError struct {
	StatusCode int          `json:"-"`
	Error      ErrorPayload `json:"error"`
}

type ErrorPayload struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (app *App) LogError(r *http.Request, err error) {
	var (
		method = r.Method
		uri    = r.URL.RequestURI()
	)

	app.logger.Error(err.Error(), "method", method, "uri", uri)
}

func (app *App) badRequestResponse(w http.ResponseWriter, r *http.Request, err error) {
	httpError := &HTTPError{StatusCode: http.StatusBadRequest, Error: ErrorPayload{Code: strconv.Itoa(http.StatusBadRequest), Message: err.Error()}}
	app.errorResponse(w, r, httpError)
}

func (app *App) forbiddenResponse(w http.ResponseWriter, r *http.Request, message string) {
	// Log the detailed error message as a warning
	app.logger.Warn("Access forbidden", "message", message, "method", r.Method, "uri", r.URL.RequestURI())

	httpError := &HTTPError{StatusCode: http.StatusForbidden, Error: ErrorPayload{Code: strconv.Itoa(http.StatusForbidden), Message: "Access forbidden"}}
	app.errorResponse(w, r, httpError)
}

// maxRequestBodyBytes caps request bodies before any buffering happens;
// the largest supported payload is a configuration upload (config.yaml is
// validated at 512 KiB), so 1 MiB leaves headroom.
const maxRequestBodyBytes = 1 << 20

// readRequestBody reads the request body with a size cap. Oversized bodies
// fail with 413 (the read happens before any Kubernetes authorization, so
// the cap also bounds what an unauthenticated caller can make the BFF
// buffer); other read failures are 400.
func (app *App) readRequestBody(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, maxRequestBodyBytes)
	body, err := io.ReadAll(r.Body)
	if err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			app.logger.Warn("Request body too large", "method", r.Method, "uri", r.URL.RequestURI())
			httpError := &HTTPError{StatusCode: http.StatusRequestEntityTooLarge, Error: ErrorPayload{Code: strconv.Itoa(http.StatusRequestEntityTooLarge), Message: "Request body too large"}}
			app.errorResponse(w, r, httpError)
			return nil, false
		}
		app.badRequestResponse(w, r, fmt.Errorf("failed to read request body: %w", err))
		return nil, false
	}
	return body, true
}

func (app *App) unauthorizedResponse(w http.ResponseWriter, r *http.Request, message string) {
	app.logger.Warn("Unauthorized", "message", message, "method", r.Method, "uri", r.URL.RequestURI())

	// RFC 9110: a 401 carries a WWW-Authenticate challenge for the
	// route's authentication scheme; the BFF authenticates bearers.
	w.Header().Set("WWW-Authenticate", `Bearer realm="dashboard"`)
	httpError := &HTTPError{StatusCode: http.StatusUnauthorized, Error: ErrorPayload{Code: strconv.Itoa(http.StatusUnauthorized), Message: "Unauthorized"}}
	app.errorResponse(w, r, httpError)
}

func (app *App) errorResponse(w http.ResponseWriter, r *http.Request, httpErr *HTTPError) {
	err := app.WriteJSON(w, httpErr.StatusCode, httpErr, nil)
	if err != nil {
		app.LogError(r, err)
		w.WriteHeader(httpErr.StatusCode)
	}
}

func (app *App) serverErrorResponse(w http.ResponseWriter, r *http.Request, err error) {
	app.LogError(r, err)

	httpError := &HTTPError{StatusCode: http.StatusInternalServerError, Error: ErrorPayload{Code: strconv.Itoa(http.StatusInternalServerError), Message: "the server encountered a problem and could not process your request"}}
	app.errorResponse(w, r, httpError)
}

// badGatewayResponse reports an upstream service failure. Unlike the server
// error response, the message is surfaced to the requester: it describes the
// upstream service the requester is already authorized to interact with.
func (app *App) badGatewayResponse(w http.ResponseWriter, r *http.Request, err error) {
	app.LogError(r, err)

	httpError := &HTTPError{StatusCode: http.StatusBadGateway, Error: ErrorPayload{Code: strconv.Itoa(http.StatusBadGateway), Message: err.Error()}}
	app.errorResponse(w, r, httpError)
}

func (app *App) notFoundResponse(w http.ResponseWriter, r *http.Request) {

	httpError := &HTTPError{StatusCode: http.StatusNotFound, Error: ErrorPayload{Code: strconv.Itoa(http.StatusNotFound), Message: "the requested resource could not be found"}}
	app.errorResponse(w, r, httpError)
}

func (app *App) conflictResponse(w http.ResponseWriter, r *http.Request, err error) {
	app.LogError(r, err)

	httpError := &HTTPError{StatusCode: http.StatusConflict, Error: ErrorPayload{Code: strconv.Itoa(http.StatusConflict), Message: err.Error()}}
	app.errorResponse(w, r, httpError)
}

func (app *App) methodNotAllowedResponse(w http.ResponseWriter, r *http.Request) {

	httpError := &HTTPError{StatusCode: http.StatusMethodNotAllowed, Error: ErrorPayload{Code: strconv.Itoa(http.StatusMethodNotAllowed), Message: fmt.Sprintf("the %s method is not supported for this resource", r.Method)}}
	app.errorResponse(w, r, httpError)
}

func (app *App) failedValidationResponse(w http.ResponseWriter, r *http.Request, errors map[string]string) { //nolint:unused

	message, err := json.Marshal(errors)
	if err != nil {
		message = []byte("{}")
	}
	httpError := &HTTPError{StatusCode: http.StatusUnprocessableEntity, Error: ErrorPayload{Code: strconv.Itoa(http.StatusUnprocessableEntity), Message: string(message)}}
	app.errorResponse(w, r, httpError)
}
