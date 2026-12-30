package api

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/stretchr/testify/assert"

	"github.com/opendatahub-io/gen-ai/internal/constants"
	"github.com/opendatahub-io/gen-ai/internal/integrations/bffclient/bffmocks"
)

func TestAttachBFFMaaSClientTenantHeader(t *testing.T) {
	tests := []struct {
		name           string
		path           string
		tenantHeaders  []string
		wantStatus     int
		wantForwarded  bool
		forwardedValue string
	}{
		{
			name:           "forwards a valid tenant for a mixed source request",
			path:           "/api/v1/aaa/models?sources=namespace,maas",
			tenantHeaders:  []string{" tenant-a "},
			wantStatus:     http.StatusOK,
			wantForwarded:  true,
			forwardedValue: "tenant-a",
		},
		{
			name:          "does not forward a tenant when MaaS is not requested",
			path:          "/api/v1/aaa/models?sources=namespace",
			tenantHeaders: []string{"tenant-a"},
			wantStatus:    http.StatusOK,
		},
		{
			name:          "does not forward a tenant on another MaaS route",
			path:          constants.MaaSModelsPath,
			tenantHeaders: []string{"tenant-a"},
			wantStatus:    http.StatusOK,
		},
		{
			name:          "rejects duplicate tenant values",
			path:          "/api/v1/aaa/models?sources=maas",
			tenantHeaders: []string{"tenant-a", "tenant-b"},
			wantStatus:    http.StatusBadRequest,
		},
		{
			name:          "rejects an empty tenant value",
			path:          "/api/v1/aaa/models?sources=maas",
			tenantHeaders: []string{""},
			wantStatus:    http.StatusBadRequest,
		},
		{
			name:          "rejects a tenant with invalid characters",
			path:          "/api/v1/aaa/models?sources=maas",
			tenantHeaders: []string{"tenant_a!"},
			wantStatus:    http.StatusBadRequest,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			factory := &CapturingBFFClientFactory{inner: bffmocks.NewMockClientFactory(slog.Default())}
			app := App{bffClientFactory: factory}
			request := httptest.NewRequest(http.MethodGet, test.path, nil)
			for _, value := range test.tenantHeaders {
				request.Header.Add(constants.MaaSTenantHeader, value)
			}
			recorder := httptest.NewRecorder()
			handlerCalled := false

			app.AttachBFFMaaSClient(func(w http.ResponseWriter, _ *http.Request, _ httprouter.Params) {
				handlerCalled = true
				w.WriteHeader(http.StatusOK)
			})(recorder, request, nil)

			assert.Equal(t, test.wantStatus, recorder.Code)
			assert.Equal(t, test.wantStatus == http.StatusOK, handlerCalled)
			if test.wantForwarded {
				assert.Equal(t, test.forwardedValue, factory.CapturedHeaders[constants.MaaSTenantHeader])
			} else {
				assert.NotContains(t, factory.CapturedHeaders, constants.MaaSTenantHeader)
			}
			if handlerCalled {
				assert.Equal(t, "true", factory.CapturedHeaders[constants.MaaSReturnAllModelsHeader])
			}
		})
	}
}
