package bffmocks

import (
	"context"
	"testing"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/bffclient"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMockBFFClientCallRequiresHandler(t *testing.T) {
	client := NewMockBFFClient(bffclient.BFFTargetDataRegistry)
	var response interface{}
	err := client.Call(context.Background(), "GET", "/project/connections/dch/550e8400-e29b-41d4-a716-446655440001/assets", nil, &response)
	var clientError *bffclient.BFFClientError
	require.ErrorAs(t, err, &clientError)
	assert.Equal(t, bffclient.ErrCodeNotFound, clientError.Code)
	assert.Nil(t, response)
}

func TestMockBFFClientCallDelegatesToHandler(t *testing.T) {
	client := NewMockBFFClient(bffclient.BFFTargetDataRegistry)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	body := "request"
	var response string
	client.CallHandler = func(callContext context.Context, method, path string, request interface{}, result interface{}) error {
		assert.Equal(t, ctx, callContext)
		assert.Equal(t, "POST", method)
		assert.Equal(t, "/example", path)
		assert.Equal(t, body, request)
		*result.(*string) = "response"
		return nil
	}
	require.NoError(t, client.Call(ctx, "POST", "/example", body, &response))
	assert.Equal(t, "response", response)
}
