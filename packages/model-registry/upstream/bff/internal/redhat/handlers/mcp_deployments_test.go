package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/util/validation/field"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

type mockMcpDeploymentRepo struct {
	listFn                func(ctx context.Context, client k8s.KubernetesClientInterface, namespace string) (models.McpDeploymentList, error)
	getFn                 func(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, name string) (models.McpDeployment, error)
	createFn              func(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, req models.McpDeploymentCreateRequest) (models.McpDeployment, error)
	updateFn              func(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, name string, req models.McpDeploymentUpdateRequest) (models.McpDeployment, error)
	deleteFn              func(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, name string) error
	prerequisitesStatusFn func(ctx context.Context, namespace string, names models.McpPrerequisiteNames) (models.McpDeployPrerequisitesStatus, error)
}

func (m *mockMcpDeploymentRepo) List(ctx context.Context, client k8s.KubernetesClientInterface, namespace string) (models.McpDeploymentList, error) {
	if m.listFn == nil {
		return models.McpDeploymentList{}, nil
	}
	return m.listFn(ctx, client, namespace)
}

func (m *mockMcpDeploymentRepo) Get(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, name string) (models.McpDeployment, error) {
	if m.getFn == nil {
		return models.McpDeployment{}, nil
	}
	return m.getFn(ctx, client, namespace, name)
}

func (m *mockMcpDeploymentRepo) Create(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, req models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
	if m.createFn == nil {
		return models.McpDeployment{}, nil
	}
	return m.createFn(ctx, client, namespace, req)
}

func (m *mockMcpDeploymentRepo) Update(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, name string, req models.McpDeploymentUpdateRequest) (models.McpDeployment, error) {
	if m.updateFn == nil {
		return models.McpDeployment{}, nil
	}
	return m.updateFn(ctx, client, namespace, name, req)
}

func (m *mockMcpDeploymentRepo) Delete(ctx context.Context, client k8s.KubernetesClientInterface, namespace string, name string) error {
	if m.deleteFn == nil {
		return nil
	}
	return m.deleteFn(ctx, client, namespace, name)
}

func (m *mockMcpDeploymentRepo) PrerequisitesStatus(ctx context.Context, _ k8s.KubernetesClientInterface, namespace string, names models.McpPrerequisiteNames) (models.McpDeployPrerequisitesStatus, error) {
	if m.prerequisitesStatusFn == nil {
		return models.McpDeployPrerequisitesStatus{}, nil
	}
	return m.prerequisitesStatusFn(ctx, namespace, names)
}

func withMcpDeploymentRepo(t *testing.T, repo mcpDeploymentRepository) {
	t.Helper()
	originalFactory := newMcpDeploymentRepository
	newMcpDeploymentRepository = func(_ *api.App) mcpDeploymentRepository {
		return repo
	}
	t.Cleanup(func() {
		newMcpDeploymentRepository = originalFactory
	})
}

func TestMcpDeploymentListReturnsDeployments(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		listFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string) (models.McpDeploymentList, error) {
			if namespace != "test-ns" {
				t.Fatalf("unexpected namespace %s", namespace)
			}
			return models.McpDeploymentList{
				Items: []models.McpDeployment{
					{Name: "kubernetes-mcp", Conditions: []models.McpDeploymentCondition{{Type: "Ready", Status: "True", Reason: "Available"}}},
					{Name: "slack-mcp", Conditions: []models.McpDeploymentCondition{{Type: "Ready", Status: "False", Reason: "Initializing"}}},
				},
				Size: 2,
			}, nil
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentList(app, failDefault(t))

	req := httptest.NewRequest(http.MethodGet, api.McpDeploymentListPath+"?namespace=test-ns", nil)
	rr := httptest.NewRecorder()
	handler(rr, req, nil)

	if rr.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr.Code)
	}

	var resp McpDeploymentListEnvelope
	decodeResponse(t, rr, &resp)

	if len(resp.Data.Items) != 2 {
		t.Fatalf("expected 2 items, got %d", len(resp.Data.Items))
	}
	if resp.Data.Items[0].Name != "kubernetes-mcp" {
		t.Fatalf("unexpected first item name: %s", resp.Data.Items[0].Name)
	}
}

func TestMcpDeploymentListReturnsServerErrorOnRepoFailure(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		listFn: func(_ context.Context, _ k8s.KubernetesClientInterface, _ string) (models.McpDeploymentList, error) {
			return models.McpDeploymentList{}, errors.New("connection refused")
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentList(app, failDefault(t))

	req := httptest.NewRequest(http.MethodGet, api.McpDeploymentListPath+"?namespace=test-ns", nil)
	rr := httptest.NewRecorder()
	handler(rr, req, nil)

	if rr.Code != http.StatusInternalServerError {
		t.Fatalf("expected status 500, got %d", rr.Code)
	}
}

func TestMcpDeploymentDeleteReturnsNoContent(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	deletedName := ""
	repo := &mockMcpDeploymentRepo{
		deleteFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string, name string) error {
			if namespace != "test-ns" {
				t.Fatalf("unexpected namespace %s", namespace)
			}
			deletedName = name
			return nil
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentDelete(app, failDefault(t))

	req := httptest.NewRequest(http.MethodDelete, api.McpDeploymentPath+"?namespace=test-ns", nil)
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: "kubernetes-mcp"}})

	if rr.Code != http.StatusNoContent {
		t.Fatalf("expected status 204, got %d", rr.Code)
	}
	if deletedName != "kubernetes-mcp" {
		t.Fatalf("expected deleted name 'kubernetes-mcp', got %q", deletedName)
	}
}

