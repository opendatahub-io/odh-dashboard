package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	k8s "github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
)

func TestInjectRequestIdentityReturnsTenantUnauthorized(t *testing.T) {
	tests := []struct {
		name   string
		path   string
		header string
	}{
		{
			name:   "missing token on normal path",
			path:   "/api/v1/tenants",
			header: "",
		},
		{
			name:   "missing token on prefixed path",
			path:   "/maas/api/v1/tenants",
			header: "",
		},
		{
			name:   "incorrect token prefix",
			path:   "/api/v1/tenants",
			header: "Basic caller-token",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			logger := slog.New(slog.NewTextHandler(io.Discard, nil))
			factory := k8s.NewTokenClientFactory(logger, config.EnvConfig{
				AuthMethod:      config.AuthMethodUser,
				AuthTokenHeader: config.DefaultAuthTokenHeader,
				AuthTokenPrefix: "Bearer ",
			})
			app := &App{
				logger:                  logger,
				kubernetesClientFactory: factory,
				config: config.EnvConfig{
					AuthTokenHeader: config.DefaultAuthTokenHeader,
					AuthTokenPrefix: "Bearer ",
				},
			}

			request := httptest.NewRequest(http.MethodGet, test.path, nil)
			if test.header != "" {
				request.Header.Set(config.DefaultAuthTokenHeader, test.header)
			}
			recorder := httptest.NewRecorder()

			app.Routes().ServeHTTP(recorder, request)

			if recorder.Code != http.StatusUnauthorized {
				t.Fatalf("status = %d, want 401; body = %s", recorder.Code, recorder.Body.String())
			}
			var response HTTPError
			if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
				t.Fatalf("decode response: %v", err)
			}
			if response.Error.Code != "tenant_unauthorized" {
				t.Fatalf("error code = %q, want tenant_unauthorized", response.Error.Code)
			}
		})
	}
}

func TestEnableCORSPreflight(t *testing.T) {
	const (
		origin       = "https://dashboard.example.com"
		listPath     = "/api/v1/service-templates"
		templatePath = listPath + "/premium-granite-3-8b"
		jsonHeaders  = "content-type," + constants.MaaSTenantHeader
	)
	tests := []struct {
		name    string
		method  string
		path    string
		headers string
		allowed bool
	}{
		{name: "GET with the tenant header", method: http.MethodGet, path: listPath, headers: constants.MaaSTenantHeader, allowed: true},
		{name: "POST with JSON", method: http.MethodPost, path: listPath, headers: jsonHeaders, allowed: true},
		{name: "PUT with JSON", method: http.MethodPut, path: templatePath, headers: jsonHeaders, allowed: true},
		{name: "a header that is not on the list", method: http.MethodPost, path: listPath, headers: jsonHeaders + ",x-not-allowed"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			app := &App{
				config: config.EnvConfig{AuthMethod: config.AuthMethodInternal, AllowedOrigins: []string{origin}},
				logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
			}
			request := httptest.NewRequest(http.MethodOptions, test.path, nil)
			request.Header.Set("Origin", origin)
			request.Header.Set("Access-Control-Request-Method", test.method)
			request.Header.Set("Access-Control-Request-Headers", test.headers)
			recorder := httptest.NewRecorder()

			app.Routes().ServeHTTP(recorder, request)

			// A refused preflight has none of these headers.
			want := map[string]string{
				"Access-Control-Allow-Origin":  "",
				"Access-Control-Allow-Methods": "",
				"Access-Control-Allow-Headers": "",
			}
			if test.allowed {
				want["Access-Control-Allow-Origin"] = origin
				want["Access-Control-Allow-Methods"] = test.method
				want["Access-Control-Allow-Headers"] = test.headers
			}
			for name, value := range want {
				if got := recorder.Header().Get(name); got != value {
					t.Errorf("%s = %q, want %q", name, got, value)
				}
			}
		})
	}
}
