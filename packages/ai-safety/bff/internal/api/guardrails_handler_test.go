package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/ai-safety/bff/internal/config"
	"github.com/opendatahub-io/ai-safety/bff/internal/constants"
	"github.com/opendatahub-io/ai-safety/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/ai-safety/bff/internal/repositories"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
)

// guardrailsFakeClient implements the guardrails-relevant surface of
// KubernetesClientInterface, backed by in-memory data.
type guardrailsFakeClient struct {
	kubernetes.KubernetesClientInterface
	configMaps           []corev1.ConfigMap
	nemoGuardrails       []unstructured.Unstructured
	inferenceServices    []unstructured.Unstructured
	llmInferenceServices []unstructured.Unstructured
	allowList            bool
	allowCreate          bool
	allowDelete          bool
	// rejectToken makes ValidateRequesterToken fail, simulating an
	// unauthenticated caller.
	rejectToken bool
	// denyCreateConfigMaps denies only ConfigMap creation, simulating a
	// least-privilege caller who can create servers but not ConfigMaps.
	denyCreateConfigMaps bool
	// allowUpdateOverride decouples update permission from allowCreate,
	// for create-only / update-only permission combinations.
	allowUpdateOverride *bool
	// denyServerListReview denies only the NemoGuardrails list review,
	// simulating a caller who can list ConfigMaps but not servers.
	denyServerListReview bool
	// genericReviewAllowed backs the generic SelfSubjectAccessReview
	// used by the standalone access-review endpoint.
	genericReviewAllowed bool
	// routes fixtures OpenShift Route objects for the guardrails test
	// flow's route resolution.
	routes []unstructured.Unstructured
}

func (f *guardrailsFakeClient) ListConfigMapsByLabel(_ context.Context, namespace string, labelSelector string) ([]corev1.ConfigMap, error) {
	// Match the real API's label-selector semantics: parse "key=value"
	// and filter the fixture ConfigMaps by it.
	key, value, _ := strings.Cut(labelSelector, "=")
	var result []corev1.ConfigMap
	for i := range f.configMaps {
		if f.configMaps[i].Namespace == namespace && f.configMaps[i].Labels[key] == value {
			result = append(result, f.configMaps[i])
		}
	}
	return result, nil
}

func (f *guardrailsFakeClient) GetConfigMap(_ context.Context, namespace string, name string) (*corev1.ConfigMap, error) {
	for i := range f.configMaps {
		if f.configMaps[i].Namespace == namespace && f.configMaps[i].Name == name {
			return &f.configMaps[i], nil
		}
	}
	return nil, apierrors.NewNotFound(schema.GroupResource{Group: "", Resource: "configmaps"}, name)
}

func (f *guardrailsFakeClient) ListNemoGuardrails(_ context.Context, namespace string) ([]unstructured.Unstructured, error) {
	var result []unstructured.Unstructured
	for _, item := range f.nemoGuardrails {
		if item.GetNamespace() == namespace {
			result = append(result, item)
		}
	}
	return result, nil
}

func (f *guardrailsFakeClient) GetNemoGuardrails(_ context.Context, namespace string, name string) (*unstructured.Unstructured, error) {
	for i := range f.nemoGuardrails {
		if f.nemoGuardrails[i].GetNamespace() == namespace && f.nemoGuardrails[i].GetName() == name {
			clone := f.nemoGuardrails[i]
			return &clone, nil
		}
	}
	return nil, apierrors.NewNotFound(schema.GroupResource{Group: "trustyai.opendatahub.io", Resource: "nemoguardrails"}, name)
}

func (f *guardrailsFakeClient) ValidateRequesterToken(_ context.Context, _ *kubernetes.RequestIdentity) error {
	if f.rejectToken {
		return errors.New("invalid credentials")
	}
	return nil
}

func (f *guardrailsFakeClient) CanListNemoGuardrails(_ context.Context, _ *kubernetes.RequestIdentity, _ string) (bool, error) {
	return f.allowList && !f.denyServerListReview, nil
}

func (f *guardrailsFakeClient) ListInferenceServices(_ context.Context, _ string) ([]unstructured.Unstructured, error) {
	return f.inferenceServices, nil
}

func (f *guardrailsFakeClient) ListLLMInferenceServices(_ context.Context, _ string) ([]unstructured.Unstructured, error) {
	return f.llmInferenceServices, nil
}

func (f *guardrailsFakeClient) CanListInferenceServices(_ context.Context, _ *kubernetes.RequestIdentity, _ string) (bool, error) {
	return f.allowList, nil
}

func (f *guardrailsFakeClient) CanListLLMInferenceServices(_ context.Context, _ *kubernetes.RequestIdentity, _ string) (bool, error) {
	return f.allowList, nil
}

func (f *guardrailsFakeClient) BearerToken() (string, error) {
	return "test-token", nil
}

func (f *guardrailsFakeClient) UpdateConfigMap(_ context.Context, namespace string, configMap *corev1.ConfigMap) (*corev1.ConfigMap, error) {
	for i := range f.configMaps {
		if f.configMaps[i].Namespace == namespace && f.configMaps[i].Name == configMap.Name {
			updated := *configMap
			updated.Namespace = namespace
			f.configMaps[i] = updated
			return &updated, nil
		}
	}
	return nil, apierrors.NewNotFound(schema.GroupResource{Group: "", Resource: "configmaps"}, configMap.Name)
}

func (f *guardrailsFakeClient) CanCreateConfigMaps(_ context.Context, _ *kubernetes.RequestIdentity, _ string) (bool, error) {
	return f.allowCreate && !f.denyCreateConfigMaps, nil
}

func (f *guardrailsFakeClient) CanUpdateConfigMaps(_ context.Context, _ *kubernetes.RequestIdentity, _, _ string) (bool, error) {
	return f.allowCreate, nil
}

func (f *guardrailsFakeClient) CanDeleteConfigMaps(_ context.Context, _ *kubernetes.RequestIdentity, _, _ string) (bool, error) {
	return f.allowDelete, nil
}

func (f *guardrailsFakeClient) CanGetConfigMap(_ context.Context, _ *kubernetes.RequestIdentity, _, _ string) (bool, error) {
	return f.allowList, nil
}

func (f *guardrailsFakeClient) CanGetNemoGuardrails(_ context.Context, _ *kubernetes.RequestIdentity, _, _ string) (bool, error) {
	return f.allowList, nil
}

func (f *guardrailsFakeClient) SelfSubjectAccessReview(_ context.Context, _ *kubernetes.RequestIdentity, _, _, _, _, _ string) (bool, error) {
	return f.genericReviewAllowed, nil
}

func (f *guardrailsFakeClient) GetRoute(_ context.Context, namespace, name string) (*unstructured.Unstructured, error) {
	for i := range f.routes {
		if f.routes[i].GetNamespace() == namespace && f.routes[i].GetName() == name {
			clone := f.routes[i]
			return &clone, nil
		}
	}
	return nil, apierrors.NewNotFound(schema.GroupResource{Group: "route.openshift.io", Resource: "routes"}, name)
}

func (f *guardrailsFakeClient) CanListConfigMaps(_ context.Context, _ *kubernetes.RequestIdentity, _ string) (bool, error) {
	return f.allowList, nil
}

func (f *guardrailsFakeClient) CanCreateNemoGuardrails(_ context.Context, _ *kubernetes.RequestIdentity, _ string) (bool, error) {
	return f.allowCreate, nil
}

func (f *guardrailsFakeClient) CreateConfigMap(_ context.Context, namespace string, configMap *corev1.ConfigMap) (*corev1.ConfigMap, error) {
	for i := range f.configMaps {
		if f.configMaps[i].Namespace == namespace && f.configMaps[i].Name == configMap.Name {
			return nil, apierrors.NewAlreadyExists(schema.GroupResource{Group: "", Resource: "configmaps"}, configMap.Name)
		}
	}
	created := *configMap
	created.Namespace = namespace
	f.configMaps = append(f.configMaps, created)
	return &created, nil
}

func (f *guardrailsFakeClient) CreateNemoGuardrails(_ context.Context, namespace string, cr *unstructured.Unstructured) (*unstructured.Unstructured, error) {
	for i := range f.nemoGuardrails {
		if f.nemoGuardrails[i].GetNamespace() == namespace && f.nemoGuardrails[i].GetName() == cr.GetName() {
			return nil, apierrors.NewAlreadyExists(schema.GroupResource{Group: "trustyai.opendatahub.io", Resource: "nemoguardrails"}, cr.GetName())
		}
	}
	created := *cr
	created.SetNamespace(namespace)
	f.nemoGuardrails = append(f.nemoGuardrails, created)
	return &created, nil
}

// guardrailsFakeFactory returns the preset client for both client paths.
type guardrailsFakeFactory struct {
	client kubernetes.KubernetesClientInterface
}

func (f *guardrailsFakeFactory) GetClient(_ context.Context) (kubernetes.KubernetesClientInterface, error) {
	return f.client, nil
}

func (f *guardrailsFakeFactory) GetInternalClient() (kubernetes.KubernetesClientInterface, error) {
	return f.client, nil
}

func (f *guardrailsFakeFactory) ExtractRequestIdentity(_ http.Header) (*kubernetes.RequestIdentity, error) {
	return &kubernetes.RequestIdentity{UserID: "test-user", Groups: []string{}}, nil
}

func (f *guardrailsFakeFactory) ValidateRequestIdentity(_ *kubernetes.RequestIdentity) error {
	return nil
}

func guardrailsTestConfigMaps() []corev1.ConfigMap {
	return []corev1.ConfigMap{
		{
			ObjectMeta: metav1.ObjectMeta{
				Namespace:         "redhat-ods-applications",
				Name:              "trustyai-service-operator-nemo-guardrails-default-pii",
				Labels:            map[string]string{"nemo-guardrails-config": "true"},
				CreationTimestamp: metav1.Now(),
			},
			Data: map[string]string{
				"config.yaml": "passthrough: true\nrails:\n  input:\n    flows:\n      - mask sensitive data on input\n",
			},
		},
		{
			// A dashboard-created configuration in the user's namespace.
			// It also carries the template label: the user-template clone
			// test reads it through the template path, and a ConfigMap
			// may legitimately appear in both roles.
			ObjectMeta: metav1.ObjectMeta{
				Namespace: "test-ns",
				Name:      "my-custom-guardrail",
				Labels: map[string]string{
					"opendatahub.io/guardrails-configuration": "true",
					"nemo-guardrails-config":                  "true",
				},
				CreationTimestamp: metav1.Now(),
			},
			Data: map[string]string{
				"config.yaml": "passthrough: true\nrails:\n  input:\n    flows:\n      - self check input\n",
			},
		},
	}
}

