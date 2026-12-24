package api

import (
	"errors"
	"net"
	"net/url"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/bffclient"
)

// configureDataRegistryBFF adds only the new target; existing BFF targets are unchanged.
func configureDataRegistryBFF(cfg config.EnvConfig, clients *bffclient.BFFClientConfig) error {
	if cfg.BFFDataRegistryServiceName == "" && cfg.BFFDataRegistryDevURL == "" {
		return nil
	}
	if cfg.BFFDataRegistryTimeoutSeconds <= 0 || cfg.BFFDataRegistryServicePort <= 0 || cfg.BFFDataRegistryServicePort > 65535 {
		return errors.New("data registry BFF timeout and service port must be valid positive values")
	}
	target := &bffclient.BFFServiceConfig{
		Target:          bffclient.BFFTargetDataRegistry,
		ServiceName:     cfg.BFFDataRegistryServiceName,
		Namespace:       cfg.BFFDataRegistryServiceNamespace,
		Port:            cfg.BFFDataRegistryServicePort,
		PathPrefix:      ApiPathPrefix,
		TLSEnabled:      cfg.BFFDataRegistryTLSEnabled,
		AuthMethod:      config.AuthMethodUser,
		AuthTokenHeader: cfg.BFFDataRegistryAuthTokenHeader,
		AuthTokenPrefix: cfg.BFFDataRegistryAuthTokenPrefix,
		DevOverrideURL:  cfg.BFFDataRegistryDevURL,
	}
	if cfg.BFFDataRegistryDevURL != "" && !cfg.DevMode {
		return errors.New("data registry BFF URL override requires development mode")
	}
	parsed, err := url.Parse(target.GetURL(clients.PodNamespace))
	if err != nil || parsed.Hostname() == "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return errors.New("invalid Data Registry BFF URL")
	}
	if parsed.Scheme != "https" {
		ip := net.ParseIP(parsed.Hostname())
		if parsed.Scheme != "http" || !cfg.DevMode || ip == nil || !ip.IsLoopback() {
			return errors.New("data registry BFF requires HTTPS; HTTP is allowed only for loopback IPs in development mode")
		}
	}
	clients.ServiceConfigs[bffclient.BFFTargetDataRegistry] = target
	return nil
}
