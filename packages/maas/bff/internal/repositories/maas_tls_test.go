package repositories

import (
	"context"
	"crypto/x509"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

func TestNewRepositoriesUseConfiguredMaaSCAs(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1/api-keys/config":
			_ = json.NewEncoder(w).Encode(models.APIKeyConfig{MaxExpirationDays: 90, EphemeralMaxExpiration: "1h"})
		case "/v1/models":
			_ = json.NewEncoder(w).Encode(models.MaaSModelsResponse{Object: "list"})
		default:
			t.Errorf("unexpected MaaS API path: %s", r.URL.Path)
		}
	}))
	defer server.Close()
	rootCAs := x509.NewCertPool()
	rootCAs.AddCert(server.Certificate())

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.EnvConfig{MaasApiUrl: server.URL}
	repos, err := NewRepositories(
		logger,
		nil,
		cfg,
		nil,
		nil,
		nil,
		nil,
		nil,
		nil,
		nil,
		maas.WithTLS(rootCAs, false),
	)
	if err != nil {
		t.Fatalf("NewRepositories: %v", err)
	}

	if _, err := repos.APIKeys.GetAPIKeyConfig(context.Background()); err != nil {
		t.Errorf("API keys request with configured CA pool: %v", err)
	}
	if _, err := repos.Models.ListModels(context.Background(), nil); err != nil {
		t.Errorf("models request with configured CA pool: %v", err)
	}
}
