package maas

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestServiceConnectionConfigProjectsDevOverrideURL(t *testing.T) {
	config := ServiceConnectionConfig{
		ServiceName:     "maas-ui",
		ServicePort:     8243,
		Namespace:       "test-ns",
		TLSEnabled:      true,
		DevOverrideURL:  "http://localhost:8081/api/v1",
		AuthTokenHeader: "x-forwarded-access-token",
		AuthTokenPrefix: "Bearer ",
	}

	bffConfig := config.BFFClientConfig()
	assert.Equal(t, config.DevOverrideURL, bffConfig.DevOverrideURL)

	gatewayConfig := config.GatewayResolverConfig()
	assert.Equal(t, config.DevOverrideURL, gatewayConfig.DevOverrideURL)
}