func TestMcpDeploymentDeleteMissingName(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	handler := overrideMcpDeploymentDelete(app, failDefault(t))

	req := httptest.NewRequest(http.MethodDelete, api.McpDeploymentPath+"?namespace=test-ns", nil)
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: ""}})

	if rr.Code != http.StatusBadRequest {
		t.Fatalf("expected status 400, got %d", rr.Code)
	}
}

func TestMcpDeploymentDeleteNotFoundReturns404(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		deleteFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string, name string) error {
			return fmt.Errorf("%w: %q in namespace %q", redhatrepos.ErrMcpDeploymentNotFound, name, namespace)
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentDelete(app, failDefault(t))

	req := httptest.NewRequest(http.MethodDelete, api.McpDeploymentPath+"?namespace=test-ns", nil)
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: "does-not-exist"}})

	if rr.Code != http.StatusNotFound {
		t.Fatalf("expected status 404, got %d", rr.Code)
	}

	var errResp api.ErrorEnvelope
	decodeResponse(t, rr, &errResp)
	if errResp.Error == nil {
		t.Fatalf("expected error envelope, got nil")
	}
	if errResp.Error.Code != strconv.Itoa(http.StatusNotFound) {
		t.Fatalf("expected error code %q, got %q", strconv.Itoa(http.StatusNotFound), errResp.Error.Code)
	}
	if errResp.Error.Message != "the requested resource could not be found" {
		t.Fatalf("unexpected error message: %s", errResp.Error.Message)
	}
}

// --- POST /api/v1/mcp_deployments tests ---

func TestMcpDeploymentCreateAndUpdateValidationErrors(t *testing.T) {
	invalidCR := apierrors.NewInvalid(
		schema.GroupKind{Group: "mcp.x-k8s.io", Kind: "MCPServer"},
		"test-mcp",
		field.ErrorList{field.Required(field.NewPath("spec", "config", "port"), "must be provided")},
	)
	yamlError := fmt.Errorf("%w: invalid configuration YAML: failed to parse YAML", redhatrepos.ErrMcpDeploymentValidation)

	tests := []struct {
		name        string
		method      string
		yaml        string
		err         error
		wantMessage string
	}{
		{
			name:        "create malformed YAML",
			method:      http.MethodPost,
			yaml:        "config: [broken",
			err:         yamlError,
			wantMessage: "invalid configuration YAML: failed to parse YAML",
		},
		{
			name:        "update malformed YAML",
			method:      http.MethodPatch,
			yaml:        "config: [broken",
			err:         yamlError,
			wantMessage: "invalid configuration YAML: failed to parse YAML",
		},
		{
			name:        "create invalid CR",
			method:      http.MethodPost,
			yaml:        "config:\n  port: -1",
			err:         fmt.Errorf("failed to create MCPServer: %w", invalidCR),
			wantMessage: "spec.config.port",
		},
		{
			name:        "update invalid CR",
			method:      http.MethodPatch,
			yaml:        "config:\n  port: -1",
			err:         fmt.Errorf("failed to patch MCPServer: %w", invalidCR),
			wantMessage: "spec.config.port",
		},
		{
			name:        "create rejected request",
			method:      http.MethodPost,
			yaml:        "config:\n  port: 8080",
			err:         fmt.Errorf("failed to create MCPServer: %w", apierrors.NewBadRequest("invalid MCPServer configuration")),
			wantMessage: "invalid MCPServer configuration",
		},
		{
			name:        "update rejected request",
			method:      http.MethodPatch,
			yaml:        "config:\n  port: 8080",
			err:         fmt.Errorf("failed to patch MCPServer: %w", apierrors.NewBadRequest("invalid MCPServer configuration")),
			wantMessage: "invalid MCPServer configuration",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			app := newRedHatTestApp(&fakeKubeFactory{})
			repo := &mockMcpDeploymentRepo{
				createFn: func(_ context.Context, _ k8s.KubernetesClientInterface, _ string, req models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
					if req.YAML != tt.yaml {
						t.Fatalf("expected create YAML %q, got %q", tt.yaml, req.YAML)
					}
					return models.McpDeployment{}, tt.err
				},
				updateFn: func(_ context.Context, _ k8s.KubernetesClientInterface, _, _ string, req models.McpDeploymentUpdateRequest) (models.McpDeployment, error) {
					if req.YAML == nil || *req.YAML != tt.yaml {
						t.Fatalf("expected update YAML %q, got %v", tt.yaml, req.YAML)
					}
					return models.McpDeployment{}, tt.err
				},
			}
			withMcpDeploymentRepo(t, repo)

			var handler httprouter.Handle
			var path, body string
			var params httprouter.Params
			if tt.method == http.MethodPost {
				handler = overrideMcpDeploymentCreate(app, failDefault(t))
				path = api.McpDeploymentListPath
				body = fmt.Sprintf(`{"data":{"name":"test-mcp","image":"quay.io/test:1.0","yaml":%q}}`, tt.yaml)
			} else {
				handler = overrideMcpDeploymentUpdate(app, failDefault(t))
				path = api.McpDeploymentPath
				body = fmt.Sprintf(`{"data":{"yaml":%q}}`, tt.yaml)
				params = httprouter.Params{{Key: api.McpDeploymentName, Value: "test-mcp"}}
			}

			req := httptest.NewRequest(tt.method, path+"?namespace=test-ns", strings.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			rr := httptest.NewRecorder()
			handler(rr, req, params)

			if rr.Code != http.StatusBadRequest {
				t.Fatalf("expected status 400, got %d: %s", rr.Code, rr.Body.String())
			}
			var response api.ErrorEnvelope
			decodeResponse(t, rr, &response)
			if response.Error == nil || response.Error.Code != strconv.Itoa(http.StatusBadRequest) {
				t.Fatalf("expected error code 400, got %+v", response.Error)
			}
			if !strings.Contains(response.Error.Message, tt.wantMessage) {
				t.Fatalf("expected validation message containing %q, got %+v", tt.wantMessage, response.Error)
			}
		})
	}
}