// testRouteHandler returns an OpenShift Route fixture for a guardrails
// server, publishing the given host.
func testRouteHandler(namespace, name, host string) unstructured.Unstructured {
	return unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": "route.openshift.io/v1",
		"kind":       "Route",
		"metadata":   map[string]interface{}{"namespace": namespace, "name": name},
		"spec":       map[string]interface{}{"host": host},
	}}
}

func guardrailsTestDeploymentCR() unstructured.Unstructured {
	return unstructured.Unstructured{
		Object: map[string]interface{}{
			"apiVersion": "trustyai.opendatahub.io/v1alpha1",
			"kind":       "NemoGuardrails",
			"metadata": map[string]interface{}{
				"namespace":         "test-ns",
				"name":              "my-guardrails",
				"creationTimestamp": "2026-01-15T10:30:00Z",
			},
			"spec": map[string]interface{}{
				"nemoConfigs": []interface{}{
					map[string]interface{}{
						"name":       "main-config",
						"configMaps": []interface{}{"guardrail-placeholder"},
						"default":    true,
					},
				},
				"env": []interface{}{
					map[string]interface{}{"name": "OPENAI_API_KEY", "value": "secret"},
				},
			},
			"status": map[string]interface{}{
				"phase": "Ready",
				"conditions": []interface{}{
					map[string]interface{}{"type": "DeploymentReady", "status": "True"},
				},
			},
		},
	}
}

// setupGuardrailsRequest builds an App wired to the fake client and performs
// the request, returning the recorded response and the decoded JSON body.
func setupGuardrailsRequest(t *testing.T, method, url string, allowList bool) (*httptest.ResponseRecorder, map[string]interface{}) {
	return setupGuardrailsRequestWithBody(t, method, url, allowList, false, nil)
}

func setupGuardrailsRequestWithBody(
	t *testing.T,
	method, url string,
	allowList, allowCreate bool,
	requestBody map[string]interface{},
) (*httptest.ResponseRecorder, map[string]interface{}) {
	t.Helper()

	client := &guardrailsFakeClient{
		configMaps:     guardrailsTestConfigMaps(),
		nemoGuardrails: []unstructured.Unstructured{guardrailsTestDeploymentCR()},
		allowList:      allowList,
		allowCreate:    allowCreate,
		allowDelete:    allowList,
	}

	app := &App{
		config: config.EnvConfig{
			AllowedOrigins:              []string{"*"},
			AuthMethod:                  config.AuthMethodUser,
			GuardrailsTemplateNamespace: "redhat-ods-applications",
		},
		logger:                  slog.New(slog.NewTextHandler(io.Discard, nil)),
		kubernetesClientFactory: &guardrailsFakeFactory{client: client},
		repositories:            repositories.NewRepositories(nil),
	}

	var reqBody io.Reader
	if requestBody != nil {
		encoded, err := json.Marshal(requestBody)
		require.NoError(t, err)
		reqBody = bytes.NewReader(encoded)
	}
	req, err := http.NewRequest(method, url, reqBody)
	require.NoError(t, err)
	req.Header.Set(constants.KubeflowUserIDHeader, "test-user")
	if requestBody != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	identity := &kubernetes.RequestIdentity{UserID: "test-user", Groups: []string{}}
	ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
	req = req.WithContext(ctx)

	recorder := httptest.NewRecorder()
	app.Routes().ServeHTTP(recorder, req)

	var body map[string]interface{}
	if recorder.Code == http.StatusOK || recorder.Code == http.StatusCreated {
		err = json.Unmarshal(recorder.Body.Bytes(), &body)
		require.NoError(t, err)
	}
	return recorder, body
}

func TestGetGuardrailTemplatesHandler(t *testing.T) {
	recorder, body := setupGuardrailsRequest(t, http.MethodGet, "/api/v1/guardrails/templates", true)

	require.Equal(t, http.StatusOK, recorder.Code)
	data, ok := body["data"].([]interface{})
	require.True(t, ok, "expected data array in response")
	require.Len(t, data, 1)

	template := data[0].(map[string]interface{})
	assert.Equal(t, "trustyai-service-operator-nemo-guardrails-default-pii", template["name"])
	assert.Equal(t, "redhat-ods-applications", template["namespace"])
}

func TestGetGuardrailTemplateHandler(t *testing.T) {
	recorder, body := setupGuardrailsRequest(t, http.MethodGet, "/api/v1/guardrails/templates/trustyai-service-operator-nemo-guardrails-default-pii", true)

	require.Equal(t, http.StatusOK, recorder.Code)
	data, ok := body["data"].(map[string]interface{})
	require.True(t, ok, "expected data object in response")
	assert.Equal(t, "trustyai-service-operator-nemo-guardrails-default-pii", data["name"])
	files, ok := data["files"].([]interface{})
	require.True(t, ok)
	require.Len(t, files, 1)
	assert.Equal(t, "config.yaml", files[0].(map[string]interface{})["key"])
}

func TestGetGuardrailTemplateHandlerNotFound(t *testing.T) {
	recorder, _ := setupGuardrailsRequest(t, http.MethodGet, "/api/v1/guardrails/templates/missing", true)
	assert.Equal(t, http.StatusNotFound, recorder.Code)
}

// newGuardrailsTestApp builds an App around the given fake client.
func newGuardrailsTestApp(client *guardrailsFakeClient) *App {
	return &App{
		config: config.EnvConfig{
			AllowedOrigins:              []string{"*"},
			AuthMethod:                  config.AuthMethodUser,
			GuardrailsTemplateNamespace: "redhat-ods-applications",
		},
		logger:                  slog.New(slog.NewTextHandler(io.Discard, nil)),
		kubernetesClientFactory: &guardrailsFakeFactory{client: client},
		repositories:            repositories.NewRepositories(nil),
	}
}

// guardrailsRawRequest issues a request with a raw body against the app.
func guardrailsRawRequest(t *testing.T, app *App, method, url string, body []byte) *httptest.ResponseRecorder {
	t.Helper()
	var reqBody io.Reader
	if body != nil {
		reqBody = bytes.NewReader(body)
	}
	req, err := http.NewRequest(method, url, reqBody)
	require.NoError(t, err)
	req.Header.Set(constants.KubeflowUserIDHeader, "test-user")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	ctx := context.WithValue(req.Context(), constants.RequestIdentityKey,
		&kubernetes.RequestIdentity{UserID: "test-user", Groups: []string{}})
	req = req.WithContext(ctx)
	recorder := httptest.NewRecorder()
	app.Routes().ServeHTTP(recorder, req)
	return recorder
}

func TestGetGuardrailConfigurationHandler(t *testing.T) {
	// Success: the configuration with its files.
	recorder, body := setupGuardrailsRequest(t, http.MethodGet,
		"/api/v1/guardrails/configurations/my-custom-guardrail?namespace=test-ns", true)
	require.Equal(t, http.StatusOK, recorder.Code)
	data, ok := body["data"].(map[string]interface{})
	require.True(t, ok, "expected data object in response")
	assert.Equal(t, "my-custom-guardrail", data["name"])
	files, ok := data["files"].([]interface{})
	require.True(t, ok)
	require.Len(t, files, 1)
	assert.Equal(t, "config.yaml", files[0].(map[string]interface{})["key"])

	// Not found.
	recorder, _ = setupGuardrailsRequest(t, http.MethodGet,
		"/api/v1/guardrails/configurations/missing?namespace=test-ns", true)
	assert.Equal(t, http.StatusNotFound, recorder.Code)

	// Permission denied: a caller who cannot list ConfigMaps gets 403,
	// not a server error.
	recorder, _ = setupGuardrailsRequest(t, http.MethodGet,
		"/api/v1/guardrails/configurations/my-custom-guardrail?namespace=test-ns", false)
	assert.Equal(t, http.StatusForbidden, recorder.Code)
}

func TestApplyGuardrailServerHandler(t *testing.T) {
	// Create: one atomic request carries the complete desired state.
	recorder, body := setupGuardrailsRequestWithBody(t, http.MethodPut,
		"/api/v1/guardrails/servers/my-new-server?namespace=test-ns", true, true,
		map[string]interface{}{
			"integrationMode": "gateway",
			"configurations": []map[string]interface{}{
				{"configurationName": "my-custom-guardrail", "default": true},
			},
		})
	require.Equal(t, http.StatusOK, recorder.Code)
	data, ok := body["data"].(map[string]interface{})
	require.True(t, ok, "expected data object in response")
	assert.Equal(t, "my-new-server", data["name"])

	// Validation failure: an empty configuration list is a client error.
	recorder, _ = setupGuardrailsRequestWithBody(t, http.MethodPut,
		"/api/v1/guardrails/servers/my-new-server?namespace=test-ns", true, true,
		map[string]interface{}{"configurations": []map[string]interface{}{}})
	assert.Equal(t, http.StatusBadRequest, recorder.Code)

	// Permission denied: neither create nor update permission.
	recorder, _ = setupGuardrailsRequestWithBody(t, http.MethodPut,
		"/api/v1/guardrails/servers/my-new-server?namespace=test-ns", true, false,
		map[string]interface{}{
			"configurations": []map[string]interface{}{
				{"configurationName": "my-custom-guardrail", "default": true},
			},
		})
	assert.Equal(t, http.StatusForbidden, recorder.Code)
}

func TestApplyGuardrailServerHandlerLeastPrivilege(t *testing.T) {
	// Server creation attaches existing configurations and creates no
	// ConfigMaps: a caller allowed to create servers but denied ConfigMap
	// creation must still pass the gate.
	client := &guardrailsFakeClient{
		configMaps:           guardrailsTestConfigMaps(),
		allowList:            true,
		allowCreate:          true,
		denyCreateConfigMaps: true,
	}
	app := newGuardrailsTestApp(client)
	requestBody := []byte(`{"integrationMode":"gateway","configurations":[{"configurationName":"my-custom-guardrail","default":true}]}`)
	recorder := guardrailsRawRequest(t, app, http.MethodPut,
		"/api/v1/guardrails/servers/least-privilege-server?namespace=test-ns", requestBody)
	require.Equal(t, http.StatusOK, recorder.Code,
		"a caller without ConfigMap creation may create a server from existing configurations")
}

