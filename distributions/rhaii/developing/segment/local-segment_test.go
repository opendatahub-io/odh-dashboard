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

func TestLocalSegmentRejectsInvalidRequests(t *testing.T) {
	const (
		trackPath = "/v1/t"
		track     = `{"type":"track","writeKey":"` + writeKey + `"}`
		page      = `{"type":"page","writeKey":"` + writeKey + `"}`
		badOrigin = "https://example.invalid"
	)
	handler := localSegment()
	for _, tc := range []struct {
		name, method, path, host, origin, body string
		status                                 int
	}{
		{"unexpected host", http.MethodGet, "/events", "example.invalid:4011", "", "", http.StatusForbidden},
		{"unexpected feed origin", http.MethodGet, "/events", address, badOrigin, "", http.StatusForbidden},
		{"unexpected event origin", http.MethodPost, trackPath, address, badOrigin, track, http.StatusForbidden},
		{"wrong write key", http.MethodPost, trackPath, address, "", `{"type":"track","writeKey":"wrong"}`, http.StatusForbidden},
		{"wrong event type", http.MethodPost, trackPath, address, "", page, http.StatusBadRequest},
		{"oversized event", http.MethodPost, trackPath, address, "", strings.Repeat(" ", maxEventSize+1), http.StatusRequestEntityTooLarge},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(tc.method, "http://"+tc.host+tc.path, strings.NewReader(tc.body))
			r.Header.Set("Origin", tc.origin)
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			if w.Code != tc.status {
				t.Fatalf("status %d, want %d", w.Code, tc.status)
			}
			if origin := w.Header().Get("Access-Control-Allow-Origin"); origin != "" {
				t.Errorf("unexpected Access-Control-Allow-Origin %q", origin)
			}
		})
	}
}
