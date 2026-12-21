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
	GetTenants(ctx context.Context, bearerToken string) (models.TenantsResponse, error)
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

func NewMaasTenantDiscoveryAPIClient(baseURL string, rootCAs *x509.CertPool, insecureSkipVerify bool) (*MaasTenantDiscoveryAPIClient, error) {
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
					RootCAs:            rootCAs,
					InsecureSkipVerify: insecureSkipVerify,
					MinVersion:         tls.VersionTLS12,
				},
			},
		},
		tenantsEndpoint: tenantsEndpoint,
	}, nil
}

func (c *MaasTenantDiscoveryAPIClient) GetTenants(ctx context.Context, bearerToken string) (models.TenantsResponse, error) {
	if strings.TrimSpace(bearerToken) == "" {
		return models.TenantsResponse{}, fmt.Errorf("bearer token is empty")
	}

	request, err := http.NewRequestWithContext(ctx, http.MethodGet, c.tenantsEndpoint.String(), nil)
	if err != nil {
		return models.TenantsResponse{}, fmt.Errorf("create maas-api tenants request: %w", err)
	}
	request.Header.Set("Authorization", "Bearer "+bearerToken)
	request.Header.Set("Accept", "application/json")

	response, err := c.httpClient.Do(request)
	if err != nil {
		return models.TenantsResponse{}, fmt.Errorf("call maas-api GET /v1/tenants at %s: %w", c.tenantsEndpoint, err)
	}
	defer func() { _ = response.Body.Close() }()

	body, err := io.ReadAll(io.LimitReader(response.Body, maxTenantResponseSize))
	if err != nil {
		return models.TenantsResponse{}, fmt.Errorf("read maas-api /v1/tenants response: %w", err)
	}
	if response.StatusCode != http.StatusOK {
		return models.TenantsResponse{}, &UpstreamError{
			StatusCode: response.StatusCode,
			Body:       strings.TrimSpace(string(body)),
		}
	}

	var tenantsResponse models.TenantsResponse
	if err := json.Unmarshal(body, &tenantsResponse); err != nil {
		return models.TenantsResponse{}, &MalformedResponseError{Err: err}
	}
	if err := validateTenantsResponse(tenantsResponse); err != nil {
		return models.TenantsResponse{}, &MalformedResponseError{Err: err}
	}

	return tenantsResponse, nil
}

func validateTenantsResponse(response models.TenantsResponse) error {
	for _, tenant := range response.Tenants {
		if strings.TrimSpace(tenant.Name) == "" {
			return fmt.Errorf("tenant name is empty")
		}

		externalURL, err := url.Parse(strings.TrimSpace(tenant.Gateway.ExternalURL))
		if err != nil || externalURL.Host == "" || (externalURL.Scheme != "http" && externalURL.Scheme != "https") {
			return fmt.Errorf("tenant %q has invalid gateway externalUrl %q", tenant.Name, tenant.Gateway.ExternalURL)
		}
	}

	return nil
}
