package api

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/bffclient"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/bffclient/bffmocks"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/repositories"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const connectedAssetsTestConnectionID = "550e8400-e29b-41d4-a716-446655440001"

func newConnectedAssetsApp(t *testing.T) (*App, *bffmocks.MockBFFClient) {
	t.Helper()
	factory := bffmocks.NewMockClientFactory(slog.Default())
	client, ok := factory.CreateClient(bffclient.BFFTargetDataRegistry, "token").(*bffmocks.MockBFFClient)
	require.True(t, ok)
	return &App{
		config:           config.EnvConfig{MockK8Client: true, BFFDataRegistryTimeoutSeconds: 1},
		logger:           slog.Default(),
		bffClientFactory: factory,
		repositories:     repositories.NewRepositories(),
	}, client
}

func callConnectedAssetsHandler(t *testing.T, app *App, path string) (*http.Response, ConnectedAssetsEnvelope) {
	t.Helper()
	response, request := requestWithIdentity(t, http.MethodGet, path)
	app.GetConnectionAssetsHandler(response, request, httprouter.Params{{Key: "id", Value: connectedAssetsTestConnectionID}})
	body, err := io.ReadAll(response.Body)
	require.NoError(t, err)
	var envelope ConnectedAssetsEnvelope
	require.NoError(t, json.Unmarshal(body, &envelope))
	return response.Result(), envelope
}

func callConnectedAssetsError(t *testing.T, app *App, path string) (int, ErrorPayload) {
	t.Helper()
	response, request := requestWithIdentity(t, http.MethodGet, path)
	app.GetConnectionAssetsHandler(response, request, httprouter.Params{{Key: "id", Value: connectedAssetsTestConnectionID}})
	body, err := io.ReadAll(response.Body)
	require.NoError(t, err)
	var envelope struct {
		Error ErrorPayload `json:"error"`
	}
	require.NoError(t, json.Unmarshal(body, &envelope))
	return response.Code, envelope.Error
}

func TestGetConnectionAssetsHandlerReturnsAssets(t *testing.T) {
	app, client := newConnectedAssetsApp(t)
	var gotMethod, gotPath string
	client.CallHandler = func(_ context.Context, method, path string, _ any, response any) error {
		gotMethod, gotPath = method, path
		return json.Unmarshal([]byte(`{"assets":[{
			"uuid":"0b703375-87ac-4cba-8db9-74ceb474c16c",
			"name":"customers",
			"display_name":"Customers",
			"description":"A CSV with customer information",
			"owner":"test-user",
			"asset_type":"table",
			"format":"csv",
			"collection":"default"
		}]}`), response)
	}

	result, envelope := callConnectedAssetsHandler(t, app, "/api/v1/connections/"+connectedAssetsTestConnectionID+"/assets?namespace=test-project")

	require.Equal(t, http.StatusOK, result.StatusCode)
	assert.Equal(t, http.MethodGet, gotMethod)
	assert.Equal(t, "/test-project/connections/dch/"+connectedAssetsTestConnectionID+"/assets", gotPath)
	require.Len(t, envelope.Data, 1)
	assert.Equal(t, "customers", envelope.Data[0].Name)
	assert.Equal(t, "Customers", envelope.Data[0].DisplayName)
	assert.Equal(t, "table", envelope.Data[0].AssetType)
}

func TestGetConnectionAssetsHandlerFallsBackToAssetName(t *testing.T) {
	app, client := newConnectedAssetsApp(t)
	client.CallHandler = func(_ context.Context, _, _ string, _ any, response any) error {
		return json.Unmarshal([]byte(`{"assets":[{
			"uuid":"0b703375-87ac-4cba-8db9-74ceb474c16c",
			"name":"legacy",
			"asset_type":"volume",
			"format":"documents",
			"collection":"archive"
		}]}`), response)
	}

	_, envelope := callConnectedAssetsHandler(t, app, "/api/v1/connections/"+connectedAssetsTestConnectionID+"/assets?namespace=test-project")

	require.Len(t, envelope.Data, 1)
	assert.Equal(t, "legacy", envelope.Data[0].DisplayName)
}

func TestGetConnectionAssetsHandlerReturnsLookupFailureOnUpstreamFailure(t *testing.T) {
	app, client := newConnectedAssetsApp(t)
	client.CallHandler = func(context.Context, string, string, any, any) error {
		return bffclient.NewServerUnavailableError(bffclient.BFFTargetDataRegistry)
	}

	status, payload := callConnectedAssetsError(t, app, "/api/v1/connections/"+connectedAssetsTestConnectionID+"/assets?namespace=test-project")

	require.Equal(t, http.StatusBadGateway, status)
	assert.Equal(t, "DATA_REGISTRY_LOOKUP_FAILED", payload.Code)
}

