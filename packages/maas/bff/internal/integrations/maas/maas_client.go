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
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"sync"
	"time"

	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

// ErrMaasApiNotConfigured is returned when the client has no base URL yet
// (for example while waiting for maas-api discovery).
var ErrMaasApiNotConfigured = errors.New("maas-api is not available")

type MaasClient struct {
	httpClient      *http.Client
	logger          *slog.Logger
	maxResponseSize int64

	mu     sync.RWMutex
	prefix *url.URL // nil until SetBaseURL / NewMaasClient with a non-empty URL
}

type maasClientOptions struct {
	rootCAs            *x509.CertPool
	insecureSkipVerify bool
}

type MaasClientOption func(*maasClientOptions)

func WithTLS(rootCAs *x509.CertPool, insecureSkipVerify bool) MaasClientOption {
	return func(options *maasClientOptions) {
		options.rootCAs = rootCAs
		options.insecureSkipVerify = insecureSkipVerify
	}
}

type MaasApiError struct {
	Error json.RawMessage `json:"error"`
}

func (e MaasApiError) message() string {
	var plain string
	if json.Unmarshal(e.Error, &plain) == nil {
		return plain
	}
	var structured struct {
		Message string `json:"message"`
	}
	if json.Unmarshal(e.Error, &structured) == nil {
		return structured.Message
	}
	return ""
}

type MaasUpstreamError struct {
	StatusCode int
	Message    string
}

func (e *MaasUpstreamError) Error() string {
	return e.Message
}

// NewMaasClient creates a MaaS API client. An empty baseURL is allowed so the BFF
// can start before maas-api is discoverable; call SetBaseURL once the URL is known.
func NewMaasClient(logger *slog.Logger, baseURL string, clientOptions ...MaasClientOption) (*MaasClient, error) {
	var proxyFromEnv func(*http.Request) (*url.URL, error)
	if os.Getenv("E2E_USE_PROXY_FROM_ENV") == "true" {
		proxyFromEnv = http.ProxyFromEnvironment
	}
	options := maasClientOptions{}
	for _, clientOption := range clientOptions {
		clientOption(&options)
	}
	client := &MaasClient{
		httpClient: &http.Client{
			Timeout: 10 * time.Second,
			Transport: &http.Transport{
				Proxy: proxyFromEnv,
				TLSClientConfig: &tls.Config{
					RootCAs:            options.rootCAs,
					InsecureSkipVerify: options.insecureSkipVerify,
				},
			},
		},
		logger:          logger,
		maxResponseSize: 2 << 20, // 2MB
	}
	if baseURL == "" {
		return client, nil
	}
	if err := client.SetBaseURL(baseURL); err != nil {
		return nil, err
	}
	return client, nil
}

// SetBaseURL configures (or reconfigures) the maas-api base URL used for requests.
func (c *MaasClient) SetBaseURL(baseURL string) error {
	if baseURL == "" {
		return fmt.Errorf("maas-api base URL must not be empty")
	}
	parsed, err := url.Parse(baseURL)
	if err != nil {
		return err
	}
	if parsed.Scheme == "" || parsed.Host == "" {
		return fmt.Errorf("maas-api base URL %q is missing scheme or host", baseURL)
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	c.prefix = parsed.JoinPath("v1")
	return nil
}

// CloneWithBaseURL returns a request-scoped client that shares the parent's
// HTTP transport but targets the supplied MaaS API base URL. An empty base URL
// returns the parent client so callers can preserve the default behavior.
func (c *MaasClient) CloneWithBaseURL(baseURL string) (*MaasClient, error) {
	if baseURL == "" {
		return c, nil
	}

	clone := &MaasClient{
		httpClient:      c.httpClient,
		logger:          c.logger,
		maxResponseSize: c.maxResponseSize,
	}
	if err := clone.SetBaseURL(baseURL); err != nil {
		return nil, err
	}
	return clone, nil
}

// Ready reports whether a base URL has been configured.
func (c *MaasClient) Ready() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.prefix != nil
}

func (c *MaasClient) endpoint(parts ...string) (*url.URL, error) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.prefix == nil {
		return nil, ErrMaasApiNotConfigured
	}
	return c.prefix.JoinPath(parts...), nil
}