func TestMcpDeploymentKubernetesValidationErrorsByRequestMethod(t *testing.T) {
	validationErrors := []struct {
		name        string
		err         error
		wantMessage string
	}{
		{
			name: "invalid MCPServer",
			err: apierrors.NewInvalid(
				schema.GroupKind{Group: "mcp.x-k8s.io", Kind: "MCPServer"},
				"test-mcp",
				field.ErrorList{field.Invalid(field.NewPath("spec", "config", "port"), -1, "must be between 1 and 65535")},
			),
			wantMessage: "spec.config.port",
		},
		{
			name:        "bad request",
			err:         apierrors.NewBadRequest("admission webhook denied the request"),
			wantMessage: "admission webhook denied the request",
		},
	}
	requestMethods := []struct {
		name       string
		method     string
		wantStatus int
	}{
		{name: "GET remains a server error", method: http.MethodGet, wantStatus: http.StatusInternalServerError},
		{name: "DELETE preserves validation details", method: http.MethodDelete, wantStatus: http.StatusBadRequest},
	}

	for _, requestMethod := range requestMethods {
		t.Run(requestMethod.name, func(t *testing.T) {
			for _, validationErr := range validationErrors {
				t.Run(validationErr.name, func(t *testing.T) {
					app := newRedHatTestApp(&fakeKubeFactory{})
					req := httptest.NewRequest(requestMethod.method, api.McpDeploymentPath, nil)
					rr := httptest.NewRecorder()

					handleMcpDeploymentError(app, rr, req, fmt.Errorf("Kubernetes rejected MCPServer request: %w", validationErr.err))

					if rr.Code != requestMethod.wantStatus {
						t.Fatalf("expected status %d, got %d: %s", requestMethod.wantStatus, rr.Code, rr.Body.String())
					}
					if requestMethod.wantStatus == http.StatusBadRequest {
						var response api.ErrorEnvelope
						decodeResponse(t, rr, &response)
						if response.Error == nil || !strings.Contains(response.Error.Message, validationErr.wantMessage) {
							t.Fatalf("expected validation message containing %q, got %+v", validationErr.wantMessage, response.Error)
						}
					}
				})
			}
		})
	}
}

func TestMcpDeploymentCreateReturnsCreated(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		createFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string, req models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
			if namespace != "test-ns" {
				t.Fatalf("unexpected namespace %s", namespace)
			}
			if req.Image != "quay.io/mcp-servers/github:1.0.0" {
				t.Fatalf("unexpected image %s", req.Image)
			}
			if req.Name != "github-mcp" {
				t.Fatalf("unexpected name %s", req.Name)
			}
			return models.McpDeployment{
				Name:              req.Name,
				Namespace:         namespace,
				CreationTimestamp: "2026-03-26T10:00:00Z",
				Image:             req.Image,
				Conditions:        []models.McpDeploymentCondition{},
			}, nil
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentCreate(app, failDefault(t))

	body := `{"data":{"name":"github-mcp","image":"quay.io/mcp-servers/github:1.0.0"}}`
	req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=test-ns", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler(rr, req, nil)

	if rr.Code != http.StatusCreated {
		t.Fatalf("expected status 201, got %d", rr.Code)
	}

	var resp McpDeploymentEnvelope
	decodeResponse(t, rr, &resp)

	if resp.Data.Name != "github-mcp" {
		t.Fatalf("expected name 'github-mcp', got %q", resp.Data.Name)
	}
	if len(resp.Data.Conditions) != 0 {
		t.Fatalf("expected empty conditions, got %+v", resp.Data.Conditions)
	}
}

