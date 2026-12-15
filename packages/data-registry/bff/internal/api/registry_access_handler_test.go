package api

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-registry/bff/internal/config"
	"github.com/opendatahub-io/data-registry/bff/internal/constants"
	helper "github.com/opendatahub-io/data-registry/bff/internal/helpers"
	"github.com/opendatahub-io/data-registry/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/data-registry/bff/internal/repositories"
	"github.com/stretchr/testify/require"
)

type registryAccessClient struct {
	kubernetes.KubernetesClientInterface
	namespace string
	access    kubernetes.RegistryAccess
	err       error
	calls     int
}

func (c *registryAccessClient) GetRegistryAccess(_ context.Context, namespace string) (kubernetes.RegistryAccess, error) {
	c.calls++
	c.namespace = namespace
	return c.access, c.err
}

type registryAccessFactory struct {
	kubernetes.KubernetesClientFactory
	client kubernetes.KubernetesClientInterface
	err    error
}

func (f *registryAccessFactory) ExtractRequestIdentity(headers http.Header) (*kubernetes.RequestIdentity, error) {
	raw := headers.Get("Authorization")
	if raw == "" {
		return nil, context.Canceled
	}
	token := strings.TrimPrefix(raw, "Bearer ")
	if token == raw || strings.TrimSpace(token) == "" {
		return nil, context.Canceled
	}
	return &kubernetes.RequestIdentity{Token: strings.TrimSpace(token)}, nil
}

func (f *registryAccessFactory) ValidateRequestIdentity(identity *kubernetes.RequestIdentity) error {
	if identity == nil || identity.Token == "" {
		return context.Canceled
	}
	return nil
}

func (f *registryAccessFactory) GetClient(context.Context) (kubernetes.KubernetesClientInterface, error) {
	if f.err != nil {
		return nil, f.err
	}
	return f.client, nil
}

func newRegistryAccessTestApp(factory kubernetes.KubernetesClientFactory) *App {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	return &App{
		config: config.EnvConfig{
			AuthTokenHeader: "Authorization",
			AuthTokenPrefix: "Bearer ",
		},
		logger:                  logger,
		kubernetesClientFactory: factory,
		repositories:            repositories.NewRepositories(),
		dataRegistryAPIURL:      helper.NewStringHolder(""),
	}
}

func TestGetRegistryAccessHandler(t *testing.T) {
	client := &registryAccessClient{access: kubernetes.RegistryAccess{Create: true, Patch: false, Delete: false}}
	app := newRegistryAccessTestApp(&registryAccessFactory{client: client})

	req := httptest.NewRequest(http.MethodGet, "/api/v1/registry-access?namespace=project-a", nil)
	req = req.WithContext(context.WithValue(req.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "token"}))
	recorder := httptest.NewRecorder()
	app.GetRegistryAccessHandler(recorder, req, httprouter.Params{})

	require.Equal(t, http.StatusOK, recorder.Code)
	var body RegistryAccessEnvelope
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &body))
	require.Equal(t, kubernetes.RegistryAccess{Create: true, Patch: false, Delete: false}, body.Data)
	require.Equal(t, "project-a", client.namespace)
	require.Equal(t, 1, client.calls)
}

func TestGetRegistryAccessHandlerRejectsInvalidNamespace(t *testing.T) {
	client := &registryAccessClient{}
	app := newRegistryAccessTestApp(&registryAccessFactory{client: client})
	req := httptest.NewRequest(http.MethodGet, "/api/v1/registry-access?namespace=Invalid_Project", nil)
	req = req.WithContext(context.WithValue(req.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "token"}))
	recorder := httptest.NewRecorder()

	app.GetRegistryAccessHandler(recorder, req, httprouter.Params{})

	require.Equal(t, http.StatusBadRequest, recorder.Code)
	require.Zero(t, client.calls)
}

func TestGetRegistryAccessHandlerRequiresIdentity(t *testing.T) {
	app := newRegistryAccessTestApp(&registryAccessFactory{client: &registryAccessClient{}})
	req := httptest.NewRequest(http.MethodGet, "/api/v1/registry-access?namespace=project-a", nil)
	recorder := httptest.NewRecorder()

	app.GetRegistryAccessHandler(recorder, req, httprouter.Params{})

	require.Equal(t, http.StatusUnauthorized, recorder.Code)
}

func TestGetRegistryAccessHandlerReturnsLookupErrors(t *testing.T) {
	client := &registryAccessClient{err: context.DeadlineExceeded}
	app := newRegistryAccessTestApp(&registryAccessFactory{client: client})
	req := httptest.NewRequest(http.MethodGet, "/api/v1/registry-access?namespace=project-a", nil)
	req = req.WithContext(context.WithValue(req.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "token"}))
	recorder := httptest.NewRecorder()

	app.GetRegistryAccessHandler(recorder, req, httprouter.Params{})

	require.Equal(t, http.StatusInternalServerError, recorder.Code)
	require.NotContains(t, recorder.Body.String(), "true")
}

func TestRegistryAccessRouteIsNotTheProjectProxy(t *testing.T) {
	client := &registryAccessClient{access: kubernetes.RegistryAccess{Create: false, Patch: true, Delete: true}}
	app := newRegistryAccessTestApp(&registryAccessFactory{client: client})
	handler := app.Routes()

	accessRequest := httptest.NewRequest(http.MethodGet, "/api/v1/registry-access?namespace=project-a", nil)
	accessRequest.Header.Set("Authorization", "Bearer token")
	accessResponse := httptest.NewRecorder()
	handler.ServeHTTP(accessResponse, accessRequest)
	require.Equal(t, http.StatusOK, accessResponse.Code)
	require.Contains(t, accessResponse.Body.String(), `"patch": true`)

	projectRequest := httptest.NewRequest(http.MethodGet, "/api/v1/registry-access/namespaces", nil)
	projectRequest.Header.Set("Authorization", "Bearer token")
	projectResponse := httptest.NewRecorder()
	handler.ServeHTTP(projectResponse, projectRequest)
	require.Equal(t, http.StatusServiceUnavailable, projectResponse.Code)
	require.Equal(t, 1, client.calls)
}
