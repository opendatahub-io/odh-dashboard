package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestLocalSegment(t *testing.T) {
	const (
		dashboardOrigin = "http://localhost:4000"
		trackPath       = "/v1/t"
		trackPayload    = `{"type":"track","writeKey":"` + writeKey + `"}`
	)
	handler := localSegment()
	request := func(method, path, body string, status int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, "http://"+address+path, strings.NewReader(body))
		r.Header.Set("Origin", dashboardOrigin)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s %s: status %d, want %d", method, path, w.Code, status)
		}
		return w
	}

	preflight := request(http.MethodOptions, trackPath, "", http.StatusNoContent)
	if preflight.Header().Get("Access-Control-Allow-Origin") != dashboardOrigin ||
		!strings.Contains(preflight.Header().Get("Access-Control-Allow-Headers"), "Authorization") {
		t.Fatal("preflight must allow the Tilt origin and the SDK's Authorization header")
	}
	request(http.MethodPost, trackPath, trackPayload, http.StatusOK)
	feed := request(http.MethodGet, "/events", "", http.StatusOK)
	if !strings.Contains(feed.Body.String(), `"type":"track"`) {
		t.Fatal("the viewer feed is missing the Track event")
	}
}
