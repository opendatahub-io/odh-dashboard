package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestLocalSegment(t *testing.T) {
	const dashboardOrigin = "http://localhost:4000"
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

	settings := request(http.MethodGet, "/v1/projects/"+writeKey+"/settings", "", http.StatusOK)
	var config struct {
		Integrations map[string]struct{ APIKey string }
	}
	if err := json.Unmarshal(settings.Body.Bytes(), &config); err != nil {
		t.Fatal(err)
	}
	if settings.Header().Get("Access-Control-Allow-Origin") != dashboardOrigin ||
		config.Integrations["Segment.io"].APIKey != writeKey {
		t.Fatal("settings must allow the Tilt origin and configure the local write key")
	}

	for _, event := range []struct{ path, kind string }{
		{"/v1/p", "page"},
		{"/v1/i", "identify"},
		{"/v1/t", "track"},
	} {
		preflight := request(http.MethodOptions, event.path, "", http.StatusNoContent)
		if preflight.Header().Get("Access-Control-Allow-Origin") != dashboardOrigin ||
			!strings.Contains(preflight.Header().Get("Access-Control-Allow-Headers"), "Authorization") {
			t.Fatalf("%s preflight must allow the Tilt origin and the SDK's Authorization header", event.path)
		}
		payload := `{"type":"` + event.kind + `","writeKey":"` + writeKey + `"}`
		request(http.MethodPost, event.path, payload, http.StatusOK)
		feed := request(http.MethodGet, "/events", "", http.StatusOK)
		if !strings.Contains(feed.Body.String(), `"type":"`+event.kind+`"`) {
			t.Fatalf("the viewer feed is missing the %s event", event.kind)
		}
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
