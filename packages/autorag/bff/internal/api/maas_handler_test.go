package api

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/autorag-library/bff/internal/constants"
	maas "github.com/opendatahub-io/autorag-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/autorag-library/bff/internal/models"
	"github.com/opendatahub-io/autorag-library/bff/internal/repositories"
	kubernetes "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
)

type mockMaaSRepo struct{ mock.Mock }

func (m *mockMaaSRepo) GetMaaSModels(ctx context.Context, namespace, secretName string) (*models.MaaSModelsData, error) {
	args := m.Called(ctx, namespace, secretName)
	if args.Get(0) == nil {
		return nil, args.Error(1)
	}
	return args.Get(0).(*models.MaaSModelsData), args.Error(1)
}

func (m *mockMaaSRepo) ListSubscriptions(ctx context.Context, namespace string) ([]models.MaaSSubscription, error) {
	args := m.Called(ctx, namespace)
	if args.Get(0) == nil {
		return nil, args.Error(1)
	}
	return args.Get(0).([]models.MaaSSubscription), args.Error(1)
}

func (m *mockMaaSRepo) GetMaaSModelsForSubscription(ctx context.Context, namespace, subscriptionName string) (*models.MaaSModelsData, error) {
	args := m.Called(ctx, namespace, subscriptionName)
	if args.Get(0) == nil {
		return nil, args.Error(1)
	}
	return args.Get(0).(*models.MaaSModelsData), args.Error(1)
}

func TestMaaSModelsHandler(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	repo := new(mockMaaSRepo)
	handler := &MaaSHandler{logger: logger, repo: repo}

	t.Run("success", func(t *testing.T) {
		repo.On("GetMaaSModels", mock.Anything, "ns", "maas").Return(&models.MaaSModelsData{
			Models: []models.MaaSModel{{ID: "model-a", Ready: true}},
		}, nil).Once()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/maas/models?secretName=maas", nil)
		req = req.WithContext(context.WithValue(req.Context(), constants.NamespaceHeaderParameterKey, "ns"))
		rr := httptest.NewRecorder()
		handler.MaaSModelsHandler(rr, req, httprouter.Params{})
		assert.Equal(t, http.StatusOK, rr.Code)
		assert.Contains(t, rr.Body.String(), `"id": "model-a"`)
		repo.AssertExpectations(t)
	})

	t.Run("missing secret name", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/maas/models", nil)
		req = req.WithContext(context.WithValue(req.Context(), constants.NamespaceHeaderParameterKey, "ns"))
		rr := httptest.NewRecorder()
		handler.MaaSModelsHandler(rr, req, httprouter.Params{})
		assert.Equal(t, http.StatusBadRequest, rr.Code)
	})

	t.Run("missing credentials maps to bad request", func(t *testing.T) {
		repo.On("GetMaaSModels", mock.Anything, "ns", "missing").Return(nil, repositories.ErrMaaSCredentialValidation).Once()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/maas/models?secretName=missing", nil)
		req = req.WithContext(context.WithValue(req.Context(), constants.NamespaceHeaderParameterKey, "ns"))
		rr := httptest.NewRecorder()
		handler.MaaSModelsHandler(rr, req, httprouter.Params{})
		assert.Equal(t, http.StatusBadRequest, rr.Code)
		repo.AssertExpectations(t)
	})

	t.Run("upstream unavailable maps to service unavailable", func(t *testing.T) {
		repo.On("GetMaaSModels", mock.Anything, "ns", "unavailable").Return(nil, maas.NewMaaSError(maas.ErrCodeServerUnavailable, "unavailable", http.StatusServiceUnavailable)).Once()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/maas/models?secretName=unavailable", nil)
		req = req.WithContext(context.WithValue(req.Context(), constants.NamespaceHeaderParameterKey, "ns"))
		rr := httptest.NewRecorder()
		handler.MaaSModelsHandler(rr, req, httprouter.Params{})
		assert.Equal(t, http.StatusServiceUnavailable, rr.Code)
		repo.AssertExpectations(t)
	})

	t.Run("remote HTTP URL validation maps to bad request", func(t *testing.T) {
		repo.On("GetMaaSModels", mock.Anything, "ns", "remote-http").Return(nil, maas.NewMaaSError(
			maas.ErrCodeInvalidRequest,
			"MaaS base URL must use HTTPS for non-local endpoints",
			http.StatusBadRequest,
		)).Once()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/maas/models?secretName=remote-http", nil)
		req = req.WithContext(context.WithValue(req.Context(), constants.NamespaceHeaderParameterKey, "ns"))
		rr := httptest.NewRecorder()
		handler.MaaSModelsHandler(rr, req, httprouter.Params{})
		assert.Equal(t, http.StatusBadRequest, rr.Code)
		assert.Contains(t, rr.Body.String(), "must use HTTPS")
		repo.AssertExpectations(t)
	})

}

