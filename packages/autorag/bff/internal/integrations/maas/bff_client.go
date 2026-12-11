package maas

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/opendatahub-io/autorag-library/bff/internal/models"
	corek8s "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
)

const (
	defaultMaaSBFFMaxBody = 2 << 20
)

var (
	ErrMaaSBFFTokenUnavailable = errors.New("MaaS BFF user token unavailable")
	ErrMaaSBFFInvalidResponse  = errors.New("invalid MaaS BFF response")
	ErrMaaSBFFUnavailable      = errors.New("MaaS BFF unavailable")
)

type MaaSBFFClientInterface interface {
	ListSubscriptions(context.Context) ([]models.MaaSSubscription, error)
	ListModels(context.Context) ([]models.MaaSNativeModel, error)
	CreateAPIKey(context.Context, models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error)
	SearchAPIKeys(context.Context, models.MaaSAPIKeySearchRequest) (models.MaaSAPIKeySearchResult, error)
}

type MaaSBFFClientConfig struct {
	ServiceName string
	ServicePort int
	Namespace   string
	PathPrefix  string
	TLSEnabled  bool
	// DevOverrideURL takes precedence over Kubernetes service discovery for
	// local development. Production configuration rejects this override.
	DevOverrideURL     string
	InsecureSkipVerify bool
	AuthTokenHeader    string
	AuthTokenPrefix    string
	RootCAs            *x509.CertPool
	RootCAPool         func() *x509.CertPool
	HTTPClient         interface {
		Do(*http.Request) (*http.Response, error)
	}
	WrapTransport func(http.RoundTripper) http.RoundTripper
}

type MaaSBFFClient struct {
	httpClient interface {
		Do(*http.Request) (*http.Response, error)
	}
	baseURL         string
	authTokenHeader string
	authTokenPrefix string
}

type MaaSBFFError struct {
	StatusCode int
	Message    string
}

func (e *MaaSBFFError) Error() string {
	if e.Message == "" {
		return fmt.Sprintf("MaaS BFF returned HTTP %d", e.StatusCode)
	}
	return e.Message
}

func NewMaaSBFFClient(cfg MaaSBFFClientConfig) *MaaSBFFClient {
	serviceName := cfg.ServiceName
	if serviceName == "" {
		serviceName = "odh-dashboard-maas-ui"
	}
	servicePort := cfg.ServicePort
	if servicePort == 0 {
		servicePort = 8243
	}
	namespace := cfg.Namespace
	if namespace == "" {
		namespace = "opendatahub"
	}
	pathPrefix := strings.TrimSuffix(cfg.PathPrefix, "/")
	if pathPrefix == "" {
		pathPrefix = defaultMaaSBFFPathPrefix
	}
	baseURL := strings.TrimRight(strings.TrimSpace(cfg.DevOverrideURL), "/")
	if baseURL == "" {
		scheme := "http"
		if cfg.TLSEnabled {
			scheme = "https"
		}
		baseURL = (&url.URL{
			Scheme: scheme,
			Host:   net.JoinHostPort(fmt.Sprintf("%s.%s.svc.cluster.local", serviceName, namespace), strconv.Itoa(servicePort)),
			Path:   pathPrefix,
		}).String()
	}

	client := cfg.HTTPClient
	if client == nil {
		tlsConfig := &tls.Config{
			MinVersion:         tls.VersionTLS12,
			RootCAs:            cfg.RootCAs,
			InsecureSkipVerify: cfg.InsecureSkipVerify, // #nosec G402 -- validated as development-only by EnvConfig.
		}
		baseTransport := &http.Transport{TLSClientConfig: tlsConfig}
		if cfg.RootCAPool != nil {
			baseTransport.DialTLSContext = dynamicTLSDialContext((&net.Dialer{}).DialContext, tlsConfig, cfg.RootCAPool)
		}
		var transport http.RoundTripper = baseTransport
		if cfg.WrapTransport != nil {
			transport = cfg.WrapTransport(transport)
		}
		client = &http.Client{
			Transport: transport,
			Timeout:   30 * time.Second,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
				return http.ErrUseLastResponse
			},
		}
	}

	authHeader := cfg.AuthTokenHeader
	if authHeader == "" {
		authHeader = "x-forwarded-access-token"
	}

	return &MaaSBFFClient{
		httpClient:      client,
		baseURL:         strings.TrimSuffix(baseURL, "/"),
		authTokenHeader: authHeader,
		authTokenPrefix: cfg.AuthTokenPrefix,
	}
}

func (c *MaaSBFFClient) ListSubscriptions(ctx context.Context) ([]models.MaaSSubscription, error) {
	var response struct {
		Data *[]struct {
			Name              string `json:"subscription_id_header"`
			DisplayName       string `json:"display_name"`
			Description       string `json:"subscription_description"`
			Priority          *int32 `json:"priority"`
			InferencePriority *int32 `json:"inference_priority"`
		} `json:"data"`
	}
	if err := c.doJSON(ctx, http.MethodGet, "/subscriptions", nil, nil, &response); err != nil {
		return nil, err
	}
	if response.Data == nil {
		return nil, fmt.Errorf("%w: subscriptions data is missing", ErrMaaSBFFInvalidResponse)
	}

	result := make([]models.MaaSSubscription, 0, len(*response.Data))
	for _, item := range *response.Data {
		if strings.TrimSpace(item.Name) == "" {
			continue
		}
		priority := int32(0)
		if item.Priority != nil {
			priority = *item.Priority
		} else if item.InferencePriority != nil {
			priority = *item.InferencePriority
		}
		result = append(result, models.MaaSSubscription{
			Name:        strings.TrimSpace(item.Name),
			DisplayName: firstNonEmpty(item.DisplayName, item.Name),
			Description: item.Description,
			Priority:    priority,
		})
	}
	return result, nil
}