func TestMcpDeploymentCreateMissingImage(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		createFn: func(_ context.Context, _ k8s.KubernetesClientInterface, _ string, _ models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
			return models.McpDeployment{}, fmt.Errorf("%w: image is required", redhatrepos.ErrMcpDeploymentValidation)
		},
	}

	withMcpDeploymentRepo(t, repo)
	handler := overrideMcpDeploymentCreate(app, failDefault(t))

	body := `{"data":{"name":"github-mcp"}}`
	req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=test-ns", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler(rr, req, nil)

	if rr.Code != http.StatusBadRequest {
		t.Fatalf("expected status 400, got %d", rr.Code)
	}
}

func TestMcpDeploymentCreateInvalidName(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		createFn: func(_ context.Context, _ k8s.KubernetesClientInterface, _ string, _ models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
			return models.McpDeployment{}, fmt.Errorf("%w: invalid name", redhatrepos.ErrMcpDeploymentValidation)
		},
	}

	withMcpDeploymentRepo(t, repo)
	handler := overrideMcpDeploymentCreate(app, failDefault(t))

	body := `{"data":{"name":"INVALID_NAME!","image":"quay.io/test:1.0"}}`
	req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=test-ns", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler(rr, req, nil)

	if rr.Code != http.StatusBadRequest {
		t.Fatalf("expected status 400, got %d", rr.Code)
	}
}

func TestMcpDeploymentCreateConflictReturns409(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		createFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string, req models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
			return models.McpDeployment{}, fmt.Errorf("%w: %q in namespace %q", redhatrepos.ErrMcpDeploymentConflict, req.Name, namespace)
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentCreate(app, failDefault(t))

	body := `{"data":{"name":"kubernetes-mcp","image":"quay.io/test:1.0"}}`
	req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=test-ns", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler(rr, req, nil)

	if rr.Code != http.StatusConflict {
		t.Fatalf("expected status 409, got %d", rr.Code)
	}

	var errResp api.ErrorEnvelope
	decodeResponse(t, rr, &errResp)
	if errResp.Error == nil {
		t.Fatal("expected error envelope, got nil")
	}
	if errResp.Error.Code != strconv.Itoa(http.StatusConflict) {
		t.Fatalf("expected error code %q, got %q", strconv.Itoa(http.StatusConflict), errResp.Error.Code)
	}
}

func TestMcpDeploymentCreateReturnsServerErrorOnRepoFailure(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		createFn: func(_ context.Context, _ k8s.KubernetesClientInterface, _ string, _ models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
			return models.McpDeployment{}, errors.New("storage failure")
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentCreate(app, failDefault(t))

	body := `{"data":{"image":"quay.io/test:1.0"}}`
	req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=test-ns", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler(rr, req, nil)

	if rr.Code != http.StatusInternalServerError {
		t.Fatalf("expected status 500, got %d", rr.Code)
	}
}

func TestMcpDeploymentCreateInvalidJSON(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	handler := overrideMcpDeploymentCreate(app, failDefault(t))

	body := `{invalid json`
	req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=test-ns", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler(rr, req, nil)

	if rr.Code != http.StatusBadRequest {
		t.Fatalf("expected status 400, got %d", rr.Code)
	}
}

// --- PATCH /api/v1/mcp_deployments/:name tests ---

func TestMcpDeploymentUpdateReturnsOK(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	newImage := "quay.io/mcp-servers/kubernetes:2.0.0"

	repo := &mockMcpDeploymentRepo{
		updateFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string, name string, req models.McpDeploymentUpdateRequest) (models.McpDeployment, error) {
			if namespace != "test-ns" {
				t.Fatalf("unexpected namespace %s", namespace)
			}
			if name != "kubernetes-mcp" {
				t.Fatalf("unexpected name %s", name)
			}
			if req.Image == nil || *req.Image != newImage {
				t.Fatalf("unexpected image %v", req.Image)
			}
			return models.McpDeployment{
				Name:              name,
				Namespace:         namespace,
				CreationTimestamp: "2026-03-10T14:30:00Z",
				Image:             *req.Image,
				Conditions:        []models.McpDeploymentCondition{{Type: "Ready", Status: "True", Reason: "Available"}},
			}, nil
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentUpdate(app, failDefault(t))

	body := fmt.Sprintf(`{"data":{"image":"%s"}}`, newImage)
	req := httptest.NewRequest(http.MethodPatch, api.McpDeploymentPath+"?namespace=test-ns", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: "kubernetes-mcp"}})

	if rr.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr.Code)
	}

	var resp McpDeploymentEnvelope
	decodeResponse(t, rr, &resp)

	if resp.Data.Image != newImage {
		t.Fatalf("expected image %q, got %q", newImage, resp.Data.Image)
	}
}

