package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"unicode/utf8"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/autorag-library/bff/internal/constants"
	"github.com/opendatahub-io/autorag-library/bff/internal/integrations"
	maas "github.com/opendatahub-io/autorag-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/autorag-library/bff/internal/models"
	"github.com/opendatahub-io/autorag-library/bff/internal/repositories"
	kubernetes "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
)

type maasRepository interface {
	GetMaaSModels(ctx context.Context, namespace, secretName string) (*models.MaaSModelsData, error)
	ListSubscriptions(ctx context.Context, namespace string) ([]models.MaaSSubscription, error)
	GetMaaSModelsForSubscription(ctx context.Context, namespace, subscriptionName string) (*models.MaaSModelsData, error)
}

type MaaSHandler struct {
	logger *slog.Logger
	repo   maasRepository
}

type MaaSModelsEnvelope Envelope[*models.MaaSModelsData, None]
type MaaSSubscriptionsEnvelope Envelope[*models.MaaSSubscriptionsData, None]

func (h *MaaSHandler) MaaSModelsHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()
	namespace, ok := ctx.Value(constants.NamespaceHeaderParameterKey).(string)
	if !ok || namespace == "" {
		badRequestResponse(h.logger, w, r, "missing namespace in context - ensure AttachNamespace middleware is used first")
		return
	}

	query, queryErr := url.ParseQuery(r.URL.RawQuery)
	if queryErr != nil {
		badRequestResponse(h.logger, w, r, fmt.Sprintf("invalid query parameters: %v", queryErr))
		return
	}
	_, hasSecretName := query["secretName"]
	_, hasSubscription := query["subscription"]
	if hasSecretName == hasSubscription {
		badRequestResponse(h.logger, w, r, "provide exactly one of query parameters: secretName or subscription")
		return
	}

	var (
		data             *models.MaaSModelsData
		err              error
		subscriptionName string
	)
	if hasSubscription {
		subscriptionName = strings.TrimSpace(query.Get("subscription"))
		if subscriptionName == "" {
			badRequestResponse(h.logger, w, r, "subscription must contain a non-whitespace value")
			return
		}
		if utf8.RuneCountInString(subscriptionName) > 253 {
			badRequestResponse(h.logger, w, r, "subscription must be at most 253 characters")
			return
		}
		data, err = h.repo.GetMaaSModelsForSubscription(ctx, namespace, subscriptionName)
	} else {
		secretName := query.Get("secretName")
		if secretName == "" {
			badRequestResponse(h.logger, w, r, "secretName must contain a non-empty value")
			return
		}
		if err := kubernetes.ValidateResourceName("secretName", secretName); err != nil {
			badRequestResponse(h.logger, w, r, "invalid secretName: must be a valid DNS-1123 subdomain (lowercase alphanumeric, '-', or '.', start/end with alphanumeric, max 253 chars)")
			return
		}
		data, err = h.repo.GetMaaSModels(ctx, namespace, secretName)
	}
	if err != nil {
		h.handleMaaSError(w, r, err)
		return
	}
	if err := writeJSON(w, http.StatusOK, MaaSModelsEnvelope{Data: data}, nil); err != nil {
		serverErrorResponse(h.logger, w, r, err)
	}
}

func (h *MaaSHandler) MaaSSubscriptionsHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	namespace, ok := r.Context().Value(constants.NamespaceHeaderParameterKey).(string)
	if !ok || namespace == "" {
		badRequestResponse(h.logger, w, r, "missing namespace in context - ensure AttachNamespace middleware is used first")
		return
	}

	subscriptions, err := h.repo.ListSubscriptions(r.Context(), namespace)
	if err != nil {
		h.handleMaaSError(w, r, err)
		return
	}
	if err := writeJSON(w, http.StatusOK, MaaSSubscriptionsEnvelope{
		Data: &models.MaaSSubscriptionsData{Subscriptions: subscriptions},
	}, nil); err != nil {
		serverErrorResponse(h.logger, w, r, err)
	}
}