func TestSetDefaultGuardrailConfigHandler(t *testing.T) {
	// Success: the default designation moves to the named configuration.
	recorder, body := setupGuardrailsRequestWithBody(t, http.MethodPut,
		"/api/v1/guardrails/servers/my-guardrails/default?namespace=test-ns", true, true,
		map[string]interface{}{"configId": "main-config"})
	require.Equal(t, http.StatusOK, recorder.Code)
	data, ok := body["data"].(map[string]interface{})
	require.True(t, ok, "expected data object in response")
	assert.Equal(t, "my-guardrails", data["name"])

	// Move the default between two configurations: start with two,
	// main-config default; select the other and assert the stored
	// server marks it default and clears main-config — returning the
	// unchanged server cannot pass.
	twoConfigs := []unstructured.Unstructured{guardrailsTestDeploymentCR()}
	twoEntries, _, err := unstructured.NestedSlice(twoConfigs[0].Object, "spec", "nemoConfigs")
	require.NoError(t, err)
	twoEntries = append(twoEntries, map[string]interface{}{
		"name":       "second-config",
		"configMaps": []interface{}{"config-b"},
		"default":    false,
	})
	require.NoError(t, unstructured.SetNestedSlice(twoConfigs[0].Object, twoEntries, "spec", "nemoConfigs"))
	twoClient := &guardrailsFakeClient{
		configMaps:     guardrailsTestConfigMaps(),
		nemoGuardrails: twoConfigs,
		allowList:      true,
		allowCreate:    true,
	}
	twoApp := newGuardrailsTestApp(twoClient)
	recorder = guardrailsRawRequest(t, twoApp, http.MethodPut,
		"/api/v1/guardrails/servers/my-guardrails/default?namespace=test-ns",
		[]byte(`{"configId":"second-config"}`))
	require.Equal(t, http.StatusOK, recorder.Code)
	updatedEntries, _, err := unstructured.NestedSlice(twoClient.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.NoError(t, err)
	require.Len(t, updatedEntries, 2)
	for _, e := range updatedEntries {
		entry := e.(map[string]interface{})
		if entry["name"] == "second-config" {
			assert.Equal(t, true, entry["default"], "the selected configuration is the default")
		} else {
			isDefault, _ := entry["default"].(bool)
			assert.False(t, isDefault, "main-config's default flag is cleared")
		}
	}

	// Unknown configuration on the server.
	recorder, _ = setupGuardrailsRequestWithBody(t, http.MethodPut,
		"/api/v1/guardrails/servers/my-guardrails/default?namespace=test-ns", true, true,
		map[string]interface{}{"configId": "missing-config"})
	assert.Equal(t, http.StatusNotFound, recorder.Code)

	// Permission denied.
	recorder, _ = setupGuardrailsRequestWithBody(t, http.MethodPut,
		"/api/v1/guardrails/servers/my-guardrails/default?namespace=test-ns", true, false,
		map[string]interface{}{"configId": "main-config"})
	assert.Equal(t, http.StatusForbidden, recorder.Code)
}

func TestRemoveGuardrailServerConfigHandler(t *testing.T) {
	// Removing the last configuration deletes the server: 204. (The
	// remove gate needs both update and delete permission.)
	recorder, _ := setupGuardrailsRequestWithBody(t, http.MethodDelete,
		"/api/v1/guardrails/servers/my-guardrails/configs/main-config?namespace=test-ns", true, true, nil)
	assert.Equal(t, http.StatusNoContent, recorder.Code)

	// Permission denied.
	recorder, _ = setupGuardrailsRequestWithBody(t, http.MethodDelete,
		"/api/v1/guardrails/servers/my-guardrails/configs/main-config?namespace=test-ns", true, false, nil)
	assert.Equal(t, http.StatusForbidden, recorder.Code)

	// Detach on a multi-config server: 200 with the updated server.
	cr := guardrailsTestDeploymentCR()
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, []interface{}{
		map[string]interface{}{
			"name":       "main-config",
			"configMaps": []interface{}{"guardrail-placeholder"},
			"default":    true,
		},
		map[string]interface{}{
			"name":       "other-config",
			"configMaps": []interface{}{"my-custom-guardrail"},
			"default":    false,
		},
	}, "spec", "nemoConfigs"))
	client := &guardrailsFakeClient{
		configMaps:     guardrailsTestConfigMaps(),
		nemoGuardrails: []unstructured.Unstructured{cr},
		allowList:      true,
		allowCreate:    true,
		allowDelete:    true,
	}
	app := newGuardrailsTestApp(client)
	recorder = guardrailsRawRequest(t, app, http.MethodDelete,
		"/api/v1/guardrails/servers/my-guardrails/configs/main-config?namespace=test-ns", nil)
	require.Equal(t, http.StatusOK, recorder.Code)
	remaining, _, err := unstructured.NestedSlice(client.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.NoError(t, err)
	require.Len(t, remaining, 1)
	assert.Equal(t, "other-config", remaining[0].(map[string]interface{})["name"])
}

func TestTestGuardrailServerConfigHandlerRefusedInInternalMode(t *testing.T) {
	// Testing forwards the requester's credential to the guardrail
	// workload; in internal mode that credential is the backend's own,
	// so the operation is refused outright.
	cr := guardrailsTestDeploymentCR()
	cr.Object["status"] = map[string]interface{}{
		"phase":    "Ready",
		"endpoint": "https://my-guardrails.test-ns.svc.cluster.local",
		"conditions": []interface{}{
			map[string]interface{}{"type": "DeploymentReady", "status": "True"},
		},
	}
	client := &guardrailsFakeClient{
		nemoGuardrails: []unstructured.Unstructured{cr},
		allowList:      true,
	}
	app := newGuardrailsTestApp(client)
	app.config.AuthMethod = config.AuthMethodInternal
	recorder := guardrailsRawRequest(t, app, http.MethodPost,
		"/api/v1/guardrails/servers/my-guardrails/configs/main-config/test?namespace=test-ns",
		[]byte(`{"message":"hello"}`))
	assert.Equal(t, http.StatusForbidden, recorder.Code)
	assert.Contains(t, recorder.Body.String(), "Access forbidden")
}

func TestApplyGuardrailServerHandlerMatchingVerbPermission(t *testing.T) {
	// The permission must match the operation the server's existence
	// requires: a create-only caller cannot replace an existing server,
	// and an update-only caller cannot create one.
	requestBody := []byte(`{"configurations":[{"configurationName":"my-custom-guardrail","default":true}]}`)

	// Existing server + create-only (update denied): 403, CR untouched.
	updateDenied := false
	existing := &guardrailsFakeClient{
		configMaps:           guardrailsTestConfigMaps(),
		nemoGuardrails:       []unstructured.Unstructured{guardrailsTestDeploymentCR()},
		allowList:            true,
		allowCreate:          true,
		denyCreateConfigMaps: true,
		allowUpdateOverride:  &updateDenied,
	}
	// Snapshot the original spec so the comparison after the denied
	// request proves the handler did not replace it — the entry count
	// alone would not catch a same-count replacement. JSON round-trip
	// gives an independent copy (NestedSlice returns a live view).
	originalSpecJSON, err := json.Marshal(existing.nemoGuardrails[0].Object["spec"])
	require.NoError(t, err)
	app := newGuardrailsTestApp(existing)
	recorder := guardrailsRawRequest(t, app, http.MethodPut,
		"/api/v1/guardrails/servers/my-guardrails?namespace=test-ns", requestBody)
	assert.Equal(t, http.StatusForbidden, recorder.Code)
	assert.Contains(t, recorder.Body.String(), "Access forbidden")
	entries, _, err := unstructured.NestedSlice(existing.nemoGuardrails[0].Object, "spec", "nemoConfigs")
	require.NoError(t, err)
	require.Len(t, entries, 1, "the existing server was not modified")
	updatedSpecJSON, err := json.Marshal(existing.nemoGuardrails[0].Object["spec"])
	require.NoError(t, err)
	assert.JSONEq(t, string(originalSpecJSON), string(updatedSpecJSON),
		"the stored spec is identical to the pre-request snapshot")

	// Absent server + update-only (create denied): 403.
	createDenied := false
	absent := &guardrailsFakeClient{
		configMaps:          guardrailsTestConfigMaps(),
		allowList:           true,
		allowCreate:         false,
		allowUpdateOverride: &createDenied,
	}
	createDenied = true
	app = newGuardrailsTestApp(absent)
	recorder = guardrailsRawRequest(t, app, http.MethodPut,
		"/api/v1/guardrails/servers/my-new-server?namespace=test-ns", requestBody)
	assert.Equal(t, http.StatusForbidden, recorder.Code)
	assert.Contains(t, recorder.Body.String(), "Access forbidden")
	assert.Len(t, absent.nemoGuardrails, 0, "no server was created")
}

func TestGetGuardrailTemplateHandlerUserNamespaceRequiresGet(t *testing.T) {
	// A template read from a non-platform namespace requires get
	// permission on that specific ConfigMap — catalog access does not
	// authorize reading an arbitrary namespace's guardrail files.
	client := &guardrailsFakeClient{
		configMaps: guardrailsTestConfigMaps(),
		allowList:  false, // CanGetConfigMap denied
	}
	app := newGuardrailsTestApp(client)
	recorder := guardrailsRawRequest(t, app, http.MethodGet,
		"/api/v1/guardrails/templates/my-custom-guardrail?namespace=test-ns", nil)
	assert.Equal(t, http.StatusForbidden, recorder.Code)
	assert.NotContains(t, recorder.Body.String(), "config.yaml",
		"the template contents must not be served without get permission on the source")
}

func TestCreateConfigurationCloneRequiresGetOnSourceTemplate(t *testing.T) {
	// Cloning from a template outside the platform catalog requires get
	// permission on the source ConfigMap — the destination permission
	// does not authorize reading the source.
	client := &guardrailsFakeClient{
		configMaps:  guardrailsTestConfigMaps(),
		allowList:   true,
		allowCreate: true,
	}
	client.allowList = false // CanGetConfigMap denied for the source
	app := newGuardrailsTestApp(client)
	recorder := guardrailsRawRequest(t, app, http.MethodPost,
		"/api/v1/guardrails/configurations",
		[]byte(`{"name":"cloned","namespace":"test-ns","templateName":"my-custom-guardrail","templateNamespace":"test-ns"}`))
	assert.Equal(t, http.StatusForbidden, recorder.Code)
	assert.Contains(t, recorder.Body.String(), "Access forbidden")
}