func (c *MaasClient) GetAPIKeyConfig(ctx context.Context) (*models.APIKeyConfig, error) {
	endpoint, err := c.endpoint("api-keys", "config")
	if err != nil {
		return nil, err
	}

	var apiResponse models.APIKeyConfig
	err = c.sendRequest(ctx, "GET", endpoint, nil, &apiResponse, nil)
	if err != nil {
		return nil, err
	}

	return &apiResponse, nil
}

func (c *MaasClient) GetWhoAmI(ctx context.Context) (*models.MaaSWhoAmIUpstream, error) {
	endpoint, err := c.endpoint("me")
	if err != nil {
		return nil, err
	}

	var apiResponse models.MaaSWhoAmIUpstream
	err = c.sendRequest(ctx, "GET", endpoint, nil, &apiResponse, nil)
	if err != nil {
		return nil, err
	}

	return &apiResponse, nil
}

func (c *MaasClient) CreateAPIKey(ctx context.Context, request models.APIKeyCreateRequest) (*models.APIKeyCreateResponse, error) {
	jsonRequest, err := json.Marshal(request)
	if err != nil {
		return nil, err
	}

	endpoint, err := c.endpoint("api-keys")
	if err != nil {
		return nil, err
	}
	var apiResponse models.APIKeyCreateResponse
	err = c.sendRequest(ctx, "POST", endpoint, jsonRequest, &apiResponse, nil)
	if err != nil {
		return nil, err
	}

	return &apiResponse, nil
}

func (c *MaasClient) SearchAPIKeys(ctx context.Context, request models.APIKeySearchRequest) (*models.APIKeyListResponse, error) {
	jsonRequest, err := json.Marshal(request)
	if err != nil {
		return nil, err
	}

	endpoint, err := c.endpoint("api-keys", "search")
	if err != nil {
		return nil, err
	}
	var apiResponse models.APIKeyListResponse
	err = c.sendRequest(ctx, "POST", endpoint, jsonRequest, &apiResponse, nil)
	if err != nil {
		return nil, err
	}

	if apiResponse.Data == nil {
		apiResponse.Data = []models.APIKey{}
	}

	return &apiResponse, nil
}

func (c *MaasClient) GetAPIKey(ctx context.Context, id string) (*models.APIKey, error) {
	endpoint, err := c.endpoint("api-keys", id)
	if err != nil {
		return nil, err
	}

	var apiResponse models.APIKey
	err = c.sendRequest(ctx, "GET", endpoint, nil, &apiResponse, nil)

	if err != nil {
		return nil, err
	}

	return &apiResponse, nil
}

func (c *MaasClient) RevokeAPIKey(ctx context.Context, id string) (*models.APIKey, error) {
	endpoint, err := c.endpoint("api-keys", id)
	if err != nil {
		return nil, err
	}

	var apiResponse models.APIKey
	err = c.sendRequest(ctx, "DELETE", endpoint, nil, &apiResponse, nil)

	if err != nil {
		return nil, err
	}

	return &apiResponse, nil
}

func (c *MaasClient) BulkRevokeAPIKeys(ctx context.Context, request models.APIKeyBulkRevokeRequest) (*models.APIKeyBulkRevokeResponse, error) {
	jsonRequest, err := json.Marshal(request)
	if err != nil {
		return nil, err
	}

	endpoint, err := c.endpoint("api-keys", "bulk-revoke")
	if err != nil {
		return nil, err
	}
	var apiResponse models.APIKeyBulkRevokeResponse
	err = c.sendRequest(ctx, "POST", endpoint, jsonRequest, &apiResponse, nil)
	if err != nil {
		return nil, err
	}

	return &apiResponse, nil
}

func (c *MaasClient) ListModels(ctx context.Context, headers http.Header) ([]models.MaaSModel, error) {
	endpoint, err := c.endpoint("models")
	if err != nil {
		return nil, err
	}

	var apiResponse models.MaaSModelsResponse
	err = c.sendRequest(ctx, "GET", endpoint, nil, &apiResponse, headers)

	if err != nil {
		return nil, err
	}

	return apiResponse.Data, nil
}

