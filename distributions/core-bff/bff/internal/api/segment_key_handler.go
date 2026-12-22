package api

import (
	"net/http"
	"strings"

	"github.com/julienschmidt/httprouter"
)

type segmentKeyResponse struct {
	Enabled    bool   `json:"enabled"`
	SegmentKey string `json:"segmentKey,omitempty"`
}

// GetSegmentKeyHandler returns the browser tracking configuration.
func (app *App) GetSegmentKeyHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	segmentKey := ""
	enabled, err := app.repositories.ClusterSettings.ReadTrackingOptIn(r.Context(), app.config.Namespace)
	if err != nil {
		app.logger.WarnContext(r.Context(), "unable to read tracking opt-in ConfigMap")
	} else if enabled {
		segmentKey = strings.TrimSpace(app.config.SegmentKey)
	}
	w.Header().Set("Cache-Control", "no-store")
	response := segmentKeyResponse{Enabled: segmentKey != "", SegmentKey: segmentKey}
	if err := app.WriteJSON(w, http.StatusOK, response, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}