func TestGuardrailHandlersRejectOversizedBody(t *testing.T) {
	// Request bodies are capped before any buffering or authorization:
	// an oversized body is a 413, not memory pressure.
	client := &guardrailsFakeClient{
		configMaps:  guardrailsTestConfigMaps(),
		allowList:   true,
		allowCreate: true,
	}
	app := newGuardrailsTestApp(client)
	big := bytes.Repeat([]byte("a"), 2<<20) // 2 MiB, over the 1 MiB cap
	recorder := guardrailsRawRequest(t, app, http.MethodPut,
		"/api/v1/guardrails/servers/my-new-server?namespace=test-ns", big)
	assert.Equal(t, http.StatusRequestEntityTooLarge, recorder.Code)
}

func TestGetGuardrailTemplatesHandlerRejectsUnauthenticatedCaller(t *testing.T) {
	// Catalog reads use the BFF's own credentials; the requester's token
	// must be verified first, or any Authorization header value would
	// fetch catalog data.
	client := &guardrailsFakeClient{
		configMaps:  guardrailsTestConfigMaps(),
		allowList:   true,
		rejectToken: true,
	}
	app := &App{
		config: config.EnvConfig{
			AllowedOrigins:              []string{"*"},
			AuthMethod:                  config.AuthMethodUser,
			GuardrailsTemplateNamespace: "redhat-ods-applications",
		},
		logger:                  slog.New(slog.NewTextHandler(io.Discard, nil)),
		kubernetesClientFactory: &guardrailsFakeFactory{client: client},
		repositories:            repositories.NewRepositories(nil),
	}
	req, err := http.NewRequest(http.MethodGet, "/api/v1/guardrails/templates", nil)
	require.NoError(t, err)
	req.Header.Set(constants.KubeflowUserIDHeader, "test-user")
	ctx := context.WithValue(req.Context(), constants.RequestIdentityKey,
		&kubernetes.RequestIdentity{UserID: "test-user", Groups: []string{}})
	req = req.WithContext(ctx)
	recorder := httptest.NewRecorder()
	app.Routes().ServeHTTP(recorder, req)

	require.Equal(t, http.StatusUnauthorized, recorder.Code)
	assert.NotContains(t, recorder.Body.String(), "trustyai-service-operator",
		"catalog contents must not be served to an unauthenticated caller")
}

func TestGetGuardrailTemplateHandlerRejectsUnauthenticatedCaller(t *testing.T) {
	client := &guardrailsFakeClient{
		configMaps:  guardrailsTestConfigMaps(),
		allowList:   true,
		rejectToken: true,
	}
	app := &App{
		config: config.EnvConfig{
			AllowedOrigins:              []string{"*"},
			AuthMethod:                  config.AuthMethodUser,
			GuardrailsTemplateNamespace: "redhat-ods-applications",
		},
		logger:                  slog.New(slog.NewTextHandler(io.Discard, nil)),
		kubernetesClientFactory: &guardrailsFakeFactory{client: client},
		repositories:            repositories.NewRepositories(nil),
	}
	req, err := http.NewRequest(http.MethodGet,
		"/api/v1/guardrails/templates/trustyai-service-operator-nemo-guardrails-default-pii", nil)
	require.NoError(t, err)
	req.Header.Set(constants.KubeflowUserIDHeader, "test-user")
	ctx := context.WithValue(req.Context(), constants.RequestIdentityKey,
		&kubernetes.RequestIdentity{UserID: "test-user", Groups: []string{}})
	req = req.WithContext(ctx)
	recorder := httptest.NewRecorder()
	app.Routes().ServeHTTP(recorder, req)

	require.Equal(t, http.StatusUnauthorized, recorder.Code)
	assert.NotContains(t, recorder.Body.String(), "config.yaml",
		"platform template contents must not be served to an unauthenticated caller")
}

func TestGetGuardrailServersHandler(t *testing.T) {
	recorder, body := setupGuardrailsRequest(t, http.MethodGet, "/api/v1/guardrails/servers?namespace=test-ns", true)

	require.Equal(t, http.StatusOK, recorder.Code)
	data, ok := body["data"].([]interface{})
	require.True(t, ok, "expected data array in response")
	require.Len(t, data, 1)

	deployment := data[0].(map[string]interface{})
	assert.Equal(t, "my-guardrails", deployment["name"])
	assert.Equal(t, "Ready", deployment["phase"])
	assert.Equal(t, true, deployment["ready"])
}

func TestGetGuardrailServersHandlerMainModel(t *testing.T) {
	// A config-side main model entry surfaces as the deployment's mainModel.
	client := &guardrailsFakeClient{
		configMaps: []corev1.ConfigMap{
			{
				ObjectMeta: metav1.ObjectMeta{Namespace: "test-ns", Name: "guardrail-placeholder"},
				Data: map[string]string{
					"config.yaml": "models:\n  - type: main\n    engine: openai\n    model: my-model\n",
				},
			},
		},
		nemoGuardrails: []unstructured.Unstructured{guardrailsTestDeploymentCR()},
		allowList:      true,
	}

	recorder, body := performGuardrailsRequest(t, client, http.MethodGet, "/api/v1/guardrails/servers?namespace=test-ns", nil)
	require.Equal(t, http.StatusOK, recorder.Code)
	data, ok := body["data"].([]interface{})
	require.True(t, ok, "expected data array in response")
	require.Len(t, data, 1)

	server := data[0].(map[string]interface{})
	configs, ok := server["configs"].([]interface{})
	require.True(t, ok, "expected configs array")
	require.Len(t, configs, 1)
	config := configs[0].(map[string]interface{})
	assert.Equal(t, true, config["modelWired"])
	assert.Equal(t, "my-model", config["mainModel"])
	assert.Equal(t, true, config["checksOnly"], "classifier-only rails need no model")
}

func TestGetGuardrailServersHandlerForbidden(t *testing.T) {
	recorder, _ := setupGuardrailsRequest(t, http.MethodGet, "/api/v1/guardrails/servers?namespace=test-ns", false)
	assert.Equal(t, http.StatusForbidden, recorder.Code)
}

func TestGetGuardrailServersHandlerMissingNamespace(t *testing.T) {
	// The list route (no name segment) — exercises the missing-namespace
	// branch on the collection handler itself.
	recorder, _ := setupGuardrailsRequest(t, http.MethodGet, "/api/v1/guardrails/servers", true)
	assert.Equal(t, http.StatusBadRequest, recorder.Code)

	// The detail route rejects the missing namespace too.
	recorder, _ = setupGuardrailsRequest(t, http.MethodGet, "/api/v1/guardrails/servers/my-guardrails", true)
	assert.Equal(t, http.StatusBadRequest, recorder.Code)
}

func TestGetGuardrailServerHandler(t *testing.T) {
	recorder, body := setupGuardrailsRequest(t, http.MethodGet, "/api/v1/guardrails/servers/my-guardrails?namespace=test-ns", true)

	require.Equal(t, http.StatusOK, recorder.Code)
	data, ok := body["data"].(map[string]interface{})
	require.True(t, ok, "expected data object in response")
	assert.Equal(t, "my-guardrails", data["name"])

	envVarNames, ok := data["envVarNames"].([]interface{})
	require.True(t, ok)
	assert.Equal(t, []interface{}{"OPENAI_API_KEY"}, envVarNames)
}

func TestGetGuardrailServerHandlerNotFound(t *testing.T) {
	recorder, _ := setupGuardrailsRequest(t, http.MethodGet, "/api/v1/guardrails/servers/missing?namespace=test-ns", true)
	assert.Equal(t, http.StatusNotFound, recorder.Code)
}

// Compile-time guard: the handlers must match the httprouter handle signature.
var (
	_ httprouter.Handle = (*App)(nil).GetGuardrailTemplatesHandler
	_ httprouter.Handle = (*App)(nil).GetGuardrailServersHandler
)

func TestCreateGuardrailConfigurationFromTemplateHandler(t *testing.T) {
	body := map[string]interface{}{
		"name":         "new-guardrail",
		"namespace":    "test-ns",
		"templateName": "trustyai-service-operator-nemo-guardrails-default-pii",
	}
	recorder, responseBody := setupGuardrailsRequestWithBody(
		t, http.MethodPost, "/api/v1/guardrails/configurations", true, true, body)

	require.Equal(t, http.StatusCreated, recorder.Code)
	data, ok := responseBody["data"].(map[string]interface{})
	require.True(t, ok, "expected data object in response")
	assert.Equal(t, "new-guardrail", data["name"])
	assert.Equal(t, "test-ns", data["namespace"])
}

func TestCreateConfigurationFromTemplateHandlerForbidden(t *testing.T) {
	body := map[string]interface{}{
		"name":         "new-guardrail",
		"namespace":    "test-ns",
		"templateName": "trustyai-service-operator-nemo-guardrails-default-pii",
	}
	recorder, _ := setupGuardrailsRequestWithBody(
		t, http.MethodPost, "/api/v1/guardrails/configurations", true, false, body)
	assert.Equal(t, http.StatusForbidden, recorder.Code)
}

func TestCreateConfigurationFromTemplateHandlerInvalidName(t *testing.T) {
	body := map[string]interface{}{
		"name":         "new-guardrail",
		"namespace":    "test-ns",
		"templateName": "trustyai-service-operator-nemo-guardrails-default-pii",
	}
	recorder, _ := setupGuardrailsRequestWithBody(
		t, http.MethodPost, "/api/v1/guardrails/servers/Invalid Name/configs?namespace=test-ns", true, true, body)
	assert.Equal(t, http.StatusBadRequest, recorder.Code)
}

func TestCreateConfigurationHandlerInvalidName(t *testing.T) {
	// Clone-name validation on the configuration create route: an
	// invalid body name is rejected with an error identifying it.
	body := map[string]interface{}{
		"name":              "Invalid Name",
		"namespace":         "test-ns",
		"templateName":      "trustyai-service-operator-nemo-guardrails-default-pii",
		"templateNamespace": "redhat-ods-applications",
	}
	recorder, _ := setupGuardrailsRequestWithBody(
		t, http.MethodPost, "/api/v1/guardrails/configurations", true, true, body)
	assert.Equal(t, http.StatusBadRequest, recorder.Code)
	assert.Contains(t, recorder.Body.String(), "Invalid Name")
}