func (c *MaasClient) ListSubscriptionsForApiKeys(ctx context.Context) ([]models.SubscriptionListItem, error) {
	endpoint, err := c.endpoint("subscriptions")
	if err != nil {
		return nil, err
	}

	var apiResponse []models.SubscriptionListItem
	err = c.sendRequest(ctx, "GET", endpoint, nil, &apiResponse, nil)

	if err != nil {
		return nil, err
	}

	for i := range apiResponse {
		if apiResponse[i].ModelRefs == nil {
			apiResponse[i].ModelRefs = []models.ModelRefInfo{}
		}
		for j := range apiResponse[i].ModelRefs {
			ref := &apiResponse[i].ModelRefs[j]
			switch {
			case ref.Unlimited:
				ref.TokenRateLimits = nil
			case ref.TokenRateLimits == nil:
				ref.TokenRateLimits = []models.TokenRateLimitInfo{}
			}
		}
	}

	return apiResponse, nil
}

func (c *MaasClient) GetSingleUserSubscription(ctx context.Context, id string) (*models.SubscriptionListItem, error) {
	allSubscriptions, err := c.ListSubscriptionsForApiKeys(ctx)
	if err != nil {
		return nil, err
	}
	for i := range allSubscriptions {
		if allSubscriptions[i].SubscriptionIDHeader == id {
			return &allSubscriptions[i], nil
		}
	}
	return nil, nil
}

func (c *MaasClient) sendRequest(ctx context.Context, method string, endpoint *url.URL, requestBody []byte, apiResponse any, headers http.Header) error {
	var bodyReader io.Reader
	if requestBody != nil {
		bodyReader = bytes.NewBuffer(requestBody)
	}

	request, err := http.NewRequestWithContext(ctx, method, endpoint.String(), bodyReader)
	if err != nil {
		return err
	}

	for k, vv := range headers {
		for _, v := range vv {
			request.Header.Add(k, v)
		}
	}

	request.Header.Set("Content-Type", "application/json")
	addIdentityHeaderToRequest(ctx, request)

	response, err := c.httpClient.Do(request)
	if err != nil {
		return err
	}
	defer func() { _ = response.Body.Close() }()

	if response.StatusCode >= 400 {
		body, readBodyErr := io.ReadAll(io.LimitReader(response.Body, c.maxResponseSize))
		if readBodyErr != nil {
			c.logger.Error("unknown error when invoking maas-api (read body)", "statusCode", response.StatusCode, "endpoint", endpoint.String(), "method", method)
			return fmt.Errorf("unknown error when invoking maas-api (read body): %w", readBodyErr)
		}

		maasApiError := MaasApiError{}
		message := http.StatusText(response.StatusCode)
		if err := json.Unmarshal(body, &maasApiError); err == nil {
			if upstreamMessage := maasApiError.message(); upstreamMessage != "" {
				message = upstreamMessage
			}
		}

		c.logger.Error("request to maas-api failed", "statusCode", response.StatusCode, "error", message, "endpoint", endpoint.String(), "method", method)
		return &MaasUpstreamError{StatusCode: response.StatusCode, Message: message}
	}

	body, readBodyErr := io.ReadAll(io.LimitReader(response.Body, c.maxResponseSize))
	if readBodyErr != nil {
		c.logger.Warn("request to maas-api succeeded but the response could not be read", "error", readBodyErr.Error(), "statusCode", response.StatusCode, "endpoint", endpoint.String(), "method", method)
		return fmt.Errorf("request to maas-api succeeded but the response could not be read: %w", readBodyErr)
	}

	if unmarshallErr := json.Unmarshal(body, apiResponse); unmarshallErr != nil {
		c.logger.Error("request to maas-api succeeded but the response could not be parsed", "error", unmarshallErr, "statusCode", response.StatusCode, "endpoint", endpoint.String(), "method", method)
		return fmt.Errorf("request to maas-api succeeded but the response could not be parsed: %w", unmarshallErr)
	}

	return nil
}

func addIdentityHeaderToRequest(ctx context.Context, r *http.Request) {
	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if ok {
		r.Header.Set("Authorization", "Bearer "+identity.Token)
	}
}