func TestMcpDeploymentUpdateMissingName(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	handler := overrideMcpDeploymentUpdate(app, failDefault(t))

	body := `{"data":{"image":"quay.io/test:2.0"}}`
	req := httptest.NewRequest(http.MethodPatch, api.McpDeploymentPath+"?namespace=test-ns", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: ""}})

	if rr.Code != http.StatusBadRequest {
		t.Fatalf("expected status 400, got %d", rr.Code)
	}
}

func TestMcpDeploymentUpdateNotFoundReturns404(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		updateFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string, name string, _ models.McpDeploymentUpdateRequest) (models.McpDeployment, error) {
			return models.McpDeployment{}, fmt.Errorf("%w: %q in namespace %q", redhatrepos.ErrMcpDeploymentNotFound, name, namespace)
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentUpdate(app, failDefault(t))

	body := `{"data":{"image":"quay.io/test:2.0"}}`
	req := httptest.NewRequest(http.MethodPatch, api.McpDeploymentPath+"?namespace=test-ns", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: "does-not-exist"}})

	if rr.Code != http.StatusNotFound {
		t.Fatalf("expected status 404, got %d", rr.Code)
	}
}

func TestMcpDeploymentUpdateForbiddenReturns403(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		updateFn: func(_ context.Context, _ k8s.KubernetesClientInterface, _ string, _ string, _ models.McpDeploymentUpdateRequest) (models.McpDeployment, error) {
			return models.McpDeployment{}, fmt.Errorf("failed to update MCPServer: %w", newForbiddenError())
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentUpdate(app, failDefault(t))

	body := `{"data":{"image":"quay.io/test:2.0"}}`
	req := httptest.NewRequest(http.MethodPatch, api.McpDeploymentPath+"?namespace=test-ns", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: "test-mcp"}})

	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected status 403, got %d", rr.Code)
	}
}

func TestMcpDeploymentUpdateReturnsServerErrorOnRepoFailure(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		updateFn: func(_ context.Context, _ k8s.KubernetesClientInterface, _ string, _ string, _ models.McpDeploymentUpdateRequest) (models.McpDeployment, error) {
			return models.McpDeployment{}, errors.New("storage failure")
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentUpdate(app, failDefault(t))

	body := `{"data":{"image":"quay.io/test:2.0"}}`
	req := httptest.NewRequest(http.MethodPatch, api.McpDeploymentPath+"?namespace=test-ns", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: "kubernetes-mcp"}})

	if rr.Code != http.StatusInternalServerError {
		t.Fatalf("expected status 500, got %d", rr.Code)
	}
}

func TestMcpDeploymentUpdateInvalidJSON(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	handler := overrideMcpDeploymentUpdate(app, failDefault(t))

	body := `{invalid`
	req := httptest.NewRequest(http.MethodPatch, api.McpDeploymentPath+"?namespace=test-ns", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: "kubernetes-mcp"}})

	if rr.Code != http.StatusBadRequest {
		t.Fatalf("expected status 400, got %d", rr.Code)
	}
}

// --- GET /api/v1/mcp_deployments/:name tests ---

func TestMcpDeploymentGetReturnsDeployment(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		getFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string, name string) (models.McpDeployment, error) {
			if namespace != "test-ns" {
				t.Fatalf("unexpected namespace %s", namespace)
			}
			if name != "kubernetes-mcp" {
				t.Fatalf("unexpected name %s", name)
			}
			return models.McpDeployment{
				Name:              "kubernetes-mcp",
				Namespace:         namespace,
				UID:               "abc-123",
				CreationTimestamp: "2026-03-10T14:30:00Z",
				Image:             "quay.io/mcp-servers/kubernetes:1.0.0",
				Conditions:        []models.McpDeploymentCondition{{Type: "Ready", Status: "True", Reason: "Available"}},
			}, nil
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentGet(app, failDefault(t))

	req := httptest.NewRequest(http.MethodGet, api.McpDeploymentPath+"?namespace=test-ns", nil)
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: "kubernetes-mcp"}})

	if rr.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr.Code)
	}

	var resp McpDeploymentEnvelope
	decodeResponse(t, rr, &resp)

	if resp.Data.Name != "kubernetes-mcp" {
		t.Fatalf("expected name 'kubernetes-mcp', got %q", resp.Data.Name)
	}
	if resp.Data.Image != "quay.io/mcp-servers/kubernetes:1.0.0" {
		t.Fatalf("expected image 'quay.io/mcp-servers/kubernetes:1.0.0', got %q", resp.Data.Image)
	}
}

func TestMcpDeploymentGetMissingName(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	handler := overrideMcpDeploymentGet(app, failDefault(t))

	req := httptest.NewRequest(http.MethodGet, api.McpDeploymentPath+"?namespace=test-ns", nil)
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: ""}})

	if rr.Code != http.StatusBadRequest {
		t.Fatalf("expected status 400, got %d", rr.Code)
	}
}

