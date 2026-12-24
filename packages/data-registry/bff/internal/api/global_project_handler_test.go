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
	"github.com/opendatahub-io/data-registry/bff/internal/config"
	"github.com/opendatahub-io/data-registry/bff/internal/constants"
	k8s "github.com/opendatahub-io/data-registry/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/data-registry/bff/internal/repositories"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
)

type globalProjectHandlerClient struct {
	k8s.KubernetesClientInterface
	projects     []*unstructured.Unstructured
	listError    error
	selection    *corev1.ConfigMap
	updated      *corev1.ConfigMap
	updateError  error
	getError     error
	user         string
	userError    error
	getCalls     int
	listCalls    int
	updateCalls  int
	getUserCalls int
}

func (c *globalProjectHandlerClient) ListProjects(context.Context) ([]*unstructured.Unstructured, error) {
	c.listCalls++
	return c.projects, c.listError
}

func (c *globalProjectHandlerClient) GetGlobalProjectSelection(context.Context, string) (*corev1.ConfigMap, error) {
	c.getCalls++
	if c.getError != nil {
		return nil, c.getError
	}
	if c.selection == nil {
		return nil, errors.New("selection ConfigMap not found")
	}
	return c.selection.DeepCopy(), nil
}

func (c *globalProjectHandlerClient) UpdateGlobalProjectSelection(_ context.Context, _ string, cm *corev1.ConfigMap) (*corev1.ConfigMap, error) {
	c.updateCalls++
	if c.updateError != nil {
		return nil, c.updateError
	}
	c.updated = cm.DeepCopy()
	updated := cm.DeepCopy()
	updated.ResourceVersion = "16"
	return updated, nil
}

func (c *globalProjectHandlerClient) GetUser(*k8s.RequestIdentity) (string, error) {
	c.getUserCalls++
	return c.user, c.userError
}

type globalProjectHandlerFactory struct {
	client                  k8s.KubernetesClientInterface
	serviceAccountClient    k8s.KubernetesClientInterface
	serviceAccountError     error
	serviceAccountCallCount int
}

func (f *globalProjectHandlerFactory) GetClient(context.Context) (k8s.KubernetesClientInterface, error) {
	return f.client, nil
}
func (f *globalProjectHandlerFactory) GetServiceAccountClient(context.Context) (k8s.KubernetesClientInterface, error) {
	f.serviceAccountCallCount++
	if f.serviceAccountError != nil {
		return nil, f.serviceAccountError
	}
	if f.serviceAccountClient == nil {
		return nil, errors.New("unexpected service-account Kubernetes client request")
	}
	return f.serviceAccountClient, nil
}
func (*globalProjectHandlerFactory) ExtractRequestIdentity(http.Header) (*k8s.RequestIdentity, error) {
	return &k8s.RequestIdentity{Token: "test-token"}, nil
}
func (*globalProjectHandlerFactory) ValidateRequestIdentity(*k8s.RequestIdentity) error { return nil }

func newGlobalProjectHandlerTestApp(client *globalProjectHandlerClient, serviceAccountClient ...*globalProjectHandlerClient) *App {
	factory := &globalProjectHandlerFactory{client: client}
	if len(serviceAccountClient) > 0 {
		factory.serviceAccountClient = serviceAccountClient[0]
	}
	app := NewTestApp(
		config.EnvConfig{DataRegistryNamespace: "registry"},
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		factory,
		repositories.NewRepositories(),
	)
	return app
}

func globalProjectHandlerRequest(method, path, body string) *http.Request {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	identity := &k8s.RequestIdentity{Token: "test-token"}
	return request.WithContext(context.WithValue(request.Context(), constants.RequestIdentityKey, identity))
}

func decodeGlobalProjectResponse(t *testing.T, response *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var payload map[string]any
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatalf("response JSON is invalid: %v; body=%s", err, response.Body.String())
	}
	return payload
}

func TestGlobalProjectErrorDoesNotLogKubernetesErrorDetails(t *testing.T) {
	var logs bytes.Buffer
	app := &App{logger: slog.New(slog.NewTextHandler(&logs, nil))}
	request := httptest.NewRequest(http.MethodGet, "/api/v1/global-project/discovery", nil)
	response := httptest.NewRecorder()
	app.globalProjectError(
		response,
		request,
		http.StatusForbidden,
		"FORBIDDEN",
		"caller is not authorized",
		errors.New(`User "someone@example.com" cannot get resource "configmaps"`),
	)

	if response.Code != http.StatusForbidden {
		t.Fatalf("expected status %d, got %d", http.StatusForbidden, response.Code)
	}
	if strings.Contains(logs.String(), "someone@example.com") {
		t.Fatalf("log contains caller identity: %s", logs.String())
	}
	for _, expected := range []string{"code=FORBIDDEN", "method=GET", "path=/api/v1/global-project/discovery", "status=403"} {
		if !strings.Contains(logs.String(), expected) {
			t.Errorf("log does not contain %q: %s", expected, logs.String())
		}
	}
}

