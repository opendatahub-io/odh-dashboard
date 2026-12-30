package modelserving

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

const gatewayPath = "/api/v1/gateways"

// GatewayClient discovers gateways from the model-serving API.
type GatewayClient interface {
	ListGateways(ctx context.Context, namespace string, headers http.Header) ([]models.GatewayRef, error)
}

// HTTPGatewayClient is a model-serving gateway discovery client.
type HTTPGatewayClient struct {
	baseURL string
	client  *http.Client
}

// NewHTTPGatewayClient creates a model-serving gateway discovery client.
func NewHTTPGatewayClient(
	baseURL string,
	rootCAs *x509.CertPool,
	allowInsecureHTTP bool,
	insecureSkipVerify bool,
) (*HTTPGatewayClient, error) {
	parsed, err := url.Parse(strings.TrimSpace(baseURL))
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return nil, fmt.Errorf("invalid model-serving-api URL %q", baseURL)
	}
	if err := validateGatewayURL(parsed, allowInsecureHTTP); err != nil {
		return nil, err
	}
	return &HTTPGatewayClient{
		baseURL: strings.TrimRight(parsed.String(), "/"),
		client: &http.Client{
			Timeout: 10 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return fmt.Errorf("model-serving-api redirects are not allowed")
			},
			Transport: &http.Transport{TLSClientConfig: &tls.Config{
				RootCAs:            rootCAs,
				InsecureSkipVerify: insecureSkipVerify,
			}},
		},
	}, nil
}

func validateGatewayURL(parsedURL *url.URL, allowInsecureHTTP bool) error {
	if parsedURL.Scheme == "https" {
		return nil
	}
	if parsedURL.Scheme != "http" {
		return fmt.Errorf("model-serving-api URL scheme %q must be https", parsedURL.Scheme)
	}
	if allowInsecureHTTP {
		return nil
	}
	return fmt.Errorf("HTTP model-serving-api is only allowed in development mode, got %q", parsedURL.Host)
}

func (c *HTTPGatewayClient) ListGateways(ctx context.Context, namespace string, headers http.Header) ([]models.GatewayRef, error) {
	requestURL := c.baseURL + gatewayPath + "?namespace=" + url.QueryEscape(namespace)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, requestURL, nil)
	if err != nil {
		return nil, fmt.Errorf("create gateway discovery request: %w", err)
	}
	for _, headerName := range []string{"Authorization", "kubeflow-userid", "kubeflow-groups"} {
		for _, value := range headers.Values(headerName) {
			req.Header.Add(headerName, value)
		}
	}
	resp, err := c.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("request gateway discovery: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, fmt.Errorf("read gateway discovery response: %w", err)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, &UpstreamError{StatusCode: resp.StatusCode, Message: fmt.Sprintf("model-serving-api returned HTTP %d", resp.StatusCode)}
	}
	var response struct {
		Gateways *[]models.GatewayRef `json:"gateways"`
	}
	if err := json.Unmarshal(body, &response); err != nil {
		return nil, fmt.Errorf("decode gateway discovery response: %w", err)
	}
	if response.Gateways == nil {
		return nil, fmt.Errorf("decode gateway discovery response: gateways must be an array")
	}
	for index, gateway := range *response.Gateways {
		if strings.TrimSpace(gateway.Name) == "" || strings.TrimSpace(gateway.Namespace) == "" ||
			strings.TrimSpace(gateway.Listener) == "" || !isValidGatewayStatus(gateway.Status) {
			return nil, fmt.Errorf("decode gateway discovery response: invalid gateway at index %d", index)
		}
	}
	return *response.Gateways, nil
}

func isValidGatewayStatus(status string) bool {
	switch status {
	case "Ready", "NotReady", "Unknown":
		return true
	default:
		return false
	}
}

// UpstreamError reports a non-success response from model-serving.
type UpstreamError struct {
	StatusCode int
	Message    string
}

func (e *UpstreamError) Error() string { return e.Message }
