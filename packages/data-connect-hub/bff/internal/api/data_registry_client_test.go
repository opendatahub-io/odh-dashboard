package api

import (
	"testing"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/bffclient"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestConfigureDataRegistryBFF(t *testing.T) {
	base := config.EnvConfig{
		BFFDataRegistryServiceName: "odh-dashboard-data-registry-ui", BFFDataRegistryServicePort: 9143,
		BFFDataRegistryServiceNamespace: "dashboard", BFFDataRegistryTLSEnabled: true,
		BFFDataRegistryAuthTokenHeader: "x-forwarded-access-token", BFFDataRegistryTimeoutSeconds: 5,
	}
	for _, tc := range []struct {
		name    string
		change  func(*config.EnvConfig)
		wantURL string
		invalid bool
	}{
		{name: "cluster HTTPS", wantURL: "https://odh-dashboard-data-registry-ui.dashboard.svc.cluster.local:9143/api/v1"},
		{name: "pod namespace", change: func(c *config.EnvConfig) { c.BFFDataRegistryServiceNamespace = "" }, wantURL: "https://odh-dashboard-data-registry-ui.pod-namespace.svc.cluster.local:9143/api/v1"},
		{name: "loopback development", change: func(c *config.EnvConfig) { c.DevMode = true; c.BFFDataRegistryDevURL = "http://127.0.0.1:4000/api/v1" }, wantURL: "http://127.0.0.1:4000/api/v1"},
		{name: "remote HTTP", change: func(c *config.EnvConfig) { c.DevMode = true; c.BFFDataRegistryDevURL = "http://other-host:4000/api/v1" }, invalid: true},
		{name: "production override", change: func(c *config.EnvConfig) { c.BFFDataRegistryDevURL = "https://127.0.0.1:4000/api/v1" }, invalid: true},
		{name: "cluster plaintext", change: func(c *config.EnvConfig) { c.BFFDataRegistryTLSEnabled = false }, invalid: true},
		{name: "credentials in URL", change: func(c *config.EnvConfig) {
			c.DevMode = true
			c.BFFDataRegistryDevURL = "https://user:secret@127.0.0.1:4000/api/v1"
		}, invalid: true},
		{name: "invalid scheme", change: func(c *config.EnvConfig) { c.DevMode = true; c.BFFDataRegistryDevURL = "file:///api/v1" }, invalid: true},
		{name: "invalid port", change: func(c *config.EnvConfig) { c.BFFDataRegistryServicePort = 65536 }, invalid: true},
		{name: "invalid timeout", change: func(c *config.EnvConfig) { c.BFFDataRegistryTimeoutSeconds = 0 }, invalid: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg := base
			if tc.change != nil {
				tc.change(&cfg)
			}
			clients := bffclient.NewDefaultBFFClientConfig()
			clients.PodNamespace = "pod-namespace"
			previous := clients.GetServiceConfig(bffclient.BFFTargetMaaS)
			err := configureDataRegistryBFF(cfg, clients)
			if tc.invalid {
				require.Error(t, err)
				assert.Nil(t, clients.GetServiceConfig(bffclient.BFFTargetDataRegistry))
				return
			}
			require.NoError(t, err)
			target := clients.GetServiceConfig(bffclient.BFFTargetDataRegistry)
			require.NotNil(t, target)
			assert.Equal(t, tc.wantURL, target.GetURL(clients.PodNamespace))
			assert.Equal(t, "x-forwarded-access-token", target.AuthTokenHeader)
			assert.Empty(t, target.AuthTokenPrefix)
			assert.Equal(t, previous, clients.GetServiceConfig(bffclient.BFFTargetMaaS))
		})
	}
}

func TestConfigureDataRegistryBFFDisabled(t *testing.T) {
	clients := bffclient.NewDefaultBFFClientConfig()
	require.NoError(t, configureDataRegistryBFF(config.EnvConfig{}, clients))
	assert.Nil(t, clients.GetServiceConfig(bffclient.BFFTargetDataRegistry))
}
