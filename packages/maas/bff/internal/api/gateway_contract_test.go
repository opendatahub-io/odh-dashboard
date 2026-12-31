package api

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas/tenantdiscovery"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

// TestGatewayListContract exercises the registered HTTP route and locks the
// response shape consumed by the frontend and other BFF clients.
func TestGatewayListContract(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cache := tenantdiscovery.NewTenantCache(nil, nil, logger)
	cache.Start(context.Background(), tenantdiscovery.StartupTenantFetch{
		Attempted: true,
		Tenants: []models.TenantInfo{{
			Gateway: models.GatewayMetadata{Name: "maas-gateway", Namespace: "gateway-ns"},
		}},
	})
	defer cache.Stop()

	app := &App{
		config: config.EnvConfig{AuthMethod: config.AuthMethodUser, AuthTokenHeader: "x-forwarded-access-token"},
		logger: logger,
		kubernetesClientFactory: &kubernetes.TokenClientFactory{
			Header: "x-forwarded-access-token",
		},
		modelServingClient: gatewayClientStub{gateways: []models.GatewayRef{{
			Name: "maas-gateway", Namespace: "gateway-ns", Listener: "https", Status: "Ready",
		}}},
		tenantCache: cache,
	}

	request := httptest.NewRequest(http.MethodGet, "/maas/api/v1/gateways?namespace=project", nil)
	request.Header.Set("x-forwarded-access-token", "caller-token")
	recorder := httptest.NewRecorder()
	app.Routes().ServeHTTP(recorder, request)

	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d; body = %s", recorder.Code, http.StatusOK, recorder.Body.String())
	}

	var response struct {
		Gateways []map[string]json.RawMessage `json:"gateways"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
		t.Fatalf("decode contract response: %v", err)
	}
	if len(response.Gateways) != 1 {
		t.Fatalf("gateway count = %d, want 1", len(response.Gateways))
	}
	gateway := response.Gateways[0]
	for _, field := range []string{"name", "namespace", "listener", "status", "maas"} {
		if _, ok := gateway[field]; !ok {
			t.Errorf("contract response is missing required field %q", field)
		}
	}
	var maas bool
	if err := json.Unmarshal(gateway["maas"], &maas); err != nil || !maas {
		t.Errorf("maas = %s, want true", gateway["maas"])
	}
}