func TestMcpDeploymentGetNotFoundReturns404(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		getFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string, name string) (models.McpDeployment, error) {
			return models.McpDeployment{}, fmt.Errorf("%w: %q in namespace %q", redhatrepos.ErrMcpDeploymentNotFound, name, namespace)
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentGet(app, failDefault(t))

	req := httptest.NewRequest(http.MethodGet, api.McpDeploymentPath+"?namespace=test-ns", nil)
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: "does-not-exist"}})

	if rr.Code != http.StatusNotFound {
		t.Fatalf("expected status 404, got %d", rr.Code)
	}
}

func TestMcpDeploymentGetForbiddenReturns403(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		getFn: func(_ context.Context, _ k8s.KubernetesClientInterface, _ string, _ string) (models.McpDeployment, error) {
			return models.McpDeployment{}, fmt.Errorf("failed to get MCPServer: %w", newForbiddenError())
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentGet(app, failDefault(t))

	req := httptest.NewRequest(http.MethodGet, api.McpDeploymentPath+"?namespace=test-ns", nil)
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: "test-mcp"}})

	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected status 403, got %d", rr.Code)
	}
}

func TestMcpDeploymentGetReturnsServerErrorOnRepoFailure(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		getFn: func(_ context.Context, _ k8s.KubernetesClientInterface, _ string, _ string) (models.McpDeployment, error) {
			return models.McpDeployment{}, errors.New("connection refused")
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentGet(app, failDefault(t))

	req := httptest.NewRequest(http.MethodGet, api.McpDeploymentPath+"?namespace=test-ns", nil)
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: "kubernetes-mcp"}})

	if rr.Code != http.StatusInternalServerError {
		t.Fatalf("expected status 500, got %d", rr.Code)
	}
}

func newForbiddenError() error {
	return apierrors.NewForbidden(schema.GroupResource{Group: "mcp.x-k8s.io", Resource: "mcpservers"}, "", fmt.Errorf("forbidden"))
}

func TestMcpDeploymentListForbiddenReturns403(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		listFn: func(_ context.Context, _ k8s.KubernetesClientInterface, _ string) (models.McpDeploymentList, error) {
			return models.McpDeploymentList{}, fmt.Errorf("failed to list MCPServer resources: %w", newForbiddenError())
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentList(app, failDefault(t))

	req := httptest.NewRequest(http.MethodGet, api.McpDeploymentListPath+"?namespace=test-ns", nil)
	rr := httptest.NewRecorder()
	handler(rr, req, nil)

	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected status 403, got %d", rr.Code)
	}
}

func TestMcpDeploymentCreateForbiddenReturns403(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		createFn: func(_ context.Context, _ k8s.KubernetesClientInterface, _ string, _ models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
			return models.McpDeployment{}, fmt.Errorf("failed to create MCPServer: %w", newForbiddenError())
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentCreate(app, failDefault(t))

	body := `{"data":{"image":"quay.io/test:1.0"}}`
	req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=test-ns", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rr := httptest.NewRecorder()
	handler(rr, req, nil)

	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected status 403, got %d", rr.Code)
	}
}

func TestMcpDeploymentDeleteReturnsServerErrorOnRepoFailure(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		deleteFn: func(_ context.Context, _ k8s.KubernetesClientInterface, _ string, _ string) error {
			return errors.New("storage failure")
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentDelete(app, failDefault(t))

	req := httptest.NewRequest(http.MethodDelete, api.McpDeploymentPath+"?namespace=test-ns", nil)
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: "test-mcp"}})

	if rr.Code != http.StatusInternalServerError {
		t.Fatalf("expected status 500, got %d", rr.Code)
	}
}

func TestMcpDeploymentDeleteForbiddenReturns403(t *testing.T) {
	factory := &fakeKubeFactory{}
	app := newRedHatTestApp(factory)

	repo := &mockMcpDeploymentRepo{
		deleteFn: func(_ context.Context, _ k8s.KubernetesClientInterface, _ string, _ string) error {
			return fmt.Errorf("failed to delete MCPServer: %w", newForbiddenError())
		},
	}

	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentDelete(app, failDefault(t))

	req := httptest.NewRequest(http.MethodDelete, api.McpDeploymentPath+"?namespace=test-ns", nil)
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{{Key: api.McpDeploymentName, Value: "test-mcp"}})

	if rr.Code != http.StatusForbidden {
		t.Fatalf("expected status 403, got %d", rr.Code)
	}
}

func TestMcpDeploymentRequireAccessSkipsSARWhenAuthNotInternal(t *testing.T) {
	tests := []struct {
		name       string
		authMethod string
	}{
		{"user_token", config.AuthMethodUser},
		{"empty_auth_treated_as_non_internal", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			cfg := config.EnvConfig{AuthMethod: tt.authMethod, MockK8Client: true}
			app := api.NewTestApp(cfg, noopLogger(), &fakeKubeFactory{}, nil)
			rr := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			if !requireMcpDeploymentAccess(app, rr, req, "test-ns", "list") {
				t.Fatal("expected true when auth is not internal")
			}
			if rr.Body.Len() != 0 {
				t.Fatalf("expected no response body when SAR is skipped, got %q", rr.Body.String())
			}
		})
	}
}

