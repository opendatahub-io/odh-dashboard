package tenantdiscovery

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

const maxTenantResponseSize = 1 << 20

// APIClient lists tenants with a caller-provided bearer token. The current
// maas-api implementation and the future cluster-wide discovery service share
// this interface.
type APIClient interface {
	GetTenants(ctx context.Context, bearerToken string) (TenantDiscoveryResponse, error)
}

// TenantDiscoveryResponse preserves the upstream JSON payload while exposing
// the decoded tenant fields needed for validation and existing discovery flows.
type TenantDiscoveryResponse struct {
	Data    json.RawMessage
	Tenants []models.TenantInfo
}

// UpstreamError reports a non-200 response from tenant discovery.
type UpstreamError struct {
	StatusCode int
	Body       string
}

func (e *UpstreamError) Error() string {
	return fmt.Sprintf("maas-api GET /v1/tenants returned %d: %s", e.StatusCode, e.Body)
}

// MalformedResponseError reports invalid JSON or invalid tenant route metadata.
type MalformedResponseError struct {
	Err error
}

func (e *MalformedResponseError) Error() string {
	return fmt.Sprintf("invalid maas-api /v1/tenants response: %v", e.Err)
}

func (e *MalformedResponseError) Unwrap() error {
	return e.Err
}

var _ APIClient = (*MaasTenantDiscoveryAPIClient)(nil)

// MaasTenantDiscoveryAPIClient calls GET /v1/tenants on the default tenant's
// internal maas-api Service.
type MaasTenantDiscoveryAPIClient struct {
	httpClient      *http.Client
	tenantsEndpoint *url.URL
}

// NewMaasTenantDiscoveryAPIClient creates a client that calls the tenant list
// endpoint using certificate verification and the supplied CA pool.
func NewMaasTenantDiscoveryAPIClient(baseURL string, rootCAs *x509.CertPool) (*MaasTenantDiscoveryAPIClient, error) {
	parsedBaseURL, err := url.Parse(strings.TrimSuffix(baseURL, "/"))
	if err != nil {
		return nil, fmt.Errorf("parse maas-api tenant discovery base URL %q: %w", baseURL, err)
	}
	if parsedBaseURL.Scheme == "" || parsedBaseURL.Host == "" {
		return nil, fmt.Errorf("maas-api tenant discovery base URL %q is missing scheme or host", baseURL)
	}

	tenantsEndpoint := parsedBaseURL.JoinPath("v1", "tenants")

	return &MaasTenantDiscoveryAPIClient{
		httpClient: &http.Client{
			Timeout: 10 * time.Second,
			Transport: &http.Transport{
				TLSClientConfig: &tls.Config{
					RootCAs:    rootCAs,
					MinVersion: tls.VersionTLS12,
				},
			},
		},
		tenantsEndpoint: tenantsEndpoint,
	}, nil
}

func (c *MaasTenantDiscoveryAPIClient) GetTenants(ctx context.Context, bearerToken string) (TenantDiscoveryResponse, error) {
	if strings.TrimSpace(bearerToken) == "" {
		return TenantDiscoveryResponse{}, fmt.Errorf("bearer token is empty")
	}

	request, err := http.NewRequestWithContext(ctx, http.MethodGet, c.tenantsEndpoint.String(), nil)
	if err != nil {
		return TenantDiscoveryResponse{}, fmt.Errorf("create maas-api tenants request: %w", err)
	}
	request.Header.Set("Authorization", "Bearer "+bearerToken)
	request.Header.Set("Accept", "application/json")

	response, err := c.httpClient.Do(request)
	if err != nil {
		return TenantDiscoveryResponse{}, fmt.Errorf("call maas-api GET /v1/tenants at %s: %w", c.tenantsEndpoint, err)
	}
	defer func() { _ = response.Body.Close() }()

	body, err := io.ReadAll(io.LimitReader(response.Body, maxTenantResponseSize))
	if err != nil {
		return TenantDiscoveryResponse{}, fmt.Errorf("read maas-api /v1/tenants response: %w", err)
	}
	if response.StatusCode != http.StatusOK {
		return TenantDiscoveryResponse{}, &UpstreamError{
			StatusCode: response.StatusCode,
			Body:       strings.TrimSpace(string(body)),
		}
	}

	tenants, err := decodeTenantsResponse(body)
	if err != nil {
		return TenantDiscoveryResponse{}, &MalformedResponseError{Err: err}
	}

	return TenantDiscoveryResponse{Data: json.RawMessage(body), Tenants: tenants}, nil
}

func decodeTenantsResponse(body []byte) ([]models.TenantInfo, error) {
	var object map[string]json.RawMessage
	if err := json.Unmarshal(body, &object); err != nil {
		return nil, err
	}
	if object == nil {
		return nil, fmt.Errorf("tenant response must be a JSON object")
	}

	tenantsRaw, ok := object["tenants"]
	if !ok {
		return nil, fmt.Errorf("tenant response is missing the tenants field")
	}

	var tenants []models.TenantInfo
	if err := json.Unmarshal(tenantsRaw, &tenants); err != nil {
		return nil, err
	}
	if tenants == nil {
		return nil, fmt.Errorf("tenants must be a JSON array")
	}

	for _, tenant := range tenants {
		if strings.TrimSpace(tenant.Name) == "" {
			return nil, fmt.Errorf("tenant name is empty")
		}

		if externalURL := strings.TrimSpace(tenant.Gateway.ExternalURL); externalURL != "" {
			parsedURL, err := url.Parse(externalURL)
			if err != nil || parsedURL.Host == "" || (parsedURL.Scheme != "http" && parsedURL.Scheme != "https") {
				return nil, fmt.Errorf("tenant %q has invalid gateway externalUrl %q", tenant.Name, tenant.Gateway.ExternalURL)
			}
		}
	}

	return tenants, nil
}
