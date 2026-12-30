package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas/tenantdiscovery"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

type gatewayClientStub struct {
	gateways []models.GatewayRef
}

func (c gatewayClientStub) ListGateways(context.Context, string, http.Header) ([]models.GatewayRef, error) {
	return c.gateways, nil
}

func TestGetGatewayListHandlerForwardsIdentityHeaders(t *testing.T) {
	var received http.Header
	client := gatewayClientFunc(func(_ context.Context, _ string, headers http.Header) ([]models.GatewayRef, error) {
		received = headers.Clone()
		return []models.GatewayRef{}, nil
	})
	app := &App{logger: slog.New(slog.NewTextHandler(io.Discard, nil)), modelServingClient: client}
	cache := tenantdiscovery.NewTenantCache(nil, nil, app.logger)
	cache.Start(context.Background(), tenantdiscovery.StartupTenantFetch{Attempted: true, Tenants: []models.TenantInfo{}})
	defer cache.Stop()
	app.tenantCache = cache
	request := httptest.NewRequest(http.MethodGet, "/api/v1/gateways?namespace=project", nil)
	request = request.WithContext(context.WithValue(request.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{
		Token: "caller-token", UserID: "user@example.com", Groups: []string{"group-a", "group-b"},
	}))
	recorder := httptest.NewRecorder()

	GetGatewayListHandler(app, recorder, request, nil)

	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", recorder.Code, http.StatusOK)
	}
	if got := received.Get("Authorization"); got != "Bearer caller-token" {
		t.Fatalf("authorization = %q", got)
	}
	if got := received.Get(constants.KubeflowUserIDHeader); got != "user@example.com" {
		t.Fatalf("user id = %q", got)
	}
	if got := received.Get(constants.KubeflowUserGroupsIdHeader); got != "group-a,group-b" {
		t.Fatalf("groups = %q", got)
	}
}

type gatewayClientFunc func(context.Context, string, http.Header) ([]models.GatewayRef, error)

func (f gatewayClientFunc) ListGateways(ctx context.Context, namespace string, headers http.Header) ([]models.GatewayRef, error) {
	return f(ctx, namespace, headers)
}

func TestGetGatewayListHandlerAddsMaaSAvailability(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cache := tenantdiscovery.NewTenantCache(nil, nil, logger)
	cache.Start(context.Background(), tenantdiscovery.StartupTenantFetch{
		Attempted: true,
		Tenants: []models.TenantInfo{{
			Name:    "tenant-a",
			Gateway: models.GatewayMetadata{Name: "maas-gateway", Namespace: "gateway-ns"},
		}},
	})
	defer cache.Stop()

	app := &App{
		logger:             logger,
		modelServingClient: gatewayClientStub{gateways: []models.GatewayRef{{Name: "maas-gateway", Namespace: "gateway-ns", Listener: "https", Status: "Ready"}, {Name: "project-gateway", Namespace: "gateway-ns", Listener: "https", Status: "Ready"}}},
		tenantCache:        cache,
	}
	request := httptest.NewRequest(http.MethodGet, "/api/v1/gateways?namespace=project", nil)
	request = request.WithContext(context.WithValue(request.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "caller-token"}))
	recorder := httptest.NewRecorder()

	GetGatewayListHandler(app, recorder, request, nil)

	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", recorder.Code, http.StatusOK)
	}
	var response models.GatewaysResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if !response.Gateways[0].MaaS || response.Gateways[1].MaaS {
		t.Fatalf("gateway MaaS flags = %#v, want [true false]", response.Gateways)
	}
}

func TestGetGatewayListHandlerReturnsBadGatewayWhenTenantCacheUnavailable(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	app := &App{
		logger: logger,
		modelServingClient: gatewayClientStub{gateways: []models.GatewayRef{{
			Name: "gateway", Namespace: "project",
		}}},
	}
	request := httptest.NewRequest(http.MethodGet, "/api/v1/gateways?namespace=project", nil)
	request = request.WithContext(context.WithValue(request.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "caller-token"}))
	recorder := httptest.NewRecorder()

	GetGatewayListHandler(app, recorder, request, nil)

	if recorder.Code != http.StatusBadGateway {
		t.Fatalf("status = %d, want %d", recorder.Code, http.StatusBadGateway)
	}
	if strings.Contains(recorder.Body.String(), "tenant discovery cache") {
		t.Fatal("response leaked the internal tenant cache error")
	}
}

func TestGetGatewayListHandlerReturnsGatewayTimeoutWhenModelServingTimesOut(t *testing.T) {
	app := &App{
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		modelServingClient: gatewayClientFunc(func(context.Context, string, http.Header) ([]models.GatewayRef, error) {
			return nil, errors.Join(context.DeadlineExceeded, errors.New("model-serving request timed out"))
		}),
	}
	request := httptest.NewRequest(http.MethodGet, "/api/v1/gateways?namespace=project", nil)
	request = request.WithContext(context.WithValue(request.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "caller-token"}))
	recorder := httptest.NewRecorder()

	GetGatewayListHandler(app, recorder, request, nil)

	if recorder.Code != http.StatusGatewayTimeout {
		t.Fatalf("status = %d, want %d", recorder.Code, http.StatusGatewayTimeout)
	}
}

func TestIsMaaSGatewayMatchesNameAndNamespace(t *testing.T) {
	gateways := map[string]struct{}{"maas-gateway/gateway-ns": {}}
	if !isMaaSGateway(gateways, "MAAS-GATEWAY", "GATEWAY-NS") {
		t.Fatal("expected case-insensitive gateway match")
	}
	if isMaaSGateway(gateways, "maas-gateway", "other-ns") {
		t.Fatal("did not expect namespace mismatch to match")
	}
}
