package tenantdiscovery

import (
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
	"os"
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
}

func (e *UpstreamError) Error() string {
	return fmt.Sprintf("maas-api GET /v1/tenants returned %d", e.StatusCode)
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
// endpoint using certificate verification and the supplied CA pool. The caller
// may enable insecure verification only for development; HTTP is accepted only
// for loopback development and test endpoints.
func NewMaasTenantDiscoveryAPIClient(baseURL string, rootCAs *x509.CertPool, insecureSkipVerify bool) (*MaasTenantDiscoveryAPIClient, error) {
	parsedBaseURL, err := url.Parse(strings.TrimSuffix(baseURL, "/"))
	if err != nil {
		return nil, fmt.Errorf("parse maas-api tenant discovery base URL %q: %w", baseURL, err)
	}
	if parsedBaseURL.Scheme == "" || parsedBaseURL.Host == "" {
		return nil, fmt.Errorf("maas-api tenant discovery base URL %q is missing scheme or host", baseURL)
	}
	if err := validateTenantDiscoveryURL(parsedBaseURL); err != nil {
		return nil, err
	}

	tenantsEndpoint := parsedBaseURL.JoinPath("v1", "tenants")
	var proxyFromEnv func(*http.Request) (*url.URL, error)
	if os.Getenv("E2E_USE_PROXY_FROM_ENV") == "true" {
		proxyFromEnv = http.ProxyFromEnvironment
	}

	return &MaasTenantDiscoveryAPIClient{
		httpClient: &http.Client{
			Timeout: 10 * time.Second,
			CheckRedirect: func(request *http.Request, via []*http.Request) error {
				if len(via) >= 10 {
					return errors.New("stopped after 10 redirects")
				}
				if err := validateTenantDiscoveryURL(request.URL); err != nil {
					return fmt.Errorf("redirect rejected: %w", err)
				}
				return nil
			},
			Transport: &http.Transport{
				Proxy: proxyFromEnv,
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

func validateTenantDiscoveryURL(parsedURL *url.URL) error {
	if parsedURL.Scheme == "https" {
		return nil
	}
	if parsedURL.Scheme != "http" {
		return fmt.Errorf("tenant discovery URL scheme %q must be https", parsedURL.Scheme)
	}

	hostname := parsedURL.Hostname()
	if hostname == "localhost" {
		return nil
	}
	if ip := net.ParseIP(hostname); ip != nil && ip.IsLoopback() {
		return nil
	}

	return fmt.Errorf("HTTP tenant discovery is only allowed on loopback hosts, got %q", parsedURL.Host)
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

	if response.StatusCode != http.StatusOK {
		return TenantDiscoveryResponse{}, &UpstreamError{StatusCode: response.StatusCode}
	}

	body, err := io.ReadAll(io.LimitReader(response.Body, maxTenantResponseSize))
	if err != nil {
		return TenantDiscoveryResponse{}, fmt.Errorf("read maas-api /v1/tenants response: %w", err)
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

	var tenantList []json.RawMessage
	if err := json.Unmarshal(tenantsRaw, &tenantList); err != nil {
		return nil, err
	}
	if tenantList == nil {
		return nil, fmt.Errorf("tenants must be a JSON array")
	}

	tenants := make([]models.TenantInfo, 0, len(tenantList))
	for _, tenantRaw := range tenantList {
		var tenantObject map[string]json.RawMessage
		if err := json.Unmarshal(tenantRaw, &tenantObject); err != nil {
			return nil, err
		}
		if tenantObject == nil {
			return nil, fmt.Errorf("tenant must be a JSON object")
		}

		var tenant models.TenantInfo
		if err := json.Unmarshal(tenantRaw, &tenant); err != nil {
			return nil, err
		}
		if strings.TrimSpace(tenant.Name) == "" {
			return nil, fmt.Errorf("tenant name is empty")
		}

		gatewayRaw, gatewayPresent := tenantObject["gateway"]
		if !gatewayPresent || strings.TrimSpace(string(gatewayRaw)) == "null" {
			return nil, fmt.Errorf("tenant %q is missing gateway", tenant.Name)
		}

		var gatewayObject map[string]json.RawMessage
		if err := json.Unmarshal(gatewayRaw, &gatewayObject); err != nil {
			return nil, err
		}
		if gatewayObject == nil {
			return nil, fmt.Errorf("tenant %q gateway must be a JSON object", tenant.Name)
		}

		var gateway models.GatewayMetadata
		if err := json.Unmarshal(gatewayRaw, &gateway); err != nil {
			return nil, err
		}
		if strings.TrimSpace(gateway.Name) == "" {
			return nil, fmt.Errorf("tenant %q gateway name is empty", tenant.Name)
		}

		if raw, present := gatewayObject["namespace"]; present && isJSONNull(raw) {
			return nil, fmt.Errorf("tenant %q gateway namespace must be a string", tenant.Name)
		}
		if raw, present := gatewayObject["protocol"]; present && isJSONNull(raw) {
			return nil, fmt.Errorf("tenant %q gateway protocol must be a string", tenant.Name)
		}
		if raw, present := gatewayObject["port"]; present && isJSONNull(raw) {
			return nil, fmt.Errorf("tenant %q gateway port must be an integer", tenant.Name)
		}

		externalURLRaw, externalURLPresent := gatewayObject["externalUrl"]
		if externalURLPresent {
			if isJSONNull(externalURLRaw) {
				return nil, fmt.Errorf("tenant %q gateway externalUrl must be a string", tenant.Name)
			}
			var externalURL string
			if err := json.Unmarshal(externalURLRaw, &externalURL); err != nil {
				return nil, fmt.Errorf("tenant %q gateway externalUrl must be a string", tenant.Name)
			}
			externalURL = strings.TrimSpace(externalURL)
			if externalURL != "" {
				parsedURL, parseErr := url.Parse(externalURL)
				if parseErr != nil || parsedURL.Host == "" || (parsedURL.Scheme != "http" && parsedURL.Scheme != "https") {
					return nil, fmt.Errorf("tenant %q has invalid gateway externalUrl %q", tenant.Name, externalURL)
				}
			}
		}

		tenant.Gateway = gateway
		tenants = append(tenants, tenant)
	}

	return tenants, nil
}

func isJSONNull(raw json.RawMessage) bool {
	return strings.TrimSpace(string(raw)) == "null"
}