func project(name, phase string) *unstructured.Unstructured {
	return &unstructured.Unstructured{Object: map[string]any{
		"apiVersion": "project.openshift.io/v1",
		"kind":       "Project",
		"metadata": map[string]any{
			"name": name,
			"annotations": map[string]any{
				"openshift.io/display-name": name + " display",
			},
		},
		"status": map[string]any{"phase": phase},
	}}
}

func selectionConfigMap(raw string) *corev1.ConfigMap {
	return &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{
			Namespace:       "registry",
			Name:            k8s.GlobalProjectSelectionConfigMapName,
			UID:             types.UID("selection-uid"),
			ResourceVersion: "15",
		},
		Data: map[string]string{k8s.GlobalProjectSelectionDataKey: raw, "other": "preserve"},
	}
}

func TestGetGlobalProjectSettingReturnsSavedSelectionWithoutProjectList(t *testing.T) {
	client := &globalProjectHandlerClient{
		selection: selectionConfigMap(`{"schemaVersion":1,"projects":[{"namespace":"temporarily-hidden"}]}`),
	}
	app := newGlobalProjectHandlerTestApp(client)
	response := httptest.NewRecorder()

	app.GetGlobalProjectSettingHandler(response, globalProjectHandlerRequest(http.MethodGet, GlobalProjectSettingPath, ""), httprouter.Params{})

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d; body=%s", response.Code, http.StatusOK, response.Body.String())
	}
	setting := decodeGlobalProjectResponse(t, response)["data"].(map[string]any)
	projects := setting["projects"].([]any)
	if setting["state"] != "selected" || setting["uid"] != "selection-uid" || setting["resourceVersion"] != "15" || projects[0].(map[string]any)["namespace"] != "temporarily-hidden" {
		t.Fatalf("setting response = %#v", setting)
	}
	if client.listCalls != 0 {
		t.Fatalf("project list calls = %d, want 0", client.listCalls)
	}
}

func TestPutGlobalProjectSettingRejectsStaleCompareAndSwap(t *testing.T) {
	client := &globalProjectHandlerClient{selection: selectionConfigMap(`{"schemaVersion":1,"projects":[]}`)}
	app := newGlobalProjectHandlerTestApp(client)
	body := `{"projects":[],"expectedUID":"selection-uid","expectedResourceVersion":"14"}`
	response := httptest.NewRecorder()

	app.PutGlobalProjectSettingHandler(response, globalProjectHandlerRequest(http.MethodPut, GlobalProjectSettingPath, body), httprouter.Params{})

	if response.Code != http.StatusConflict || client.updateCalls != 0 {
		t.Fatalf("status/update calls = %d/%d, want 409/0; body=%s", response.Code, client.updateCalls, response.Body.String())
	}
}

func TestPutGlobalProjectSettingUsesCallerTokenAndPreservesConfigMapData(t *testing.T) {
	client := &globalProjectHandlerClient{
		selection: selectionConfigMap(`{"schemaVersion":1,"projects":[]}`),
		projects:  []*unstructured.Unstructured{project("training", "Active")},
	}
	app := newGlobalProjectHandlerTestApp(client)
	body := `{"projects":[{"namespace":"training"}],"expectedUID":"selection-uid","expectedResourceVersion":"15"}`
	response := httptest.NewRecorder()

	app.PutGlobalProjectSettingHandler(response, globalProjectHandlerRequest(http.MethodPut, GlobalProjectSettingPath, body), httprouter.Params{})

	if response.Code != http.StatusOK || client.updateCalls != 1 {
		t.Fatalf("status/update calls = %d/%d, want 200/1; body=%s", response.Code, client.updateCalls, response.Body.String())
	}
	if client.updated.Data["other"] != "preserve" || client.updated.ResourceVersion != "15" {
		t.Fatalf("updated ConfigMap did not preserve data and CAS version: %#v", client.updated)
	}
	var saved globalProjectSelectionDocument
	if err := json.Unmarshal([]byte(client.updated.Data[k8s.GlobalProjectSelectionDataKey]), &saved); err != nil {
		t.Fatal(err)
	}
	if saved.Projects == nil || len(*saved.Projects) != 1 || (*saved.Projects)[0].Namespace != "training" {
		t.Fatalf("saved selection = %#v", saved)
	}
}

