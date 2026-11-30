package api

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
	"github.com/opendatahub-io/maas-library/bff/internal/repositories"
)

func TestListModelsHandler_AdminMergesK8sModelRefs(t *testing.T) {
	// Stub the admin probe: this test exercises the admin merge, not the probe itself.
	originalCheck := isMaasAdminCheck
	isMaasAdminCheck = func(*App, *http.Request) (bool, error) { return true, nil }
	t.Cleanup(func() { isMaasAdminCheck = originalCheck })

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"object":"list","data":[{"id":"member-model","object":"model","owned_by":"team-a/member-model"}]}`)
	}))
	defer upstream.Close()

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.EnvConfig{MaasApiUrl: upstream.URL}
	mockModelRefs := repositories.NewMockMaaSModelRefsRepository(logger)
	repos, err := repositories.NewRepositories(logger, nil, cfg, nil, nil, mockModelRefs, nil, nil, nil, nil)
	if err != nil {
		t.Fatalf("NewRepositories: %v", err)
	}
	app := &App{config: cfg, logger: logger, repositories: repos}

	req := httptest.NewRequest(http.MethodGet, "/api/v1/models", nil)
	ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "identity-token"})
	rr := httptest.NewRecorder()
	ListModelsHandler(app, rr, req.WithContext(ctx), nil)

	if rr.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body = %s", rr.Code, rr.Body.String())
	}
	var response Envelope[models.MaaSModelsResponse, None]
	if err := json.Unmarshal(rr.Body.Bytes(), &response); err != nil {
		t.Fatalf("decode response: %v", err)
	}

	merged := make(map[string]models.MaaSModel)
	for _, model := range response.Data.Data {
		merged[model.ID] = model
	}
	if _, ok := merged["member-model"]; !ok {
		t.Errorf("catalog model missing from merged response: %+v", response.Data.Data)
	}
	// Mock MaaSModelRefs include granite-3-8b-instruct (Ready, with endpoint) —
	// it must be merged with the K8s-derived shape.
	granite, ok := merged["granite-3-8b-instruct"]
	if !ok {
		t.Fatalf("K8s model ref not merged: %+v", response.Data.Data)
	}
	if granite.OwnedBy != "maas-models/granite-3-8b-instruct" {
		t.Errorf("owned_by = %q, want namespace-qualified", granite.OwnedBy)
	}
	if granite.URL != "https://granite-3-8b-instruct.example.com" {
		t.Errorf("url = %q, want MaaSModelRef endpoint", granite.URL)
	}
	if !granite.Ready {
		t.Error("Ready = false, want true for Ready-phase model ref")
	}
	if granite.ModelDetails == nil || granite.ModelDetails.DisplayName != "Granite 3 8B Instruct" {
		t.Errorf("modelDetails = %+v, want display name from model ref", granite.ModelDetails)
	}
}

func TestListModelsHandler_NonAdminCatalogUnchanged(t *testing.T) {
	originalCheck := isMaasAdminCheck
	isMaasAdminCheck = func(*App, *http.Request) (bool, error) { return false, nil }
	t.Cleanup(func() { isMaasAdminCheck = originalCheck })

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"object":"list","data":[{"id":"member-model","object":"model"}]}`)
	}))
	defer upstream.Close()

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.EnvConfig{MaasApiUrl: upstream.URL}
	// A real (non-mock) MaaSModelRefs repository with a nil factory fails if
	// listed — proving the admin merge path is not entered for non-admins.
	modelRefsRepo := repositories.NewMaaSModelRefsRepository(logger, nil)
	repos, err := repositories.NewRepositories(logger, nil, cfg, nil, nil, modelRefsRepo, nil, nil, nil, nil)
	if err != nil {
		t.Fatalf("NewRepositories: %v", err)
	}
	app := &App{config: cfg, logger: logger, repositories: repos}

	req := httptest.NewRequest(http.MethodGet, "/api/v1/models", nil)
	ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "identity-token"})
	rr := httptest.NewRecorder()
	ListModelsHandler(app, rr, req.WithContext(ctx), nil)

	if rr.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body = %s", rr.Code, rr.Body.String())
	}
	var response Envelope[models.MaaSModelsResponse, None]
	if err := json.Unmarshal(rr.Body.Bytes(), &response); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if len(response.Data.Data) != 1 || response.Data.Data[0].ID != "member-model" {
		t.Fatalf("non-admin catalog was modified: %+v", response.Data.Data)
	}
}