func TestCreateConfigurationFromTemplateHandlerMissingFields(t *testing.T) {
	body := map[string]interface{}{
		"name": "new-guardrail",
	}
	recorder, _ := setupGuardrailsRequestWithBody(
		t, http.MethodPost, "/api/v1/guardrails/configurations", true, true, body)
	assert.Equal(t, http.StatusBadRequest, recorder.Code)
}

func TestCreateConfigurationFromTemplateHandlerMissingTemplate(t *testing.T) {
	body := map[string]interface{}{
		"name":         "new-guardrail",
		"namespace":    "test-ns",
		"templateName": "missing-template",
	}
	recorder, _ := setupGuardrailsRequestWithBody(
		t, http.MethodPost, "/api/v1/guardrails/configurations", true, true, body)
	assert.Equal(t, http.StatusNotFound, recorder.Code)
}

func TestAttachConfigurationToServerHandlerAlreadyExists(t *testing.T) {
	// my-guardrails already hosts the main-config configuration via
	// guardrailsTestDeploymentCR; attaching the same id conflicts.
	client := &guardrailsFakeClient{
		configMaps: []corev1.ConfigMap{{
			ObjectMeta: metav1.ObjectMeta{Namespace: "test-ns", Name: "main-config"},
			Data:       map[string]string{"config.yaml": "passthrough: true\n"},
		}},
		nemoGuardrails: []unstructured.Unstructured{guardrailsTestDeploymentCR()},
		allowList:      true,
		allowCreate:    true,
	}
	body := map[string]interface{}{
		"configId":          "main-config",
		"configurationName": "main-config",
	}
	recorder, _ := performGuardrailsRequest(t, client, http.MethodPost, "/api/v1/guardrails/servers/my-guardrails/configs?namespace=test-ns", body)
	assert.Equal(t, http.StatusConflict, recorder.Code)
}

func TestCreateConfigurationFromTemplateFromUserTemplate(t *testing.T) {
	body := map[string]interface{}{
		"name":              "new-guardrail",
		"namespace":         "test-ns",
		"templateName":      "my-custom-guardrail",
		"templateNamespace": "test-ns",
	}
	recorder, responseBody := setupGuardrailsRequestWithBody(
		t, http.MethodPost, "/api/v1/guardrails/configurations", true, true, body)

	require.Equal(t, http.StatusCreated, recorder.Code)
	data, ok := responseBody["data"].(map[string]interface{})
	require.True(t, ok, "expected data object in response")
	assert.Equal(t, "new-guardrail", data["name"])
}

func (f *guardrailsFakeClient) DeleteNemoGuardrails(_ context.Context, namespace string, name, uid, resourceVersion string) error {
	for i, item := range f.nemoGuardrails {
		if item.GetNamespace() == namespace && item.GetName() == name {
			// Model the apiserver's precondition semantics: a delete
			// carrying a UID or resource version fails with a conflict
			// when the stored resource changed in between.
			if uid != "" && string(item.GetUID()) != uid {
				return apierrors.NewConflict(schema.GroupResource{Group: "trustyai.opendatahub.io", Resource: "nemoguardrails"}, name, errors.New("uid precondition mismatch"))
			}
			if resourceVersion != "" && item.GetResourceVersion() != resourceVersion {
				return apierrors.NewConflict(schema.GroupResource{Group: "trustyai.opendatahub.io", Resource: "nemoguardrails"}, name, errors.New("resource version precondition mismatch"))
			}
			f.nemoGuardrails = append(f.nemoGuardrails[:i], f.nemoGuardrails[i+1:]...)
			return nil
		}
	}
	return apierrors.NewNotFound(schema.GroupResource{Group: "trustyai.opendatahub.io", Resource: "nemoguardrails"}, name)
}

func (f *guardrailsFakeClient) DeleteConfigMap(_ context.Context, namespace string, name string) error {
	for i, cm := range f.configMaps {
		if cm.Namespace == namespace && cm.Name == name {
			f.configMaps = append(f.configMaps[:i], f.configMaps[i+1:]...)
			return nil
		}
	}
	return apierrors.NewNotFound(schema.GroupResource{Group: "", Resource: "configmaps"}, name)
}

func (f *guardrailsFakeClient) CanDeleteNemoGuardrails(_ context.Context, _ *kubernetes.RequestIdentity, _, _ string) (bool, error) {
	return f.allowDelete, nil
}

func (f *guardrailsFakeClient) CanUpdateNemoGuardrails(_ context.Context, _ *kubernetes.RequestIdentity, _, _ string) (bool, error) {
	if f.allowUpdateOverride != nil {
		return *f.allowUpdateOverride, nil
	}
	return f.allowCreate, nil
}

func (f *guardrailsFakeClient) UpdateNemoGuardrails(_ context.Context, _ string, cr *unstructured.Unstructured) (*unstructured.Unstructured, error) {
	for i, item := range f.nemoGuardrails {
		if item.GetName() == cr.GetName() {
			f.nemoGuardrails[i] = *cr
			return cr, nil
		}
	}
	return nil, apierrors.NewNotFound(schema.GroupResource{Group: "trustyai.opendatahub.io", Resource: "nemoguardrails"}, cr.GetName())
}

func TestDeleteGuardrailServerHandler(t *testing.T) {
	// allowDelete needs wiring into the setup helper; use a custom client.
	client := &guardrailsFakeClient{
		configMaps:     guardrailsTestConfigMaps(),
		nemoGuardrails: []unstructured.Unstructured{guardrailsTestDeploymentCR()},
		allowList:      true,
		allowDelete:    true,
	}

	app := &App{
		config: config.EnvConfig{
			AllowedOrigins:              []string{"*"},
			AuthMethod:                  config.AuthMethodUser,
			GuardrailsTemplateNamespace: "redhat-ods-applications",
		},
		logger:                  slog.New(slog.NewTextHandler(io.Discard, nil)),
		kubernetesClientFactory: &guardrailsFakeFactory{client: client},
		repositories:            repositories.NewRepositories(nil),
	}

	req, err := http.NewRequest(http.MethodDelete, "/api/v1/guardrails/servers/my-guardrails?namespace=test-ns", http.NoBody)
	require.NoError(t, err)
	req.Header.Set(constants.KubeflowUserIDHeader, "test-user")

	identity := &kubernetes.RequestIdentity{UserID: "test-user", Groups: []string{}}
	ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
	req = req.WithContext(ctx)

	recorder := httptest.NewRecorder()
	app.Routes().ServeHTTP(recorder, req)

	require.Equal(t, http.StatusNoContent, recorder.Code)
	assert.Empty(t, client.nemoGuardrails)
}

func TestDeleteGuardrailServerHandlerForbidden(t *testing.T) {
	client := &guardrailsFakeClient{
		configMaps:     guardrailsTestConfigMaps(),
		nemoGuardrails: []unstructured.Unstructured{guardrailsTestDeploymentCR()},
		allowList:      true,
		allowDelete:    false,
	}

	app := &App{
		config: config.EnvConfig{
			AllowedOrigins:              []string{"*"},
			AuthMethod:                  config.AuthMethodUser,
			GuardrailsTemplateNamespace: "redhat-ods-applications",
		},
		logger:                  slog.New(slog.NewTextHandler(io.Discard, nil)),
		kubernetesClientFactory: &guardrailsFakeFactory{client: client},
		repositories:            repositories.NewRepositories(nil),
	}

	req, err := http.NewRequest(http.MethodDelete, "/api/v1/guardrails/servers/my-guardrails?namespace=test-ns", http.NoBody)
	require.NoError(t, err)
	req.Header.Set(constants.KubeflowUserIDHeader, "test-user")

	identity := &kubernetes.RequestIdentity{UserID: "test-user", Groups: []string{}}
	ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
	req = req.WithContext(ctx)

	recorder := httptest.NewRecorder()
	app.Routes().ServeHTTP(recorder, req)

	assert.Equal(t, http.StatusForbidden, recorder.Code)
	assert.Len(t, client.nemoGuardrails, 1)
}

func TestDeleteGuardrailServerHandlerNotFound(t *testing.T) {
	recorder, _ := setupGuardrailsRequest(
		t, http.MethodDelete, "/api/v1/guardrails/servers/missing?namespace=test-ns", true)
	assert.Equal(t, http.StatusNotFound, recorder.Code)
}

// performGuardrailsRequest runs a request against an App wired to the given
// fake client and returns the recorder, the decoded body, and the client.
// performGuardrailsRequestWithLocal runs a request against an App whose
// repository carries local-development overrides — used to make upstream
// guardrail failures deterministic (a dial map pointing at a closed local
// port fails instantly instead of depending on DNS behavior).
func performGuardrailsRequestWithLocal(
	t *testing.T,
	client *guardrailsFakeClient,
	method, url string,
	requestBody map[string]interface{},
	local *repositories.GuardrailsLocalConfig,
) *httptest.ResponseRecorder {
	t.Helper()

	app := &App{
		config: config.EnvConfig{
			AllowedOrigins:              []string{"*"},
			AuthMethod:                  config.AuthMethodUser,
			GuardrailsTemplateNamespace: "redhat-ods-applications",
		},
		logger:                  slog.New(slog.NewTextHandler(io.Discard, nil)),
		kubernetesClientFactory: &guardrailsFakeFactory{client: client},
		repositories:            repositories.NewRepositories(local),
	}

	var reqBody io.Reader
	if requestBody != nil {
		encoded, err := json.Marshal(requestBody)
		require.NoError(t, err)
		reqBody = bytes.NewReader(encoded)
	}
	req, err := http.NewRequest(method, url, reqBody)
	require.NoError(t, err)
	req.Header.Set(constants.KubeflowUserIDHeader, "test-user")
	if requestBody != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	ctx := context.WithValue(req.Context(), constants.RequestIdentityKey,
		&kubernetes.RequestIdentity{UserID: "test-user", Groups: []string{}})
	req = req.WithContext(ctx)
	recorder := httptest.NewRecorder()
	app.Routes().ServeHTTP(recorder, req)
	return recorder
}