func TestPutGlobalProjectSettingRejectsIneligibleOrNonVisibleProjects(t *testing.T) {
	tests := []struct {
		name           string
		projectName    string
		callerProjects []*unstructured.Unstructured
		wantListCalls  int
	}{
		{
			name:        "registry namespace is ineligible",
			projectName: "registry",
		},
		{
			name:           "project is not caller-visible",
			projectName:    "not-visible",
			callerProjects: []*unstructured.Unstructured{project("training", "Active")},
			wantListCalls:  1,
		},
		{
			name:           "terminating project is ineligible",
			projectName:    "stopping",
			callerProjects: []*unstructured.Unstructured{project("stopping", "Terminating")},
			wantListCalls:  1,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			client := &globalProjectHandlerClient{
				selection: selectionConfigMap(`{"schemaVersion":1,"projects":[]}`),
				projects:  tt.callerProjects,
			}
			app := newGlobalProjectHandlerTestApp(client)
			body := `{"projects":[{"namespace":"` + tt.projectName + `"}],"expectedUID":"selection-uid","expectedResourceVersion":"15"}`
			response := httptest.NewRecorder()

			app.PutGlobalProjectSettingHandler(response, globalProjectHandlerRequest(http.MethodPut, GlobalProjectSettingPath, body), httprouter.Params{})

			if response.Code != http.StatusUnprocessableEntity || client.updateCalls != 0 || client.listCalls != tt.wantListCalls {
				t.Fatalf("status/update/list calls = %d/%d/%d, want 422/0/%d; body=%s", response.Code, client.updateCalls, client.listCalls, tt.wantListCalls, response.Body.String())
			}
			if got := decodeGlobalProjectResponse(t, response)["error"].(map[string]any)["code"]; got != "INELIGIBLE_PROJECT" {
				t.Fatalf("error code = %v, want INELIGIBLE_PROJECT", got)
			}
		})
	}
}

func TestValidateCallerProjectMatchesDashboardProjectAvailability(t *testing.T) {
	tests := []struct {
		name     string
		eligible bool
	}{
		{name: "openshift-tools", eligible: false},
		{name: "openshiftish", eligible: true},
		{name: "kube-system", eligible: false},
		{name: "kubelike", eligible: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, eligible := validateCallerProject([]*unstructured.Unstructured{project(tt.name, "Active")}, tt.name, "registry")
			if eligible != tt.eligible {
				t.Fatalf("eligible = %t, want %t", eligible, tt.eligible)
			}
		})
	}
}

func TestGetGlobalProjectDiscoveryAuthenticatesBeforeSelectionRead(t *testing.T) {
	client := &globalProjectHandlerClient{userError: errors.New("invalid caller token")}
	serviceAccountClient := &globalProjectHandlerClient{selection: selectionConfigMap(`{"schemaVersion":1,"projects":[{"namespace":"training"}]}`)}
	app := newGlobalProjectHandlerTestApp(client, serviceAccountClient)
	response := httptest.NewRecorder()

	app.GetGlobalProjectDiscoveryHandler(response, globalProjectHandlerRequest(http.MethodGet, GlobalProjectDiscoveryPath, ""), httprouter.Params{})

	factory := app.kubernetesClientFactory.(*globalProjectHandlerFactory)
	if response.Code != http.StatusServiceUnavailable || client.getUserCalls != 1 || client.getCalls != 0 || serviceAccountClient.getCalls != 0 || factory.serviceAccountCallCount != 0 {
		t.Fatalf("status/identity/caller reads/service-account reads/service-account clients = %d/%d/%d/%d/%d, want 503/1/0/0/0; body=%s", response.Code, client.getUserCalls, client.getCalls, serviceAccountClient.getCalls, factory.serviceAccountCallCount, response.Body.String())
	}
}

func TestGetGlobalProjectDiscoveryReturnsSavedSelectionUsingServiceAccount(t *testing.T) {
	callerClient := &globalProjectHandlerClient{
		user:     "test-user",
		getError: apierrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, k8s.GlobalProjectSelectionConfigMapName, errors.New("caller cannot read ConfigMaps")),
	}
	serviceAccountClient := &globalProjectHandlerClient{
		selection: selectionConfigMap(`{"schemaVersion":1,"projects":[{"namespace":"training"}]}`),
	}
	app := newGlobalProjectHandlerTestApp(callerClient, serviceAccountClient)
	response := httptest.NewRecorder()

	app.GetGlobalProjectDiscoveryHandler(response, globalProjectHandlerRequest(http.MethodGet, GlobalProjectDiscoveryPath, ""), httprouter.Params{})

	factory := app.kubernetesClientFactory.(*globalProjectHandlerFactory)
	if response.Code != http.StatusOK || callerClient.getCalls != 0 || callerClient.getUserCalls != 1 || serviceAccountClient.getCalls != 1 || factory.serviceAccountCallCount != 1 {
		t.Fatalf("status/caller ConfigMap reads/identity lookups/service-account reads/service-account clients = %d/%d/%d/%d/%d, want 200/0/1/1/1; body=%s", response.Code, callerClient.getCalls, callerClient.getUserCalls, serviceAccountClient.getCalls, factory.serviceAccountCallCount, response.Body.String())
	}
	discovery := decodeGlobalProjectResponse(t, response)["data"].(map[string]any)
	projects := discovery["projects"].([]any)
	if discovery["state"] != "selected" || len(projects) != 1 || projects[0].(map[string]any)["namespace"] != "training" {
		t.Fatalf("discovery = %#v", discovery)
	}
}