func (h *MaaSHandler) handleMaaSError(w http.ResponseWriter, r *http.Request, err error) {
	if mapMaaSBFFError(h.logger, w, r, err) {
		return
	}
	switch {
	case errors.Is(err, repositories.ErrMaaSSubscriptionNotFound):
		notFoundResponseWithMessage(h.logger, w, r, err.Error())
	case errors.Is(err, repositories.ErrMaaSGeneratedSecretManual):
		badRequestResponse(h.logger, w, r, err.Error())
	case errors.Is(err, repositories.ErrMaaSSecretCollision):
		conflictResponse(h.logger, w, r, err.Error())
	case errors.Is(err, kubernetes.ErrConflict):
		conflictResponse(h.logger, w, r, err.Error())
	case errors.Is(err, repositories.ErrMaaSSubscriptionUnavailable):
		serviceUnavailableResponse(h.logger, w, r, err)
	case errors.Is(err, repositories.ErrMaaSLifecycleRecoveryPending):
		serviceUnavailableResponseWithMessage(
			h.logger,
			w,
			r,
			err,
			"MaaS subscription access is recovering; retry the request",
		)
	case errors.Is(err, kubernetes.ErrNotFound):
		notFoundResponseWithMessage(h.logger, w, r, err.Error())
	case errors.Is(err, kubernetes.ErrForbidden):
		forbiddenResponse(h.logger, w, r, err.Error())
	case errors.Is(err, kubernetes.ErrUnauthorized):
		unauthorizedResponse(h.logger, w, r, err.Error())
	case errors.Is(err, kubernetes.ErrInvalid), errors.Is(err, kubernetes.ErrBadRequest), errors.Is(err, repositories.ErrMaaSCredentialValidation):
		badRequestResponse(h.logger, w, r, err.Error())
	default:
		var maaSErr *maas.MaaSError
		if !errors.As(err, &maaSErr) {
			serverErrorResponse(h.logger, w, r, err)
			return
		}
		h.handleMaaSClientError(w, r, maaSErr)
	}
}

func mapMaaSBFFError(logger *slog.Logger, w http.ResponseWriter, r *http.Request, err error) bool {
	if errors.Is(err, maas.ErrMaaSBFFTokenUnavailable) {
		unauthorizedResponse(logger, w, r, "subscription automation requires an authenticated user token")
		return true
	}
	if errors.Is(err, maas.ErrMaaSBFFInvalidResponse) {
		errorResponse(logger, w, r, &integrations.HTTPError{
			StatusCode: http.StatusBadGateway,
			ErrorResponse: integrations.ErrorResponse{
				Code:    "bad_gateway",
				Message: "MaaS is temporarily unavailable",
			},
		})
		return true
	}
	if errors.Is(err, maas.ErrMaaSBFFUnavailable) {
		errorResponse(logger, w, r, &integrations.HTTPError{
			StatusCode: http.StatusBadGateway,
			ErrorResponse: integrations.ErrorResponse{
				Code:    "bad_gateway",
				Message: "MaaS is temporarily unavailable",
			},
		})
		return true
	}
	var bffErr *maas.MaaSBFFError
	if !errors.As(err, &bffErr) {
		return false
	}
	badGateway := func() {
		errorResponse(logger, w, r, &integrations.HTTPError{
			StatusCode: http.StatusBadGateway,
			ErrorResponse: integrations.ErrorResponse{
				Code:    "bad_gateway",
				Message: "MaaS is temporarily unavailable",
			},
		})
	}
	switch bffErr.StatusCode {
	case http.StatusUnauthorized:
		unauthorizedResponse(logger, w, r, bffErr.Message)
	case http.StatusForbidden:
		forbiddenResponse(logger, w, r, bffErr.Message)
	case http.StatusNotFound:
		notFoundResponseWithMessage(logger, w, r, bffErr.Message)
	case http.StatusBadGateway, http.StatusTooManyRequests, http.StatusInternalServerError:
		badGateway()
	case http.StatusGatewayTimeout, http.StatusServiceUnavailable:
		serviceUnavailableResponse(logger, w, r, bffErr)
	default:
		// Unknown upstream 5xx and non-HTTP-class statuses are upstream failures,
		// not client input errors. The explicit 429 case above retains its
		// existing transient-upstream mapping.
		if bffErr.StatusCode >= http.StatusInternalServerError || bffErr.StatusCode < http.StatusBadRequest {
			badGateway()
		} else {
			badRequestResponse(logger, w, r, bffErr.Message)
		}
	}
	return true
}

func (h *MaaSHandler) handleMaaSClientError(w http.ResponseWriter, r *http.Request, err *maas.MaaSError) {
	statusCode := err.StatusCode
	if statusCode == 0 {
		statusCode = http.StatusInternalServerError
	}
	if statusCode >= http.StatusInternalServerError {
		logError(h.logger, r, err)
	}

	message := "The server encountered a problem and could not process your request"
	code := "internal_server_error"
	switch statusCode {
	case http.StatusBadRequest:
		code, message = "bad_request", err.Message
	case http.StatusUnauthorized:
		code, message = "unauthorized", err.Message
	case http.StatusForbidden:
		code, message = "forbidden", err.Message
	case http.StatusNotFound:
		code, message = "not_found", err.Message
	case http.StatusBadGateway:
		code = "bad_gateway"
	case http.StatusServiceUnavailable:
		code = "service_unavailable"
	default:
		if statusCode < http.StatusInternalServerError {
			code = "maas_error"
			message = fmt.Sprintf("MaaS client error (HTTP %d)", statusCode)
		}
	}

	errorResponse(h.logger, w, r, &integrations.HTTPError{
		StatusCode: statusCode,
		ErrorResponse: integrations.ErrorResponse{
			Code:    code,
			Message: message,
		},
	})
}