func TestGetConnectionAssetsHandlerReturnsForbiddenForPermissionFailure(t *testing.T) {
	app, client := newConnectedAssetsApp(t)
	client.CallHandler = func(context.Context, string, string, any, any) error {
		return bffclient.NewForbiddenError(bffclient.BFFTargetDataRegistry, "forbidden")
	}

	status, payload := callConnectedAssetsError(t, app, "/api/v1/connections/"+connectedAssetsTestConnectionID+"/assets?namespace=test-project")

	require.Equal(t, http.StatusForbidden, status)
	assert.Equal(t, "403", payload.Code)
}

func TestGetConnectionAssetsHandlerReturnsErrorOnInvalidResponse(t *testing.T) {
	app, client := newConnectedAssetsApp(t)
	client.CallHandler = func(_ context.Context, _, _ string, _ any, response any) error {
		return json.Unmarshal([]byte(`{"assets":null}`), response)
	}

	status, payload := callConnectedAssetsError(t, app, "/api/v1/connections/"+connectedAssetsTestConnectionID+"/assets?namespace=test-project")

	require.Equal(t, http.StatusBadGateway, status)
	assert.Equal(t, "DATA_REGISTRY_LOOKUP_FAILED", payload.Code)
}

func TestGetConnectionAssetsHandlerReturnsErrorOnInvalidAsset(t *testing.T) {
	app, client := newConnectedAssetsApp(t)
	client.CallHandler = func(_ context.Context, _, _ string, _ any, response any) error {
		return json.Unmarshal([]byte(`{"assets":[{
			"uuid":"0b703375-87ac-4cba-8db9-74ceb474c16c",
			"name":"customers",
			"display_name":"Customers",
			"asset_type":"dataset",
			"format":"csv",
			"collection":"default"
		}]}`), response)
	}

	status, payload := callConnectedAssetsError(t, app, "/api/v1/connections/"+connectedAssetsTestConnectionID+"/assets?namespace=test-project")

	require.Equal(t, http.StatusBadGateway, status)
	assert.Equal(t, "DATA_REGISTRY_LOOKUP_FAILED", payload.Code)
}

func TestGetConnectionAssetsHandlerReturnsEmptyListWhenRegistryIsNotConfigured(t *testing.T) {
	app := &App{
		config:       config.EnvConfig{MockK8Client: true},
		logger:       slog.Default(),
		repositories: repositories.NewRepositories(),
	}

	result, envelope := callConnectedAssetsHandler(t, app, "/api/v1/connections/"+connectedAssetsTestConnectionID+"/assets?namespace=test-project")

	require.Equal(t, http.StatusOK, result.StatusCode)
	assert.Empty(t, envelope.Data)
}

func TestGetConnectionAssetsHandlerRejectsInvalidNamespace(t *testing.T) {
	app, _ := newConnectedAssetsApp(t)
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/"+connectedAssetsTestConnectionID+"/assets")
	app.GetConnectionAssetsHandler(response, request, httprouter.Params{{Key: "id", Value: connectedAssetsTestConnectionID}})
	assert.Equal(t, http.StatusBadRequest, response.Code)
}

func TestGetConnectionAssetsHandlerRejectsUnauthorizedNamespace(t *testing.T) {
	app := &App{
		config:                  config.EnvConfig{BFFDataRegistryTimeoutSeconds: 1},
		logger:                  slog.Default(),
		kubernetesClientFactory: &authorizationTestFactory{client: &authorizationTestClient{allowed: false}},
		repositories:            repositories.NewRepositories(),
	}
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/"+connectedAssetsTestConnectionID+"/assets?namespace=test-project")
	app.GetConnectionAssetsHandler(response, request, httprouter.Params{{Key: "id", Value: connectedAssetsTestConnectionID}})
	assert.Equal(t, http.StatusForbidden, response.Code)
}

func TestGetConnectionAssetsHandlerRejectsInvalidConnectionID(t *testing.T) {
	app, _ := newConnectedAssetsApp(t)
	response, request := requestWithIdentity(t, http.MethodGet, "/api/v1/connections/not-a-uuid/assets?namespace=test-project")
	app.GetConnectionAssetsHandler(response, request, httprouter.Params{{Key: "id", Value: "not-a-uuid"}})
	assert.Equal(t, http.StatusBadRequest, response.Code)
}