func performGuardrailsRequest(
	t *testing.T,
	client kubernetes.KubernetesClientInterface,
	method, url string,
	requestBody map[string]interface{},
) (*httptest.ResponseRecorder, map[string]interface{}) {
	t.Helper()

	app := &App{
		config: config.EnvConfig{
			AllowedOrigins:              []string{"*"},
			AuthMethod:                  config.AuthMethodUser,
			GuardrailsTemplateNamespace: "redhat-ods-applications",
		},
		logger:                  slog.New(slog.NewTextHandler(io.Discard, nil)),
		kubernetesClientFactory: &guardrailsFakeFactory{client: client},
		repositories:            repositories.NewRepositories(nil),
	}

	var reqBody io.Reader
	if requestBody != nil {
		encoded, err := json.Marshal(requestBody)
		require.NoError(t, err)
		reqBody = bytes.NewReader(encoded)
	}
	req, err := http.NewRequest(method, url, reqBody)
	require.NoError(t, err)
	req.Header.Set(constants.KubeflowUserIDHeader, "test-user")
	if requestBody != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	identity := &kubernetes.RequestIdentity{UserID: "test-user", Groups: []string{}}
	ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
	req = req.WithContext(ctx)

	recorder := httptest.NewRecorder()
	app.Routes().ServeHTTP(recorder, req)

	var body map[string]interface{}
	if recorder.Code == http.StatusOK || recorder.Code == http.StatusCreated {
		err = json.Unmarshal(recorder.Body.Bytes(), &body)
		require.NoError(t, err)
	}
	return recorder, body
}

func guardrailsTestInferenceServices() []unstructured.Unstructured {
	return []unstructured.Unstructured{
		{
			Object: map[string]interface{}{
				"apiVersion": "serving.kserve.io/v1beta1",
				"kind":       "InferenceService",
				"metadata": map[string]interface{}{
					"namespace": "test-ns",
					"name":      "frauddetection",
					"annotations": map[string]interface{}{
						"security.opendatahub.io/enable-auth": "true",
					},
				},
				"status": map[string]interface{}{
					"address": map[string]interface{}{"url": "https://frauddetection-predictor.test-ns.svc.cluster.local:8080"},
					"conditions": []interface{}{
						map[string]interface{}{"type": "Ready", "status": "True"},
					},
				},
			},
		},
	}
}

func TestGetServingModelsHandler(t *testing.T) {
	client := &guardrailsFakeClient{
		inferenceServices: guardrailsTestInferenceServices(),
		allowList:         true,
	}

	recorder, body := performGuardrailsRequest(t, client, http.MethodGet, "/api/v1/models?namespace=test-ns", nil)
	require.Equal(t, http.StatusOK, recorder.Code)

	data, ok := body["data"].([]interface{})
	require.True(t, ok, "expected data array in response")
	require.Len(t, data, 1)

	model := data[0].(map[string]interface{})
	assert.Equal(t, "frauddetection", model["name"])
	assert.Equal(t, "InferenceService", model["kind"])
	assert.Equal(t, "https://frauddetection-predictor.test-ns.svc.cluster.local:8080/v1", model["endpoint"])
	assert.Equal(t, true, model["ready"])
}

func TestGetServingModelsHandlerForbidden(t *testing.T) {
	client := &guardrailsFakeClient{
		inferenceServices: guardrailsTestInferenceServices(),
		allowList:         false,
	}

	recorder, _ := performGuardrailsRequest(t, client, http.MethodGet, "/api/v1/models?namespace=test-ns", nil)
	assert.Equal(t, http.StatusForbidden, recorder.Code)
}

func TestGetServingModelsHandlerMissingNamespace(t *testing.T) {
	client := &guardrailsFakeClient{allowList: true}
	recorder, _ := performGuardrailsRequest(t, client, http.MethodGet, "/api/v1/models", nil)
	assert.Equal(t, http.StatusBadRequest, recorder.Code)
}

func TestCreateConfigurationFromTemplateHandlerWithModel(t *testing.T) {
	client := &guardrailsFakeClient{
		configMaps:  guardrailsTestConfigMaps(),
		allowList:   true,
		allowCreate: true,
	}

	requestBody := map[string]interface{}{
		"name":         "wired-guardrail",
		"namespace":    "test-ns",
		"templateName": "trustyai-service-operator-nemo-guardrails-default-pii",
		"model": map[string]interface{}{
			"name":     "my-model",
			"endpoint": "https://my-model.test-ns.svc.cluster.local:8000",
		},
	}
	recorder, body := performGuardrailsRequest(t, client, http.MethodPost, "/api/v1/guardrails/configurations", requestBody)
	require.Equal(t, http.StatusCreated, recorder.Code)

	data, ok := body["data"].(map[string]interface{})
	require.True(t, ok)
	assert.Equal(t, "wired-guardrail", data["name"])
	assert.Equal(t, "test-ns", data["namespace"])

	// The CR carries the model wiring environment variables.
	// The from-template flow creates no server, only a configuration.
	// The from-template flow does not create or modify any server.

	// The copied ConfigMap's config.yaml gained a main model entry.
	var copied *corev1.ConfigMap
	for i := range client.configMaps {
		if client.configMaps[i].Namespace == "test-ns" && client.configMaps[i].Name == "wired-guardrail" {
			copied = &client.configMaps[i]
		}
	}
	require.NotNil(t, copied)
	configYAML := copied.Data["config.yaml"]
	assert.Contains(t, configYAML, "model: my-model")
	assert.Contains(t, configYAML, "base_url: https://my-model.test-ns.svc.cluster.local:8000/v1")
	assert.Contains(t, configYAML, "mask sensitive data on input", "template rails must be preserved")
}

func TestAddGuardrailServerConfigHandlerInvalidModel(t *testing.T) {
	client := &guardrailsFakeClient{
		configMaps:  guardrailsTestConfigMaps(),
		allowList:   true,
		allowCreate: true,
	}

	requestBody := map[string]interface{}{
		"name":         "wired-guardrail",
		"namespace":    "test-ns",
		"templateName": "trustyai-service-operator-nemo-guardrails-default-pii",
		"model": map[string]interface{}{
			"name":     "my-model",
			"endpoint": "not a url",
		},
	}
	recorder, _ := performGuardrailsRequest(t, client, http.MethodPost, "/api/v1/guardrails/configurations", requestBody)
	assert.Equal(t, http.StatusBadRequest, recorder.Code)
}

func guardrailsTestReadyWiredDeploymentCR() unstructured.Unstructured {
	cr := guardrailsTestDeploymentCR()
	cr.Object["status"] = map[string]interface{}{
		"phase":    "Ready",
		"endpoint": "https://my-guardrails.test-ns.svc.cluster.local",
		"conditions": []interface{}{
			map[string]interface{}{"type": "DeploymentReady", "status": "True"},
		},
	}
	cr.Object["spec"].(map[string]interface{})["env"] = []interface{}{
		map[string]interface{}{"name": "MAIN_MODEL_BASE_URL", "value": "https://model.test-ns.svc.cluster.local:8000/v1"},
	}
	return cr
}

func TestTestGuardrailServerConfigHandlerMissingMessage(t *testing.T) {
	client := &guardrailsFakeClient{
		nemoGuardrails: []unstructured.Unstructured{guardrailsTestReadyWiredDeploymentCR()},
		allowList:      true,
	}

	recorder, _ := performGuardrailsRequest(t, client, http.MethodPost, "/api/v1/guardrails/servers/my-guardrails/configs/main-config/test?namespace=test-ns", map[string]interface{}{})
	assert.Equal(t, http.StatusBadRequest, recorder.Code)
}

func TestTestGuardrailServerConfigHandlerNotFound(t *testing.T) {
	client := &guardrailsFakeClient{allowList: true}

	recorder, _ := performGuardrailsRequest(t, client, http.MethodPost, "/api/v1/guardrails/servers/missing/configs/main-config/test?namespace=test-ns", map[string]interface{}{
		"message": "hello",
	})
	assert.Equal(t, http.StatusNotFound, recorder.Code)
}

func TestTestGuardrailServerConfigHandlerNotReady(t *testing.T) {
	// The default test CR has no status.endpoint and no DeploymentReady-wired state.
	client := &guardrailsFakeClient{
		nemoGuardrails: []unstructured.Unstructured{guardrailsTestDeploymentCR()},
		allowList:      true,
	}

	recorder, _ := performGuardrailsRequest(t, client, http.MethodPost, "/api/v1/guardrails/servers/my-guardrails/configs/main-config/test?namespace=test-ns", map[string]interface{}{
		"message": "hello",
	})
	assert.Equal(t, http.StatusConflict, recorder.Code)
}

func TestTestGuardrailServerConfigHandlerModelDiscoveryFailure(t *testing.T) {
	// The guardrail endpoint does not resolve (the status endpoint points
	// at an in-cluster service): model discovery fails upstream, which
	// must surface as an upstream error (502), not as a misleading
	// not-wired or name-required 400. The genuine 400 wiring states are
	// covered at the repository level with working discovery fixtures.
	cr := guardrailsTestDeploymentCR()
	cr.Object["status"] = map[string]interface{}{
		"phase":    "Ready",
		"endpoint": "https://my-guardrails.test-ns.svc.cluster.local",
		"conditions": []interface{}{
			map[string]interface{}{"type": "DeploymentReady", "status": "True"},
		},
	}
	// Self-check rails need the main LLM, so the discovery failure cannot
	// fall back to the checks-only path.
	client := &guardrailsFakeClient{
		nemoGuardrails: []unstructured.Unstructured{cr},
		routes:         []unstructured.Unstructured{testRouteHandler("test-ns", "my-guardrails", "my-guardrails.test-ns.svc.cluster.local")},
		configMaps: []corev1.ConfigMap{{
			ObjectMeta: metav1.ObjectMeta{Namespace: "test-ns", Name: "guardrail-placeholder"},
			Data: map[string]string{
				"config.yaml": "rails:\n  input:\n    flows:\n      - self check input\n",
			},
		}},
		allowList: true,
	}

	// Deterministic upstream failure: dial the guardrail host to a
	// closed local port (connection refused instantly — no DNS or
	// proxy dependence).
	unreachable := &repositories.GuardrailsLocalConfig{
		DialMap: map[string]string{
			"my-guardrails.test-ns.svc.cluster.local": "127.0.0.1:1",
		},
	}
	recorder := performGuardrailsRequestWithLocal(t, client, http.MethodPost,
		"/api/v1/guardrails/servers/my-guardrails/configs/main-config/test?namespace=test-ns",
		map[string]interface{}{"message": "hello"}, unreachable)
	assert.Equal(t, http.StatusBadGateway, recorder.Code)
	var body map[string]interface{}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &body))
	errObj, ok := body["error"].(map[string]interface{})
	require.True(t, ok, "expected error envelope")
	assert.Contains(t, errObj["message"], "model discovery")
}