// TestMcpDeploymentListUserTokenSkipsSAR verifies list still succeeds with user_token auth
// when RequestIdentity is not injected — SAR is not performed in that mode.
func TestMcpDeploymentListUserTokenSkipsSAR(t *testing.T) {
	factory := &fakeKubeFactory{}
	cfg := config.EnvConfig{AuthMethod: config.AuthMethodUser}
	app := api.NewTestApp(cfg, noopLogger(), factory, nil)

	repo := &mockMcpDeploymentRepo{
		listFn: func(_ context.Context, _ k8s.KubernetesClientInterface, namespace string) (models.McpDeploymentList, error) {
			if namespace != "test-ns" {
				t.Fatalf("unexpected namespace %s", namespace)
			}
			return models.McpDeploymentList{Items: []models.McpDeployment{{Name: "mcp-a"}}, Size: 1}, nil
		},
	}
	withMcpDeploymentRepo(t, repo)

	handler := overrideMcpDeploymentList(app, failDefault(t))
	req := httptest.NewRequest(http.MethodGet, api.McpDeploymentListPath+"?namespace=test-ns", nil)
	rr := httptest.NewRecorder()
	handler(rr, req, nil)

	if rr.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr.Code)
	}
	var resp McpDeploymentListEnvelope
	decodeResponse(t, rr, &resp)
	if len(resp.Data.Items) != 1 || resp.Data.Items[0].Name != "mcp-a" {
		t.Fatalf("unexpected list payload: %+v", resp.Data)
	}
}

func TestMcpDeploymentCreateRefusedWith403(t *testing.T) {
	const otherImage = "quay.io/example/other:1.0"
	rbac := func(group, resource string) error {
		return apierrors.NewForbidden(schema.GroupResource{Group: group, Resource: resource}, "", errors.New("denied"))
	}
	webhook := &apierrors.StatusError{ErrStatus: metav1.Status{
		Status:  metav1.StatusFailure,
		Code:    http.StatusForbidden,
		Reason:  metav1.StatusReasonForbidden,
		Message: `admission webhook "images.example.com" denied the request: images from quay.io are not allowed`,
	}}

	tests := []struct {
		name       string
		body       string
		createErr  error
		mcpServers *mcpServersAccessKubeClient
		configMaps *fakeConfigMapsAccessChecker
		wantBody   string
	}{
		{
			// The check before the create passed, so the caller lost the permission since.
			name:       "the ConfigMap is refused: the caller may not create ConfigMaps",
			body:       `{"data":{"image":"` + openShiftMcpServerTestImage + `",` + mockGatewayRef + `}}`,
			createErr:  rbac("", "configmaps"),
			mcpServers: &mcpServersAccessKubeClient{allow: true},
			configMaps: &fakeConfigMapsAccessChecker{allowed: false, allowFirst: 1},
			wantBody: `{"error":{"code":"403",
				"message":"You don't have permission to create ConfigMaps in this project. Deploying this MCP server creates a ConfigMap for its MCP gateway.",
				"missingPermission":{"verb":"create","resource":"configmaps"}}}`,
		},
		{
			name:       "the caller may not create MCP servers",
			body:       `{"data":{"image":"` + otherImage + `"}}`,
			createErr:  rbac("mcp.x-k8s.io", "mcpservers"),
			mcpServers: &mcpServersAccessKubeClient{allow: false},
			configMaps: &fakeConfigMapsAccessChecker{allowed: true},
			wantBody: `{"error":{"code":"403",
				"message":"You don't have permission to create MCP servers in this project.",
				"missingPermission":{"verb":"create","resource":"mcpservers"}}}`,
		},
		{
			name:       "the access check fails: nothing is claimed about permissions, and the API server's message is passed on",
			body:       `{"data":{"image":"` + otherImage + `"}}`,
			createErr:  webhook,
			mcpServers: &mcpServersAccessKubeClient{checkErr: errors.New("SSAR failed")},
			configMaps: &fakeConfigMapsAccessChecker{allowed: true},
			wantBody: `{"error":{"code":"403",
				"message":"admission webhook \"images.example.com\" denied the request: images from quay.io are not allowed"}}`,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				createFn: func(context.Context, k8s.KubernetesClientInterface, string, models.McpDeploymentCreateRequest) (models.McpDeployment, error) {
					return models.McpDeployment{}, fmt.Errorf("failed to create: %w", tt.createErr)
				},
			})
			reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
			handler := newMcpDeployGateTestAppWithAccess(t, config.AuthMethodUser, reader, tt.mcpServers, tt.configMaps)

			req := httptest.NewRequest(http.MethodPost, api.McpDeploymentListPath+"?namespace=team-ns", strings.NewReader(tt.body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("kubeflow-userid", "test-user")
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, req)

			require.Equal(t, http.StatusForbidden, rr.Code, rr.Body.String())
			assert.JSONEq(t, tt.wantBody, rr.Body.String())
		})
	}
}

