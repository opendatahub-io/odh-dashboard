// Local receiver for the Segment browser SDK in the RHAII Tilt environment.
package main

import (
	_ "embed"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"slices"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	receiverPort        = "4011"
	address             = "127.0.0.1:" + receiverPort
	localhostHost       = "localhost:" + receiverPort
	dashboardPort       = "4000"
	writeKey            = "rhaii-tilt-dev"
	maxEvents           = 200
	maxEventSize        = 64 * 1024
	segmentSettingsPath = "/v1/projects/" + writeKey + "/settings"

	localhostDashboardOrigin = "http://localhost:" + dashboardPort
	loopbackDashboardOrigin  = "http://127.0.0.1:" + dashboardPort
	jsonContentType          = "application/json"
	segmentSettings          = `{"integrations":{"Segment.io":{"apiKey":"` + writeKey + `","retryQueue":false}},"metrics":{"sampleRate":0}}`
)

//go:embed local-segment.html
var viewer []byte

type receivedEvent struct {
	ReceivedAt time.Time       `json:"receivedAt"`
	Payload    json.RawMessage `json:"payload"`
}

func localSegment() http.Handler {
	var mu sync.Mutex
	events := make([]receivedEvent, 0, maxEvents)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(viewer)
	})
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc(http.MethodGet+" "+segmentSettingsPath, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", jsonContentType)
		_, _ = io.WriteString(w, segmentSettings)
	})
	mux.HandleFunc("GET /events", func(w http.ResponseWriter, _ *http.Request) {
		mu.Lock()
		snapshot := slices.Clone(events)
		mu.Unlock()
		slices.Reverse(snapshot)
		w.Header().Set("Content-Type", jsonContentType)
		if err := json.NewEncoder(w).Encode(snapshot); err != nil {
			log.Printf("encode events: %v", err)
		}
	})
	for path, eventType := range map[string]string{"/v1/p": "page", "/v1/i": "identify", "/v1/t": "track"} {
		mux.HandleFunc("OPTIONS "+path, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Retry-Count")
			w.WriteHeader(http.StatusNoContent)
		})
		mux.HandleFunc("POST "+path, func(w http.ResponseWriter, r *http.Request) {
			payload, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxEventSize))
			var sizeError *http.MaxBytesError
			if errors.As(err, &sizeError) {
				http.Error(w, "event too large", http.StatusRequestEntityTooLarge)
				return
			}
			var event struct {
				Type     string `json:"type"`
				WriteKey string `json:"writeKey"`
			}
			if err != nil || !utf8.Valid(payload) || json.Unmarshal(payload, &event) != nil || event.Type != eventType {
				http.Error(w, "invalid event", http.StatusBadRequest)
				return
			}
			if event.WriteKey != writeKey {
				http.Error(w, "invalid write key", http.StatusForbidden)
				return
			}
			mu.Lock()
			if len(events) == maxEvents {
				copy(events, events[1:])
				events = events[:maxEvents-1]
			}
			events = append(events, receivedEvent{ReceivedAt: time.Now().UTC(), Payload: payload})
			mu.Unlock()
			log.Printf("Received Segment %s event", eventType)
			w.Header().Set("Content-Type", jsonContentType)
			_, _ = io.WriteString(w, "{}")
		})
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		origin := r.Header.Get("Origin")
		localHost := r.Host == address || r.Host == localhostHost
		localOrigin := origin == "" || origin == localhostDashboardOrigin || origin == loopbackDashboardOrigin
		if !localHost || !localOrigin {
			http.Error(w, "local requests only", http.StatusForbidden)
			return
		}
		if origin != "" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
		}
		mux.ServeHTTP(w, r)
	})
}

func main() {
	server := &http.Server{Addr: address, Handler: localSegment(), ReadTimeout: 5 * time.Second, WriteTimeout: 5 * time.Second}
	log.Printf("Local Segment events: http://%s/", address)
	log.Fatal(server.ListenAndServe())
}
