package modelserving

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"io"
	"net"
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
func NewHTTPGatewayClient(baseURL string, rootCAs *x509.CertPool, insecureSkipVerify bool) (*HTTPGatewayClient, error) {
	parsed, err := url.Parse(strings.TrimSpace(baseURL))
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return nil, fmt.Errorf("invalid model-serving-api URL %q", baseURL)
	}
	if err := validateGatewayURL(parsed); err != nil {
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

func validateGatewayURL(parsedURL *url.URL) error {
	if parsedURL.Scheme == "https" {
		return nil
	}
	if parsedURL.Scheme != "http" {
		return fmt.Errorf("model-serving-api URL scheme %q must be https", parsedURL.Scheme)
	}
	hostname := parsedURL.Hostname()
	if hostname == "localhost" {
		return nil
	}
	if ip := net.ParseIP(hostname); ip != nil && ip.IsLoopback() {
		return nil
	}
	return fmt.Errorf("HTTP model-serving-api is only allowed on loopback hosts, got %q", parsedURL.Host)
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
		Gateways []models.GatewayRef `json:"gateways"`
	}
	if err := json.Unmarshal(body, &response); err != nil {
		return nil, fmt.Errorf("decode gateway discovery response: %w", err)
	}
	if response.Gateways == nil {
		response.Gateways = []models.GatewayRef{}
	}
	return response.Gateways, nil
}

// UpstreamError reports a non-success response from model-serving.
type UpstreamError struct {
	StatusCode int
	Message    string
}

func (e *UpstreamError) Error() string { return e.Message }
