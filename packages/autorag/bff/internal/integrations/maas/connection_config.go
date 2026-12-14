package maas

import (
	"crypto/x509"
	"net/http"
)

// ServiceConnectionConfig is the single installation-level configuration
// source for the MaaS API client, the MaaS BFF client, and gateway discovery.
// Keeping these projections together prevents TLS, authentication, and
// port-forward settings from drifting between the three integrations.
type ServiceConnectionConfig struct {
	ServiceName        string
	ServicePort        int
	Namespace          string
	TLSEnabled         bool
	DevOverrideURL     string
	InsecureSkipVerify bool
	AuthTokenHeader    string
	AuthTokenPrefix    string
	RootCAs            *x509.CertPool
	RootCAPool         func() *x509.CertPool
	WrapTransport      func(http.RoundTripper) http.RoundTripper
}

func (c ServiceConnectionConfig) ClientConfig() MaaSClientConfig {
	return MaaSClientConfig{
		InsecureSkipVerify: c.InsecureSkipVerify,
		RootCAs:            c.RootCAs,
		RootCAPool:         c.RootCAPool,
		WrapTransport:      c.WrapTransport,
	}
}

func (c ServiceConnectionConfig) BFFClientConfig() MaaSBFFClientConfig {
	return MaaSBFFClientConfig{
		ServiceName:        c.ServiceName,
		ServicePort:        c.ServicePort,
		Namespace:          c.Namespace,
		TLSEnabled:         c.TLSEnabled,
		DevOverrideURL:     c.DevOverrideURL,
		InsecureSkipVerify: c.InsecureSkipVerify,
		AuthTokenHeader:    c.AuthTokenHeader,
		AuthTokenPrefix:    c.AuthTokenPrefix,
		RootCAs:            c.RootCAs,
		RootCAPool:         c.RootCAPool,
		WrapTransport:      c.WrapTransport,
	}
}

func (c ServiceConnectionConfig) GatewayResolverConfig() GatewayResolverConfig {
	return GatewayResolverConfig{
		ServiceName:        c.ServiceName,
		ServicePort:        c.ServicePort,
		Namespace:          c.Namespace,
		TLSEnabled:         c.TLSEnabled,
		DevOverrideURL:     c.DevOverrideURL,
		InsecureSkipVerify: c.InsecureSkipVerify,
		AuthTokenHeader:    c.AuthTokenHeader,
		AuthTokenPrefix:    c.AuthTokenPrefix,
		RootCAs:            c.RootCAs,
		RootCAPool:         c.RootCAPool,
		WrapTransport:      c.WrapTransport,
	}
}
