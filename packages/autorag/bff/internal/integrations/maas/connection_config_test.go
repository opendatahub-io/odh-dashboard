package maas

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestServiceConnectionConfigProjectsDevOverrideURL(t *testing.T) {
	config := ServiceConnectionConfig{
		ServiceName:        "maas-ui",
		ServicePort:        8243,
		Namespace:          "test-ns",
		TLSEnabled:         true,
		DevOverrideURL:     "http://localhost:8081/api/v1",
		InsecureSkipVerify: true,
		AuthTokenHeader:    "x-forwarded-access-token",
		AuthTokenPrefix:    "Bearer ",
	}

	bffConfig := config.BFFClientConfig()
	assert.Equal(t, config.DevOverrideURL, bffConfig.DevOverrideURL)
	assert.True(t, bffConfig.InsecureSkipVerify)

	gatewayConfig := config.GatewayResolverConfig()
	assert.Equal(t, config.DevOverrideURL, gatewayConfig.DevOverrideURL)
	assert.True(t, gatewayConfig.InsecureSkipVerify)
}