func TestTestGuardrailServerConfigHandlerUpstreamError(t *testing.T) {
	// The deployment's config carries a main model, so the model name
	// resolves without a network call; the guardrail endpoint then does not
	// resolve (in-cluster service DNS from a test), surfacing an upstream
	// error with its message rather than a generic server error.
	cr := guardrailsTestDeploymentCR()
	cr.Object["status"] = map[string]interface{}{
		"phase":    "Ready",
		"endpoint": "https://my-guardrails.test-ns.svc.cluster.local",
		"conditions": []interface{}{
			map[string]interface{}{"type": "DeploymentReady", "status": "True"},
		},
	}
	client := &guardrailsFakeClient{
		configMaps: []corev1.ConfigMap{
			{
				ObjectMeta: metav1.ObjectMeta{Namespace: "test-ns", Name: "guardrail-placeholder"},
				Data: map[string]string{
					"config.yaml": "models:\n  - type: main\n    engine: openai\n    model: my-model\n",
				},
			},
		},
		nemoGuardrails: []unstructured.Unstructured{cr},
		routes:         []unstructured.Unstructured{testRouteHandler("test-ns", "my-guardrails", "my-guardrails.test-ns.svc.cluster.local")},
		allowList:      true,
	}

	// Deterministic upstream failure: dial the guardrail host to a
	// closed local port.
	unreachable := &repositories.GuardrailsLocalConfig{
		DialMap: map[string]string{
			"my-guardrails.test-ns.svc.cluster.local": "127.0.0.1:1",
		},
	}
	recorder := performGuardrailsRequestWithLocal(t, client, http.MethodPost,
		"/api/v1/guardrails/servers/my-guardrails/configs/main-config/test?namespace=test-ns",
		map[string]interface{}{"message": "hello"}, unreachable)
	assert.Equal(t, http.StatusBadGateway, recorder.Code)

	var body map[string]interface{}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &body))
	errObj, ok := body["error"].(map[string]interface{})
	require.True(t, ok, "expected error envelope")
	assert.Contains(t, errObj["message"], "guardrail check request failed")
}

func TestTestGuardrailServerConfigHandlerForbidden(t *testing.T) {
	client := &guardrailsFakeClient{
		nemoGuardrails: []unstructured.Unstructured{guardrailsTestReadyWiredDeploymentCR()},
		allowList:      false,
	}

	recorder, _ := performGuardrailsRequest(t, client, http.MethodPost, "/api/v1/guardrails/servers/my-guardrails/configs/main-config/test?namespace=test-ns", map[string]interface{}{
		"message": "hello",
	})
	assert.Equal(t, http.StatusForbidden, recorder.Code)
}

func TestCreateGuardrailConfigurationHandler(t *testing.T) {
	client := &guardrailsFakeClient{allowCreate: true}

	requestBody := map[string]interface{}{
		"name":        "my-new-template",
		"namespace":   "test-ns",
		"description": "My custom guardrail",
		"configYAML":  "passthrough: true\n",
	}
	recorder, body := performGuardrailsRequest(t, client, http.MethodPost, "/api/v1/guardrails/configurations", requestBody)
	require.Equal(t, http.StatusCreated, recorder.Code)

	data, ok := body["data"].(map[string]interface{})
	require.True(t, ok)
	assert.Equal(t, "my-new-template", data["name"])
	assert.Equal(t, "My custom guardrail", data["description"])

	// The ConfigMap was created with the catalog and ownership labels.
	var created *corev1.ConfigMap
	for i := range client.configMaps {
		if client.configMaps[i].Namespace == "test-ns" && client.configMaps[i].Name == "my-new-template" {
			created = &client.configMaps[i]
		}
	}
	require.NotNil(t, created)
	assert.Equal(t, "true", created.Labels["opendatahub.io/guardrails-configuration"])
	assert.Equal(t, "true", created.Labels["opendatahub.io/dashboard"])
}

func TestCreateGuardrailConfigurationHandlerForbidden(t *testing.T) {
	client := &guardrailsFakeClient{allowCreate: false}

	recorder, _ := performGuardrailsRequest(t, client, http.MethodPost, "/api/v1/guardrails/configurations", map[string]interface{}{
		"name":       "my-new-template",
		"namespace":  "test-ns",
		"configYAML": "passthrough: true\n",
	})
	assert.Equal(t, http.StatusForbidden, recorder.Code)
}

func TestCreateGuardrailConfigurationHandlerInvalidYAML(t *testing.T) {
	client := &guardrailsFakeClient{allowCreate: true}

	recorder, _ := performGuardrailsRequest(t, client, http.MethodPost, "/api/v1/guardrails/configurations", map[string]interface{}{
		"name":       "my-new-template",
		"namespace":  "test-ns",
		"configYAML": "\tinvalid: [yaml",
	})
	assert.Equal(t, http.StatusBadRequest, recorder.Code)
}

func TestCreateGuardrailConfigurationHandlerPlatformNamespace(t *testing.T) {
	client := &guardrailsFakeClient{allowCreate: true}

	recorder, _ := performGuardrailsRequest(t, client, http.MethodPost, "/api/v1/guardrails/configurations", map[string]interface{}{
		"name":       "my-new-template",
		"namespace":  "redhat-ods-applications",
		"configYAML": "passthrough: true\n",
	})
	assert.Equal(t, http.StatusBadRequest, recorder.Code)
}

func TestUpdateGuardrailConfigurationHandler(t *testing.T) {
	client := &guardrailsFakeClient{
		configMaps: []corev1.ConfigMap{
			{
				ObjectMeta: metav1.ObjectMeta{
					Namespace: "test-ns",
					Name:      "my-template",
					Labels: map[string]string{
						"opendatahub.io/guardrails-configuration": "true",
						"opendatahub.io/dashboard":                "true",
					},
				},
				Data: map[string]string{
					"config.yaml": "passthrough: true\n",
					"rails.co":    "define flow",
				},
			},
		},
		allowCreate: true,
	}

	requestBody := map[string]interface{}{
		"description": "Updated",
		"configYAML":  "passthrough: false\n",
	}
	recorder, body := performGuardrailsRequest(t, client, http.MethodPut, "/api/v1/guardrails/configurations/my-template?namespace=test-ns", requestBody)
	require.Equal(t, http.StatusOK, recorder.Code)

	data, ok := body["data"].(map[string]interface{})
	require.True(t, ok)
	assert.Equal(t, "Updated", data["description"])

	updated := client.configMaps[0]
	assert.Equal(t, "passthrough: false\n", updated.Data["config.yaml"])
	assert.Equal(t, "define flow", updated.Data["rails.co"])
}

func TestUpdateGuardrailConfigurationHandlerNotDashboardManaged(t *testing.T) {
	client := &guardrailsFakeClient{
		configMaps: []corev1.ConfigMap{
			{
				ObjectMeta: metav1.ObjectMeta{
					Namespace: "test-ns",
					Name:      "hand-made",
					Labels:    map[string]string{"opendatahub.io/guardrails-configuration": "true"},
				},
				Data: map[string]string{"config.yaml": "passthrough: true\n"},
			},
		},
		allowCreate: true,
	}

	recorder, _ := performGuardrailsRequest(t, client, http.MethodPut, "/api/v1/guardrails/configurations/hand-made?namespace=test-ns", map[string]interface{}{
		"configYAML": "passthrough: false\n",
	})
	assert.Equal(t, http.StatusForbidden, recorder.Code)
}

func TestUpdateGuardrailConfigurationHandlerPlatformNamespace(t *testing.T) {
	client := &guardrailsFakeClient{allowCreate: true}

	recorder, _ := performGuardrailsRequest(t, client, http.MethodPut, "/api/v1/guardrails/configurations/some-template?namespace=redhat-ods-applications", map[string]interface{}{
		"configYAML": "passthrough: false\n",
	})
	assert.Equal(t, http.StatusBadRequest, recorder.Code)
}

func TestUpdateGuardrailConfigurationHandlerNotFound(t *testing.T) {
	client := &guardrailsFakeClient{allowCreate: true}

	recorder, _ := performGuardrailsRequest(t, client, http.MethodPut, "/api/v1/guardrails/configurations/missing?namespace=test-ns", map[string]interface{}{
		"configYAML": "passthrough: false\n",
	})
	assert.Equal(t, http.StatusNotFound, recorder.Code)
}

func TestDeleteGuardrailConfigurationHandler(t *testing.T) {
	userTemplate := corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{
			Namespace: "test-ns",
			Name:      "my-template",
			Labels: map[string]string{
				"opendatahub.io/guardrails-configuration": "true",
				"opendatahub.io/dashboard":                "true",
			},
		},
		Data: map[string]string{"config.yaml": "passthrough: true\n"},
	}
	deploymentCopy := corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{
			Namespace: "test-ns",
			Name:      "guardrail-my-deployment",
			Labels: map[string]string{
				"opendatahub.io/guardrails-configuration": "true",
				"opendatahub.io/dashboard":                "true",
			},
			Annotations: map[string]string{
				"opendatahub.io/template-source": "redhat-ods-applications/some-template",
			},
		},
		Data: map[string]string{"config.yaml": "passthrough: true\n"},
	}

	t.Run("deletes a user template", func(t *testing.T) {
		client := &guardrailsFakeClient{
			configMaps:  []corev1.ConfigMap{userTemplate},
			allowList:   true,
			allowDelete: true,
		}
		recorder, _ := performGuardrailsRequest(t, client, http.MethodDelete, "/api/v1/guardrails/configurations/my-template?namespace=test-ns", nil)
		assert.Equal(t, http.StatusNoContent, recorder.Code)
		require.Len(t, client.configMaps, 0)
	})

	t.Run("forbidden without configmap delete permission", func(t *testing.T) {
		client := &guardrailsFakeClient{
			configMaps:  []corev1.ConfigMap{userTemplate},
			allowList:   true,
			allowDelete: false,
		}
		recorder, _ := performGuardrailsRequest(t, client, http.MethodDelete, "/api/v1/guardrails/configurations/my-template?namespace=test-ns", nil)
		assert.Equal(t, http.StatusForbidden, recorder.Code)
		require.Len(t, client.configMaps, 1)
	})

	t.Run("detached deployment copies are deletable", func(t *testing.T) {
		client := &guardrailsFakeClient{
			configMaps:  []corev1.ConfigMap{deploymentCopy},
			allowList:   true,
			allowDelete: true,
		}
		recorder, _ := performGuardrailsRequest(t, client, http.MethodDelete, "/api/v1/guardrails/configurations/guardrail-my-deployment?namespace=test-ns", nil)
		assert.Equal(t, http.StatusNoContent, recorder.Code)
		require.Len(t, client.configMaps, 0)
	})

	t.Run("missing template returns not found", func(t *testing.T) {
		client := &guardrailsFakeClient{allowList: true, allowDelete: true}
		recorder, _ := performGuardrailsRequest(t, client, http.MethodDelete, "/api/v1/guardrails/configurations/missing?namespace=test-ns", nil)
		assert.Equal(t, http.StatusNotFound, recorder.Code)
	})

	t.Run("fails closed when the server list review is denied", func(t *testing.T) {
		// A caller who can delete ConfigMaps but cannot list servers
		// cannot have attachments verified: the delete is refused with a
		// permission denial before any ConfigMap is touched.
		client := &guardrailsFakeClient{
			configMaps:           []corev1.ConfigMap{userTemplate},
			allowList:            true,
			allowDelete:          true,
			denyServerListReview: true,
		}
		recorder, _ := performGuardrailsRequest(t, client, http.MethodDelete, "/api/v1/guardrails/configurations/my-template?namespace=test-ns", nil)
		// The response body is intentionally generic (matching every
		// other permission denial); the detailed reason is logged
		// server-side only.
		assert.Equal(t, http.StatusForbidden, recorder.Code)
		require.Len(t, client.configMaps, 1, "the configuration must not be deleted")
	})
}

