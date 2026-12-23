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

func TestEnableCORSAllowsTenantHeader(t *testing.T) {
	const origin = "https://dashboard.example.com"
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.EnvConfig{AuthMethod: config.AuthMethodInternal, AllowedOrigins: []string{origin}}
	app := &App{config: cfg, logger: logger}

	request := httptest.NewRequest(http.MethodOptions, "/api/v1/service-templates", nil)
	request.Header.Set("Origin", origin)
	request.Header.Set("Access-Control-Request-Method", http.MethodGet)
	request.Header.Set("Access-Control-Request-Headers", constants.MaaSTenantHeader)
	recorder := httptest.NewRecorder()

	app.Routes().ServeHTTP(recorder, request)

	if got := recorder.Header().Get("Access-Control-Allow-Origin"); got != origin {
		t.Fatalf("Access-Control-Allow-Origin = %q, want %q", got, origin)
	}
	if got := recorder.Header().Get("Access-Control-Allow-Headers"); got != constants.MaaSTenantHeader {
		t.Fatalf("Access-Control-Allow-Headers = %q, want %q", got, constants.MaaSTenantHeader)
	}
}