func TestMcpDeploymentCreateRefusedObjectIsBadRequest(t *testing.T) {
	invalid := apierrors.NewInvalid(schema.GroupKind{Group: "mcp.x-k8s.io", Kind: "MCPServer"}, "ocp-mcp-server", field.ErrorList{
		field.Invalid(field.NewPath("spec", "config", "port"), 70000, "must be less than or equal to 65535"),
	})
	rr, _ := postGatewayCreate(t, &fakeConfigMapsAccessChecker{allowed: true}, fmt.Errorf("failed to create MCPServer: %w", invalid))

	require.Equal(t, http.StatusBadRequest, rr.Code, rr.Body.String())
	var envelope api.ErrorEnvelope
	require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
	assert.Equal(t, `MCPServer.mcp.x-k8s.io "ocp-mcp-server" is invalid: spec.config.port: Invalid value: 70000: must be less than or equal to 65535`, envelope.Error.Message)
}

func TestMcpDeploymentCreateGatewayConfigMapNameTaken(t *testing.T) {
	rr, _ := postGatewayCreate(t, &fakeConfigMapsAccessChecker{allowed: true}, fmt.Errorf("%w: %q in namespace %q", redhatrepos.ErrMcpDeployConfigMapExists, "ocp-mcp-server-gateway-1a2b", "team-ns"))

	require.Equal(t, http.StatusConflict, rr.Code, rr.Body.String())
	assert.JSONEq(t, `{"error":{"code":"409",
		"message":"A ConfigMap with the name generated for the gateway configuration of this MCP server already exists in this project. Deploy the MCP server again to use another name."}}`, rr.Body.String())
}

func TestMcpDeploymentCreateServerKept(t *testing.T) {
	rr, _ := postGatewayCreate(t, &fakeConfigMapsAccessChecker{allowed: true}, &redhatrepos.McpServerKeptError{Cause: errors.New("failed to create gateway ConfigMap: connection reset by 10.0.0.1")})

	require.Equal(t, http.StatusInternalServerError, rr.Code, rr.Body.String())
	assert.JSONEq(t, `{"error":{"code":"500",
		"message":"The gateway configuration of the MCP server could not be created. The MCP server was created without its gateway configuration, so delete it from the MCP deployments page before you deploy again."}}`, rr.Body.String())
}

const gatewayAndConfigMapsCreateBody = `{"data":{"image":"` + openShiftMcpServerTestImage + `",` + mockGatewayRef + `,"configMaps":[{"name":"server-config","data":{"config.toml":"x"}}]}}`

func TestMcpDeploymentCreateWithGatewayAndConfigMapsChecksConfigMapAccessOnce(t *testing.T) {
	checker := &fakeConfigMapsAccessChecker{}

	rr, creates := postMcpCreate(t, config.AuthMethodUser, gatewayAndConfigMapsCreateBody, &mcpServersAccessKubeClient{allow: true}, checker, nil)

	require.Equal(t, http.StatusForbidden, rr.Code, rr.Body.String())
	assert.JSONEq(t, `{"error":{"code":"403",
		"message":"You don't have permission to create ConfigMaps in this project. Deploying this MCP server creates a ConfigMap for its MCP gateway. Deploying this MCP server creates the ConfigMaps it requires that are missing from this project.",
		"missingPermission":{"verb":"create","resource":"configmaps"}}}`, rr.Body.String())
	assert.Equal(t, []string{"caller team-ns create"}, checker.recordedChecks())
	assert.Zero(t, creates.Load())
}

func TestMcpDeploymentCreateWithGatewayAndConfigMapsSaysWhichConfigMapFailed(t *testing.T) {
	kept := &redhatrepos.McpServerKeptError{Cause: errors.New("failed to create ConfigMap: connection reset by 10.0.0.1")}
	tests := []struct {
		name        string
		createErr   error
		wantMessage string
	}{
		{
			name:        "the gateway ConfigMap",
			createErr:   &redhatrepos.McpDeployConfigMapError{Kind: redhatrepos.McpGatewayConfigMapKind, Name: "ocp-mcp-server-gateway-1a2b", Cause: kept},
			wantMessage: "The gateway configuration of the MCP server could not be created. The MCP server was created without its gateway configuration, so delete it from the MCP deployments page before you deploy again.",
		},
		{
			name:        "a ConfigMap the server requires",
			createErr:   prerequisiteConfigMapError(kept),
			wantMessage: `ConfigMap "server-config" could not be created in this project. ` + prerequisiteServerKept,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr, _ := postMcpCreate(t, config.AuthMethodUser, gatewayAndConfigMapsCreateBody, &mcpServersAccessKubeClient{allow: true}, &fakeConfigMapsAccessChecker{allowed: true}, tt.createErr)

			require.Equal(t, http.StatusInternalServerError, rr.Code, rr.Body.String())
			var envelope api.ErrorEnvelope
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
			assert.Equal(t, tt.wantMessage, envelope.Error.Message)
		})
	}
}