func TestGetGlobalProjectDiscoveryReturnsUnavailableWhenServiceAccountCannotReadSelection(t *testing.T) {
	callerClient := &globalProjectHandlerClient{user: "test-user"}
	serviceAccountClient := &globalProjectHandlerClient{
		getError: apierrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, k8s.GlobalProjectSelectionConfigMapName, errors.New("forbidden")),
	}
	app := newGlobalProjectHandlerTestApp(callerClient, serviceAccountClient)
	response := httptest.NewRecorder()

	app.GetGlobalProjectDiscoveryHandler(response, globalProjectHandlerRequest(http.MethodGet, GlobalProjectDiscoveryPath, ""), httprouter.Params{})

	if response.Code != http.StatusOK || callerClient.getUserCalls != 1 || callerClient.getCalls != 0 || serviceAccountClient.getCalls != 1 {
		t.Fatalf("status/identity/caller reads/service-account reads = %d/%d/%d/%d, want 200/1/0/1; body=%s", response.Code, callerClient.getUserCalls, callerClient.getCalls, serviceAccountClient.getCalls, response.Body.String())
	}
	got := decodeGlobalProjectResponse(t, response)["data"].(map[string]any)
	if got["state"] != "unavailable" {
		t.Fatalf("discovery state = %v, want unavailable", got["state"])
	}
}

func TestGetGlobalProjectDiscoveryReportsServiceAccountClientFailure(t *testing.T) {
	client := &globalProjectHandlerClient{user: "test-user"}
	app := newGlobalProjectHandlerTestApp(client)
	factory := app.kubernetesClientFactory.(*globalProjectHandlerFactory)
	factory.serviceAccountError = errors.New("service-account client unavailable")
	response := httptest.NewRecorder()

	app.GetGlobalProjectDiscoveryHandler(response, globalProjectHandlerRequest(http.MethodGet, GlobalProjectDiscoveryPath, ""), httprouter.Params{})

	if response.Code != http.StatusServiceUnavailable || client.getUserCalls != 1 || factory.serviceAccountCallCount != 1 || client.getCalls != 0 {
		t.Fatalf("status/identity/service-account clients/caller reads = %d/%d/%d/%d, want 503/1/1/0; body=%s", response.Code, client.getUserCalls, factory.serviceAccountCallCount, client.getCalls, response.Body.String())
	}
}

func TestGetGlobalProjectDiscoveryReportsUnsetAndUnavailable(t *testing.T) {
	tests := []struct {
		name                 string
		callerClient         *globalProjectHandlerClient
		serviceAccountClient *globalProjectHandlerClient
		wantState            string
	}{
		{
			name:                 "unset",
			callerClient:         &globalProjectHandlerClient{user: "test-user"},
			serviceAccountClient: &globalProjectHandlerClient{selection: selectionConfigMap(`{"schemaVersion":1,"projects":[]}`)},
			wantState:            "unset",
		},
		{
			name:                 "unavailable",
			callerClient:         &globalProjectHandlerClient{user: "test-user"},
			serviceAccountClient: &globalProjectHandlerClient{getError: errors.New("read failed")},
			wantState:            "unavailable",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			app := newGlobalProjectHandlerTestApp(tt.callerClient, tt.serviceAccountClient)
			response := httptest.NewRecorder()
			app.GetGlobalProjectDiscoveryHandler(response, globalProjectHandlerRequest(http.MethodGet, GlobalProjectDiscoveryPath, ""), httprouter.Params{})
			if response.Code != http.StatusOK {
				t.Fatalf("status = %d, want %d; body=%s", response.Code, http.StatusOK, response.Body.String())
			}
			got := decodeGlobalProjectResponse(t, response)["data"].(map[string]any)
			if got["state"] != tt.wantState {
				t.Fatalf("discovery state = %v, want %s", got["state"], tt.wantState)
			}
		})
	}
}