func TestGetGuardrailConfigurationsHandler(t *testing.T) {
	client := &guardrailsFakeClient{
		configMaps: []corev1.ConfigMap{
			{
				ObjectMeta: metav1.ObjectMeta{
					Namespace: "test-ns",
					Name:      "my-config",
					Labels:    map[string]string{"opendatahub.io/guardrails-configuration": "true"},
				},
				Data: map[string]string{"config.yaml": "passthrough: true\n"},
			},
			{
				ObjectMeta: metav1.ObjectMeta{
					Namespace: "test-ns",
					Name:      "guardrail-placeholder",
					Labels: map[string]string{
						"opendatahub.io/guardrails-configuration": "true",
						"opendatahub.io/dashboard":                "true",
					},
					Annotations: map[string]string{
						"opendatahub.io/template-source": "redhat-ods-applications/some-template",
					},
				},
				Data: map[string]string{"config.yaml": "passthrough: true\n"},
			},
		},
		nemoGuardrails: []unstructured.Unstructured{guardrailsTestDeploymentCR()},
		allowList:      true,
	}

	recorder, body := performGuardrailsRequest(t, client, http.MethodGet, "/api/v1/guardrails/configurations?namespace=test-ns", nil)
	require.Equal(t, http.StatusOK, recorder.Code)

	data, ok := body["data"].([]interface{})
	require.True(t, ok, "expected data array")
	// Both user-authored and deployment-copied ConfigMaps appear.
	require.Len(t, data, 2)

	byName := map[string]map[string]interface{}{}
	for _, raw := range data {
		config := raw.(map[string]interface{})
		byName[config["name"].(string)] = config
	}

	// The user-authored configuration has no server attachments.
	assert.Empty(t, byName["my-config"]["attachedServers"])

	// The deployment copy records its template origin and server attachment.
	deployed := byName["guardrail-placeholder"]
	assert.NotEmpty(t, deployed["attachedServers"])
	servers := deployed["attachedServers"].([]interface{})
	assert.Contains(t, servers, "my-guardrails")
}

func TestGetGuardrailConfigurationsHandlerForbidden(t *testing.T) {
	client := &guardrailsFakeClient{allowList: false}

	recorder, _ := performGuardrailsRequest(t, client, http.MethodGet, "/api/v1/guardrails/configurations?namespace=test-ns", nil)
	assert.Equal(t, http.StatusForbidden, recorder.Code)
}

func TestDeleteConfigurationInUse(t *testing.T) {
	// A configuration referenced by a server's nemoConfigs cannot be deleted.
	// The ConfigMap must be in the same namespace as the server CR.
	attachedCM := corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{
			Namespace: "test-ns",
			Name:      "guardrail-placeholder",
			Labels: map[string]string{
				"opendatahub.io/guardrails-configuration": "true",
				"opendatahub.io/dashboard":                "true",
			},
		},
		Data: map[string]string{"config.yaml": "passthrough: true\n"},
	}
	client := &guardrailsFakeClient{
		configMaps:     []corev1.ConfigMap{attachedCM},
		nemoGuardrails: []unstructured.Unstructured{guardrailsTestDeploymentCR()},
		allowList:      true,
		allowDelete:    true,
	}
	recorder, _ := performGuardrailsRequest(t, client, http.MethodDelete, "/api/v1/guardrails/configurations/guardrail-placeholder?namespace=test-ns", nil)
	assert.Equal(t, http.StatusConflict, recorder.Code)

	var body map[string]interface{}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &body))
	errObj, ok := body["error"].(map[string]interface{})
	require.True(t, ok, "expected error envelope")
	assert.Contains(t, errObj["message"], "attached to server")
}

// existenceFlipClient flips the server's existence after its first read:
// the handler authorizes against the first read's state, the repository
// reads the opposite — the write must fail with a 409 conflict, not run
// under a verb the authorization does not cover.
type existenceFlipClient struct {
	*guardrailsFakeClient
	readCount int
}

func (f *existenceFlipClient) GetNemoGuardrails(ctx context.Context, namespace, name string) (*unstructured.Unstructured, error) {
	f.readCount++
	if f.readCount == 1 {
		// The handler's authorization read: the server appears absent,
		// so create permission is what gets authorized.
		return nil, apierrors.NewNotFound(schema.GroupResource{Group: "trustyai.opendatahub.io", Resource: "nemoguardrails"}, name)
	}
	// The repository's read observes the server existing.
	return f.guardrailsFakeClient.GetNemoGuardrails(ctx, namespace, name)
}

func TestAttachGuardrailServerConfigExistenceMismatchConflicts(t *testing.T) {
	// A server created between the handler's authorization read and the
	// repository's write read must produce a 409 conflict the client can
	// retry — never a 500, and never an update under create-only
	// authorization.
	cr := guardrailsTestDeploymentCR()
	client := &existenceFlipClient{guardrailsFakeClient: &guardrailsFakeClient{
		nemoGuardrails: []unstructured.Unstructured{cr},
		configMaps: []corev1.ConfigMap{
			{ObjectMeta: metav1.ObjectMeta{Namespace: "test-ns", Name: "guardrail-placeholder"},
				Data: map[string]string{"config.yaml": "passthrough: true\n"}},
		},
		allowList:   true,
		allowCreate: true,
	}}
	recorder, _ := performGuardrailsRequest(t, client, http.MethodPost,
		"/api/v1/guardrails/servers/my-guardrails/configs?namespace=test-ns",
		map[string]interface{}{"configurationName": "guardrail-placeholder", "configId": "flipped"})
	assert.Equal(t, http.StatusConflict, recorder.Code,
		"an existence mismatch between authorization and write must surface as 409")
}

// staleReadHandlerClient returns a stale resource version from reads
// while the stored CR carries the current one, so the preconditioned
// last-entry delete fails.
type staleReadHandlerClient struct {
	*guardrailsFakeClient
}

func (f *staleReadHandlerClient) GetNemoGuardrails(ctx context.Context, namespace, name string) (*unstructured.Unstructured, error) {
	item, err := f.guardrailsFakeClient.GetNemoGuardrails(ctx, namespace, name)
	if err != nil {
		return item, err
	}
	stale := item.DeepCopy()
	stale.SetResourceVersion("stale-rv")
	return stale, nil
}

func TestRemoveGuardrailServerConfigPreconditionConflict(t *testing.T) {
	// The last-entry delete carries the read's UID/resource version; a
	// concurrent change in between must surface as 409, not 500.
	cr := guardrailsTestDeploymentCR()
	cr.SetResourceVersion("current-rv")
	// Single entry so the removal takes the delete-server path.
	require.NoError(t, unstructured.SetNestedSlice(cr.Object, []interface{}{
		map[string]interface{}{
			"name":       "main-config",
			"configMaps": []interface{}{"guardrail-placeholder"},
			"default":    true,
		},
	}, "spec", "nemoConfigs"))
	base := &guardrailsFakeClient{
		nemoGuardrails: []unstructured.Unstructured{cr},
		allowList:      true,
		allowCreate:    true,
		allowDelete:    true,
	}
	client := &staleReadHandlerClient{guardrailsFakeClient: base}
	recorder, _ := performGuardrailsRequest(t, client, http.MethodDelete,
		"/api/v1/guardrails/servers/my-guardrails/configs/main-config?namespace=test-ns", nil)
	assert.Equal(t, http.StatusConflict, recorder.Code,
		"a failed delete precondition must surface as 409")
	require.Len(t, base.nemoGuardrails, 1, "the server must not be deleted")
}

func TestAccessReviewHandler(t *testing.T) {
	t.Run("reports the review outcome for the requester", func(t *testing.T) {
		client := &guardrailsFakeClient{genericReviewAllowed: true}
		recorder, body := performGuardrailsRequest(t, client, http.MethodPost,
			"/api/v1/access-review",
			map[string]interface{}{
				"verb":      "update",
				"group":     "trustyai.opendatahub.io",
				"resource":  "nemoguardrails",
				"namespace": "test-ns",
				"name":      "my-guardrails",
			})
		assert.Equal(t, http.StatusOK, recorder.Code)
		data, ok := body["data"].(map[string]interface{})
		require.True(t, ok, "expected data envelope")
		assert.Equal(t, true, data["allowed"])
	})

	t.Run("denied reviews are reported, not errors", func(t *testing.T) {
		client := &guardrailsFakeClient{genericReviewAllowed: false}
		recorder, body := performGuardrailsRequest(t, client, http.MethodPost,
			"/api/v1/access-review",
			map[string]interface{}{
				"verb":     "delete",
				"resource": "configmaps",
			})
		assert.Equal(t, http.StatusOK, recorder.Code)
		data, ok := body["data"].(map[string]interface{})
		require.True(t, ok, "expected data envelope")
		assert.Equal(t, false, data["allowed"])
	})

	t.Run("rejects a request without a verb or resource", func(t *testing.T) {
		client := &guardrailsFakeClient{}
		recorder, _ := performGuardrailsRequest(t, client, http.MethodPost,
			"/api/v1/access-review",
			map[string]interface{}{"namespace": "test-ns"})
		assert.Equal(t, http.StatusBadRequest, recorder.Code)
	})
}