func TestMaaSSubscriptionHandlers(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	repo := new(mockMaaSRepo)
	handler := &MaaSHandler{logger: logger, repo: repo}

	repo.On("ListSubscriptions", mock.Anything, "ns").Return([]models.MaaSSubscription{
		{Name: "subscription", DisplayName: "Subscription", Priority: 10, SecretName: "generated-secret"},
	}, nil).Once()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/maas/subscriptions", nil)
	req = req.WithContext(context.WithValue(req.Context(), constants.NamespaceHeaderParameterKey, "ns"))
	rr := httptest.NewRecorder()
	handler.MaaSSubscriptionsHandler(rr, req, httprouter.Params{})
	assert.Equal(t, http.StatusOK, rr.Code)
	assert.Contains(t, rr.Body.String(), `"secret_name": "generated-secret"`)
	repo.AssertExpectations(t)
}

func TestMaaSModelsHandlerSubscriptionSource(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	repo := new(mockMaaSRepo)
	handler := &MaaSHandler{logger: logger, repo: repo}
	repo.On("GetMaaSModelsForSubscription", mock.Anything, "ns", "subscription").Return(&models.MaaSModelsData{
		Models: []models.MaaSModel{{ID: "model-a", Ready: false}},
	}, nil).Once()

	req := httptest.NewRequest(http.MethodGet, "/api/v1/maas/models?subscription=subscription", nil)
	req = req.WithContext(context.WithValue(req.Context(), constants.NamespaceHeaderParameterKey, "ns"))
	rr := httptest.NewRecorder()
	handler.MaaSModelsHandler(rr, req, httprouter.Params{})
	assert.Equal(t, http.StatusOK, rr.Code)
	assert.Contains(t, rr.Body.String(), `"ready": false`)
	repo.AssertExpectations(t)
}

func TestMaaSModelsHandlerRejectsBothSources(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	handler := &MaaSHandler{logger: logger, repo: new(mockMaaSRepo)}
	req := httptest.NewRequest(
		http.MethodGet,
		"/api/v1/maas/models?secretName=manual&subscription=subscription",
		nil,
	)
	req = req.WithContext(context.WithValue(req.Context(), constants.NamespaceHeaderParameterKey, "ns"))
	rr := httptest.NewRecorder()
	handler.MaaSModelsHandler(rr, req, httprouter.Params{})
	assert.Equal(t, http.StatusBadRequest, rr.Code)
}

func TestMaaSModelsHandlerRejectsBlankOrMixedSourceSelectors(t *testing.T) {
	tests := []struct {
		name string
		path string
	}{
		{name: "blank subscription", path: "/api/v1/maas/models?subscription=%20"},
		{name: "blank subscription alongside manual Secret", path: "/api/v1/maas/models?secretName=manual&subscription=%20"},
		{name: "blank manual Secret", path: "/api/v1/maas/models?secretName="},
		{name: "malformed query", path: "/api/v1/maas/models?subscription=%zz"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			handler := &MaaSHandler{
				logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
				repo:   new(mockMaaSRepo),
			}
			req := httptest.NewRequest(http.MethodGet, test.path, nil)
			req = req.WithContext(context.WithValue(req.Context(), constants.NamespaceHeaderParameterKey, "ns"))
			rr := httptest.NewRecorder()

			handler.MaaSModelsHandler(rr, req, httprouter.Params{})

			assert.Equal(t, http.StatusBadRequest, rr.Code)
		})
	}
}

func TestMaaSModelsHandlerRejectsGeneratedSecretManualSource(t *testing.T) {
	repo := new(mockMaaSRepo)
	repo.On("GetMaaSModels", mock.Anything, "ns", "generated").Return(
		nil,
		repositories.ErrMaaSGeneratedSecretManual,
	).Once()
	handler := &MaaSHandler{
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		repo:   repo,
	}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/maas/models?secretName=generated", nil)
	req = req.WithContext(context.WithValue(req.Context(), constants.NamespaceHeaderParameterKey, "ns"))
	rr := httptest.NewRecorder()

	handler.MaaSModelsHandler(rr, req, httprouter.Params{})

	assert.Equal(t, http.StatusBadRequest, rr.Code)
	repo.AssertExpectations(t)
}