func TestListModelsHandler_GenAIEnrichmentSkipsAdminMerge(t *testing.T) {
	originalCheck := isMaasAdminCheck
	isMaasAdminCheck = func(*App, *http.Request) (bool, error) { return true, nil }
	t.Cleanup(func() { isMaasAdminCheck = originalCheck })

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"object":"list","data":[{"id":"member-model","object":"model"}]}`)
	}))
	defer upstream.Close()

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.EnvConfig{MaasApiUrl: upstream.URL}
	modelRefsRepo := repositories.NewMaaSModelRefsRepository(logger, nil)
	repos, err := repositories.NewRepositories(logger, nil, cfg, nil, nil, modelRefsRepo, nil, nil, nil, nil)
	if err != nil {
		t.Fatalf("NewRepositories: %v", err)
	}
	app := &App{config: cfg, logger: logger, repositories: repos}

	req := httptest.NewRequest(http.MethodGet, "/api/v1/models", nil)
	req.Header.Set("X-MaaS-Return-All-Models", "true")
	ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "identity-token"})
	rr := httptest.NewRecorder()
	ListModelsHandler(app, rr, req.WithContext(ctx), nil)

	if rr.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body = %s", rr.Code, rr.Body.String())
	}
	var response Envelope[models.MaaSModelsResponse, None]
	if err := json.Unmarshal(rr.Body.Bytes(), &response); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if len(response.Data.Data) != 1 || response.Data.Data[0].ID != "member-model" {
		t.Fatalf("Gen-AI enrichment path should not merge K8s models: %+v", response.Data.Data)
	}
}

func TestMergeCatalogWithK8sModelRefs(t *testing.T) {
	catalog := []models.MaaSModel{
		{ID: "catalog-model", OwnedBy: "team-a/catalog-model", URL: "https://catalog.example.com"},
		{ID: "shared-model", OwnedBy: "team-a/shared-model", URL: "https://catalog.example.com"},
		// Fully-qualified catalog id (LLMInferenceService form) — must dedupe against
		// a K8s ref whose resolvedModelAlias matches even though the CR name differs.
		{ID: "publishers/team-b/models/alias-model", OwnedBy: "team-b/alias-model", URL: "https://catalog.example.com"},
	}
	refs := []models.MaaSModelRefSummary{
		// Duplicate by id — catalog entry wins.
		{Name: "catalog-model", Namespace: "team-b", Phase: "Ready", Endpoint: "https://ignored.example.com"},
		// Duplicate by owned_by (same namespace/name as a catalog entry) — skipped.
		{Name: "shared-model", Namespace: "team-a", Phase: "Ready", Endpoint: "https://ignored.example.com"},
		// Duplicate by resolvedModelAlias against a fully-qualified catalog id — skipped.
		{
			Name:               "alias-model",
			Namespace:          "team-b",
			Phase:              "Ready",
			Endpoint:           "https://ignored.example.com",
			ResolvedModelAlias: "publishers/team-b/models/alias-model",
		},
		// No endpoint or hostname — cannot provide connection details, skipped.
		{Name: "no-endpoint-model", Namespace: "team-b", Phase: "Ready"},
		// Merged entry with alias, gateway hostname, and capabilities.
		{
			Name:               "k8s-model",
			Namespace:          "team-b",
			Phase:              "Ready",
			HTTPRouteHostnames: []string{"gw.example.com"},
			ResolvedModelAlias: "publishers/team-b/models/k8s-model",
			DisplayName:        "K8s Model",
			Description:        "From the K8s inventory",
			ModelCapabilities:  []string{"text-generation"},
		},
		// Merged entry with a path-bearing endpoint — path must be stripped.
		{
			Name:      "path-model",
			Namespace: "team-c",
			Phase:     "Ready",
			Endpoint:  "https://path.example.com/v1/somepath",
		},
	}

	merged := mergeCatalogWithK8sModelRefs(catalog, refs)
	if len(merged) != 5 {
		t.Fatalf("merged length = %d, want 5: %+v", len(merged), merged)
	}
	byID := make(map[string]models.MaaSModel)
	for _, model := range merged {
		byID[model.ID] = model
	}

	k8sModel, ok := byID["publishers/team-b/models/k8s-model"]
	if !ok {
		t.Fatalf("K8s model ref not merged with alias id: %+v", merged)
	}
	if k8sModel.OwnedBy != "team-b/k8s-model" || k8sModel.URL != "https://gw.example.com" || !k8sModel.Ready {
		t.Errorf("unexpected merged model: %+v", k8sModel)
	}
	if k8sModel.ModelDetails == nil || k8sModel.ModelDetails.DisplayName != "K8s Model" || len(k8sModel.ModelDetails.ModelCapabilities) != 1 {
		t.Errorf("unexpected model details: %+v", k8sModel.ModelDetails)
	}

	pathModel, ok := byID["path-model"]
	if !ok {
		t.Fatalf("path model not merged: %+v", merged)
	}
	if pathModel.URL != "https://path.example.com" {
		t.Errorf("url = %q, want path-stripped base URL", pathModel.URL)
	}

	// With an empty catalog nothing is a duplicate; only refs with a usable
	// hostname or endpoint merge.
	empty := mergeCatalogWithK8sModelRefs(nil, refs)
	if len(empty) != 5 {
		t.Fatalf("empty-catalog merge length = %d, want 5: %+v", len(empty), empty)
	}
}

func TestK8sModelRefURL(t *testing.T) {
	cases := []struct {
		name string
		ref  models.MaaSModelRefSummary
		want string
	}{
		{
			name: "hostname takes precedence over endpoint",
			ref:  models.MaaSModelRefSummary{HTTPRouteHostnames: []string{"gw.example.com"}, Endpoint: "https://other.example.com/path"},
			want: "https://gw.example.com",
		},
		{
			name: "endpoint path and query stripped",
			ref:  models.MaaSModelRefSummary{Endpoint: "https://host.example.com/base/v1?x=1"},
			want: "https://host.example.com",
		},
		{
			name: "schemeless endpoint gets https",
			ref:  models.MaaSModelRefSummary{Endpoint: "host.example.com"},
			want: "https://host.example.com",
		},
		{
			name: "protocol-relative endpoint gets https",
			ref:  models.MaaSModelRefSummary{Endpoint: "//host.example.com"},
			want: "https://host.example.com",
		},
		{
			name: "http upgraded to https",
			ref:  models.MaaSModelRefSummary{Endpoint: "http://host.example.com"},
			want: "https://host.example.com",
		},
		{
			name: "empty hostname falls back to endpoint",
			ref:  models.MaaSModelRefSummary{HTTPRouteHostnames: []string{""}, Endpoint: "https://host.example.com"},
			want: "https://host.example.com",
		},
		{
			name: "neither available",
			ref:  models.MaaSModelRefSummary{},
			want: "",
		},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			if got := k8sModelRefURL(tt.ref); got != tt.want {
				t.Errorf("k8sModelRefURL() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestK8sModelRefID(t *testing.T) {
	if got := k8sModelRefID(models.MaaSModelRefSummary{Name: "cr-name", ResolvedModelAlias: "publishers/ns/models/alias"}); got != "publishers/ns/models/alias" {
		t.Errorf("k8sModelRefID() = %q, want alias", got)
	}
	if got := k8sModelRefID(models.MaaSModelRefSummary{Name: "cr-name"}); got != "cr-name" {
		t.Errorf("k8sModelRefID() = %q, want CR name fallback", got)
	}
}

func TestListModelsHandler_OnlyForwardsAllowlistedHeaders(t *testing.T) {
	// This test exercises header forwarding only; stub the admin probe so the
	// merge path does not attempt a real access review with the test token.
	originalCheck := isMaasAdminCheck
	isMaasAdminCheck = func(*App, *http.Request) (bool, error) { return false, nil }
	t.Cleanup(func() { isMaasAdminCheck = originalCheck })

	for _, tt := range []struct {
		name   string
		values []string
	}{
		{name: "portal request without enrichment header"},
		{name: "Gen-AI request with enrichment header", values: []string{"true"}},
		{name: "explicit false is preserved", values: []string{"false"}},
		{name: "multiple values are preserved", values: []string{"true", "false"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			incomingHeaders := http.Header{
				"Authorization":            {"Bearer incoming-token"},
				"Content-Type":             {"text/plain"},
				"Cookie":                   {"session=incoming-session"},
				"X-Forwarded-Access-Token": {"gateway-token"},
				"X-Gateway-Auth":           {"gateway-identity"},
				"X-Maas-Identity":          {"gateway-maas-identity"},
				"X-Maas-Username":          {"gateway-username"},
				"X-Maas-Group":             {"gateway-group"},
			}
			for _, value := range tt.values {
				incomingHeaders.Add("X-MaaS-Return-All-Models", value)
			}
			called := false
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				called = true
				if r.Method != http.MethodGet || r.URL.Path != "/v1/models" {
					t.Errorf("upstream request = %s %s, want GET /v1/models", r.Method, r.URL.Path)
				}
				if got := r.Header.Get("Authorization"); got != "Bearer identity-token" {
					t.Errorf("Authorization = %q, want context identity token", got)
				}
				if got := r.Header.Get("Content-Type"); got != "application/json" {
					t.Errorf("Content-Type = %q, want application/json", got)
				}
				if got := r.Header.Values("X-MaaS-Return-All-Models"); !reflect.DeepEqual(got, tt.values) {
					t.Errorf("enrichment header = %v, want %v", got, tt.values)
				}
				for _, name := range []string{"Cookie", "X-Forwarded-Access-Token", "X-Gateway-Auth", "X-Maas-Identity", "X-Maas-Username", "X-Maas-Group"} {
					if got := r.Header.Get(name); got != "" {
						t.Errorf("incoming header %s was forwarded: %q", name, got)
					}
				}
				w.Header().Set("Content-Type", "application/json")
				_, _ = io.WriteString(w, `{"object":"list","data":[{"id":"test-model","object":"model","subscriptions":[{"name":"standard"},{"name":"premium"}]}]}`)
			}))
			defer upstream.Close()

			logger := slog.New(slog.NewTextHandler(io.Discard, nil))
			cfg := config.EnvConfig{MaasApiUrl: upstream.URL}
			repos, err := repositories.NewRepositories(logger, nil, cfg, nil, nil, nil, nil, nil, nil, nil)
			if err != nil {
				t.Fatalf("NewRepositories: %v", err)
			}
			app := &App{config: cfg, logger: logger, repositories: repos}

			req := httptest.NewRequest(http.MethodGet, "/api/v1/models", nil)
			req.Header = incomingHeaders.Clone()
			ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "identity-token"})
			rr := httptest.NewRecorder()
			ListModelsHandler(app, rr, req.WithContext(ctx), nil)

			if !called {
				t.Fatal("expected upstream MaaS API request")
			}
			if rr.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200; body = %s", rr.Code, rr.Body.String())
			}
			var response Envelope[models.MaaSModelsResponse, None]
			if err := json.Unmarshal(rr.Body.Bytes(), &response); err != nil {
				t.Fatalf("decode response: %v", err)
			}
			if response.Data.Object != "list" || len(response.Data.Data) != 1 || response.Data.Data[0].ID != "test-model" {
				t.Fatalf("unexpected model list: %+v", response.Data)
			}
			subscriptions := response.Data.Data[0].Subscriptions
			if len(subscriptions) != 2 || subscriptions[0].Name != "standard" || subscriptions[1].Name != "premium" {
				t.Errorf("unexpected subscriptions: %+v", subscriptions)
			}
			if !reflect.DeepEqual(req.Header, incomingHeaders) {
				t.Error("incoming headers were mutated")
			}
		})
	}
}