func (c *MaaSBFFClient) ListModels(ctx context.Context) ([]models.MaaSNativeModel, error) {
	var response struct {
		Data *struct {
			Data *[]models.MaaSNativeModel `json:"data"`
		} `json:"data"`
	}
	headers := http.Header{"X-MaaS-Return-All-Models": []string{"true"}}
	if err := c.doJSON(ctx, http.MethodGet, "/models", nil, headers, &response); err != nil {
		return nil, err
	}
	if response.Data == nil || response.Data.Data == nil {
		return nil, fmt.Errorf("%w: models data is missing", ErrMaaSBFFInvalidResponse)
	}
	return *response.Data.Data, nil
}

func (c *MaaSBFFClient) CreateAPIKey(
	ctx context.Context,
	request models.MaaSAPIKeyCreateRequest,
) (models.MaaSAPIKeyCreateResponse, error) {
	var response struct {
		Data models.MaaSAPIKeyCreateResponse `json:"data"`
	}
	if err := c.doJSON(ctx, http.MethodPost, "/api-keys", struct {
		Data models.MaaSAPIKeyCreateRequest `json:"data"`
	}{Data: request}, nil, &response); err != nil {
		return models.MaaSAPIKeyCreateResponse{}, err
	}
	if strings.TrimSpace(response.Data.Key) == "" || strings.TrimSpace(response.Data.ID) == "" {
		return models.MaaSAPIKeyCreateResponse{}, ErrMaaSBFFInvalidResponse
	}
	return response.Data, nil
}

func (c *MaaSBFFClient) SearchAPIKeys(
	ctx context.Context,
	request models.MaaSAPIKeySearchRequest,
) (models.MaaSAPIKeySearchResult, error) {
	var response struct {
		Data *struct {
			Data    *[]models.MaaSAPIKeyMetadata `json:"data"`
			HasMore bool                         `json:"has_more"`
		} `json:"data"`
	}
	if err := c.doJSON(ctx, http.MethodPost, "/api-keys/search", struct {
		Data models.MaaSAPIKeySearchRequest `json:"data"`
	}{Data: request}, nil, &response); err != nil {
		return models.MaaSAPIKeySearchResult{}, err
	}
	if response.Data == nil || response.Data.Data == nil {
		return models.MaaSAPIKeySearchResult{}, fmt.Errorf(
			"%w: API-key search data is missing",
			ErrMaaSBFFInvalidResponse,
		)
	}
	return models.MaaSAPIKeySearchResult{
		Keys:    *response.Data.Data,
		HasMore: response.Data.HasMore,
	}, nil
}

func (c *MaaSBFFClient) doJSON(
	ctx context.Context,
	method string,
	path string,
	body interface{},
	headers http.Header,
	response interface{},
) error {
	identity, err := corek8s.IdentityFromContext(ctx)
	if err != nil || identity.Token == "" {
		return ErrMaaSBFFTokenUnavailable
	}

	var reader io.Reader
	if body != nil {
		payload, marshalErr := json.Marshal(body)
		if marshalErr != nil {
			return fmt.Errorf("%w: encode request", ErrMaaSBFFInvalidResponse)
		}
		reader = bytes.NewReader(payload)
	}
	request, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, reader)
	if err != nil {
		return fmt.Errorf("%w: create request", ErrMaaSBFFInvalidResponse)
	}
	request.Header.Set("Accept", "application/json")
	if body != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	for key, values := range headers {
		for _, value := range values {
			request.Header.Add(key, value)
		}
	}
	request.Header.Set(c.authTokenHeader, c.authTokenPrefix+identity.Token)

	httpResponse, err := c.httpClient.Do(request)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrMaaSBFFUnavailable, err)
	}
	defer httpResponse.Body.Close()

	if httpResponse.StatusCode < http.StatusOK || httpResponse.StatusCode >= http.StatusMultipleChoices {
		// Preserve the upstream status even when an error body is oversized or
		// cannot be read; callers use the status to distinguish definitive
		// rejection from an ambiguous key-creation outcome.
		return &MaaSBFFError{StatusCode: httpResponse.StatusCode, Message: safeMaaSBFFMessage(httpResponse.StatusCode)}
	}
	payload, err := io.ReadAll(io.LimitReader(httpResponse.Body, defaultMaaSBFFMaxBody+1))
	if err != nil {
		return fmt.Errorf("%w: read response", ErrMaaSBFFInvalidResponse)
	}
	if len(payload) > defaultMaaSBFFMaxBody {
		return fmt.Errorf("%w: response is too large", ErrMaaSBFFInvalidResponse)
	}
	if response == nil {
		return nil
	}
	if len(payload) == 0 {
		return fmt.Errorf("%w: response body is empty", ErrMaaSBFFInvalidResponse)
	}
	if err := json.Unmarshal(payload, response); err != nil {
		return fmt.Errorf("%w: decode response", ErrMaaSBFFInvalidResponse)
	}
	return nil
}

func safeMaaSBFFMessage(statusCode int) string {
	switch statusCode {
	case http.StatusUnauthorized:
		return "MaaS subscription access requires an authenticated user token"
	case http.StatusForbidden:
		return "The user is not permitted to access MaaS subscriptions"
	case http.StatusBadGateway, http.StatusServiceUnavailable:
		return "MaaS is temporarily unavailable"
	default:
		return fmt.Sprintf("MaaS BFF returned HTTP %d", statusCode)
	}
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}