func TestMaaSModelsHandlerCountsSubscriptionCharacters(t *testing.T) {
	subscription := strings.Repeat("é", 253)
	repo := new(mockMaaSRepo)
	repo.On("GetMaaSModelsForSubscription", mock.Anything, "ns", subscription).Return(&models.MaaSModelsData{}, nil).Once()
	handler := &MaaSHandler{
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		repo:   repo,
	}
	values := url.Values{"subscription": []string{subscription}}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/maas/models?"+values.Encode(), nil)
	req = req.WithContext(context.WithValue(req.Context(), constants.NamespaceHeaderParameterKey, "ns"))
	rr := httptest.NewRecorder()
	handler.MaaSModelsHandler(rr, req, httprouter.Params{})
	assert.Equal(t, http.StatusOK, rr.Code)
	repo.AssertExpectations(t)

	tooLong := strings.Repeat("é", 254)
	tooLongValues := url.Values{"subscription": []string{tooLong}}
	req = httptest.NewRequest(http.MethodGet, "/api/v1/maas/models?"+tooLongValues.Encode(), nil)
	req = req.WithContext(context.WithValue(req.Context(), constants.NamespaceHeaderParameterKey, "ns"))
	rr = httptest.NewRecorder()
	handler = &MaaSHandler{
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		repo:   new(mockMaaSRepo),
	}
	handler.MaaSModelsHandler(rr, req, httprouter.Params{})
	assert.Equal(t, http.StatusBadRequest, rr.Code)
}

func TestMaaSModelsHandlerMapsSubscriptionErrors(t *testing.T) {
	tests := []struct {
		name       string
		err        error
		wantStatus int
	}{
		{name: "missing token", err: maas.ErrMaaSBFFTokenUnavailable, wantStatus: http.StatusUnauthorized},
		{name: "forbidden", err: kubernetes.ErrForbidden, wantStatus: http.StatusForbidden},
		{name: "invalid upstream response", err: maas.ErrMaaSBFFInvalidResponse, wantStatus: http.StatusBadGateway},
		{name: "upstream transport failure", err: maas.ErrMaaSBFFUnavailable, wantStatus: http.StatusBadGateway},
		{name: "upstream internal error", err: &maas.MaaSBFFError{StatusCode: http.StatusInternalServerError}, wantStatus: http.StatusBadGateway},
		{name: "unlisted upstream server error", err: &maas.MaaSBFFError{StatusCode: http.StatusInsufficientStorage}, wantStatus: http.StatusBadGateway},
		{name: "upstream rate limit", err: &maas.MaaSBFFError{StatusCode: http.StatusTooManyRequests}, wantStatus: http.StatusBadGateway},
		{name: "upstream gateway timeout", err: &maas.MaaSBFFError{StatusCode: http.StatusGatewayTimeout}, wantStatus: http.StatusServiceUnavailable},
		{name: "upstream not found", err: &maas.MaaSBFFError{StatusCode: http.StatusNotFound}, wantStatus: http.StatusNotFound},
		{name: "subscription service unavailable", err: repositories.ErrMaaSSubscriptionUnavailable, wantStatus: http.StatusServiceUnavailable},
		{name: "lifecycle recovery pending", err: repositories.ErrMaaSLifecycleRecoveryPending, wantStatus: http.StatusServiceUnavailable},
		{name: "unknown subscription", err: repositories.ErrMaaSSubscriptionNotFound, wantStatus: http.StatusNotFound},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			repo := new(mockMaaSRepo)
			handler := &MaaSHandler{
				logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
				repo:   repo,
			}
			repo.On(
				"GetMaaSModelsForSubscription",
				mock.Anything,
				"ns",
				"subscription",
			).Return(nil, test.err).Once()
			req := httptest.NewRequest(http.MethodGet, "/api/v1/maas/models?subscription=subscription", nil)
			req = req.WithContext(context.WithValue(req.Context(), constants.NamespaceHeaderParameterKey, "ns"))
			rr := httptest.NewRecorder()

			handler.MaaSModelsHandler(rr, req, httprouter.Params{})

			assert.Equal(t, test.wantStatus, rr.Code)
			repo.AssertExpectations(t)
		})
	}
}
