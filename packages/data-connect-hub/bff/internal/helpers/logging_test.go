package helper

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestRequestLogValuerRedactsCredentialBodies(t *testing.T) {
	tests := []struct {
		name   string
		method string
		path   string
	}{
		{name: "inbound create", method: http.MethodPost, path: "/data-connect-hub/api/v1/connections"},
		{name: "inbound credential test", method: http.MethodPost, path: "/data-connect-hub/api/v1/test/credentials"},
		{name: "upstream create", method: http.MethodPost, path: "/api/v1alpha1/data/connections"},
		{name: "upstream credential test", method: http.MethodPost, path: "/api/v1alpha1/data/test/credentials"},
		{name: "mixed case credential test", method: http.MethodPost, path: "/api/v1/test/CREDENTIALS/"},
		{name: "inbound connection update", method: http.MethodPatch, path: "/data-connect-hub/api/v1/connections/550e8400-e29b-41d4-a716-446655440001"},
		{name: "upstream connection update", method: http.MethodPatch, path: "/api/v1alpha1/data/connections/550e8400-e29b-41d4-a716-446655440001"},
		{name: "inbound connection update without id", method: http.MethodPatch, path: "/data-connect-hub/api/v1/connections"},
		{name: "upstream connection update without id", method: http.MethodPatch, path: "/api/v1alpha1/data/connections"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(
				tt.method,
				tt.path,
				strings.NewReader(`{"future_secret_field":"must-not-leak"}`),
			)

			attrs := RequestLogValuer{Request: req}.LogValue().Group()
			for _, attr := range attrs {
				if attr.Key == "body" {
					require.Equal(t, "[REDACTED]", attr.Value.String())
					return
				}
			}
			t.Fatal("body log attribute was not found")
		})
	}
}
