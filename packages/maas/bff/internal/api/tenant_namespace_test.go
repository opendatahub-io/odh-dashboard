package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"

	k8sErrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	k8stesting "k8s.io/client-go/testing"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	helper "github.com/opendatahub-io/maas-library/bff/internal/helpers"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
	"github.com/opendatahub-io/maas-library/bff/internal/repositories"
)

const (
	testDefaultNamespace = "default-tenant-namespace"
	testTenantNamespace  = "ai-tenant-research"
	testTenantName       = "research"
)

type governanceTestRoute struct {
	method, spec, url, body string
	wantStatus              int
}

// governanceTestRoutes are all routes that work on the MaaSSubscriptions and MaaSAuthPolicies of one namespace.
var governanceTestRoutes = []governanceTestRoute{
	{http.MethodGet, "/api/v1/all-subscriptions", "/api/v1/all-subscriptions", "", http.StatusOK},
	{http.MethodGet, "/api/v1/subscription-info/{name}", "/api/v1/subscription-info/shared", "", http.StatusOK},
	{http.MethodPost, "/api/v1/new-subscription", "/api/v1/new-subscription",
		`{"data":{"name":"created","createAuthPolicy":true,"owner":{"groups":[{"name":"users"}]},"modelRefs":[{"name":"model","namespace":"models","unlimited":true}]}}`, http.StatusCreated},
	{http.MethodPut, "/api/v1/update-subscription/{name}", "/api/v1/update-subscription/shared",
		`{"data":{"owner":{"groups":[{"name":"users"}]},"modelRefs":[{"name":"model","namespace":"models","unlimited":true}]}}`, http.StatusOK},
	{http.MethodDelete, "/api/v1/subscription/{name}", "/api/v1/subscription/shared", "", http.StatusOK},
	{http.MethodGet, "/api/v1/all-policies", "/api/v1/all-policies", "", http.StatusOK},
	{http.MethodGet, "/api/v1/view-policy/{name}", "/api/v1/view-policy/shared", "", http.StatusOK},
	{http.MethodPost, "/api/v1/new-policy", "/api/v1/new-policy",
		`{"data":{"name":"created","subjects":{"groups":[{"name":"users"}]},"modelRefs":[{"name":"model","namespace":"models"}]}}`, http.StatusCreated},
	{http.MethodPut, "/api/v1/update-policy/{name}", "/api/v1/update-policy/shared",
		`{"data":{"subjects":{"groups":[{"name":"users"}]},"modelRefs":[{"name":"model","namespace":"models"}]}}`, http.StatusOK},
	{http.MethodDelete, "/api/v1/delete-policy/{name}", "/api/v1/delete-policy/shared", "", http.StatusOK},
	{http.MethodGet, "/api/v1/yaml", "/api/v1/yaml?name=shared&type=subscription", "", http.StatusOK},
	{http.MethodGet, "/api/v1/yaml", "/api/v1/yaml?name=shared&type=authorizationpolicy", "", http.StatusOK},
}

// tenantWrapperTestRoutes are one read and one write, enough for tests of the tenant wrapper itself. Tests of
// what each route does on its own, such as registering the wrapper, use governanceTestRoutes.
var tenantWrapperTestRoutes = []governanceTestRoute{
	{http.MethodGet, "/api/v1/subscription-info/{name}", "/api/v1/subscription-info/shared", "", http.StatusOK},
	{http.MethodPut, "/api/v1/update-policy/{name}", "/api/v1/update-policy/shared",
		`{"data":{"subjects":{"groups":[{"name":"users"}]},"modelRefs":[{"name":"model","namespace":"models"}]}}`, http.StatusOK},
}

// fakeCallerFactory gives every request a client that stands for the caller's token.
type fakeCallerFactory struct {
	kubernetes.KubernetesClientFactory
	client dynamic.Interface
}

type fakeCallerClient struct {
	kubernetes.KubernetesClientInterface
	client dynamic.Interface
}

func (f *fakeCallerFactory) GetClient(context.Context) (kubernetes.KubernetesClientInterface, error) {
	return &fakeCallerClient{client: f.client}, nil
}

func (f *fakeCallerFactory) ExtractRequestIdentity(http.Header) (*kubernetes.RequestIdentity, error) {
	return &kubernetes.RequestIdentity{UserID: "user@example.com"}, nil
}

func (f *fakeCallerFactory) ValidateRequestIdentity(*kubernetes.RequestIdentity) error { return nil }

func (c *fakeCallerClient) GetDynamicClient() dynamic.Interface { return c.client }

// tenantNamespaceTestEnv holds the two Kubernetes identities apart: what the caller reads and writes, and
// what the BFF reads with its service account.
type tenantNamespaceTestEnv struct {
	app            *App
	caller         *dynamicfake.FakeDynamicClient
	serviceAccount *dynamicfake.FakeDynamicClient
}

func newTestDynamicClient(objects ...runtime.Object) *dynamicfake.FakeDynamicClient {
	return dynamicfake.NewSimpleDynamicClientWithCustomListKinds(runtime.NewScheme(), map[schema.GroupVersionResource]string{
		constants.MaaSSubscriptionGvr: "MaaSSubscriptionList",
		constants.MaaSAuthPolicyGvr:   "MaaSAuthPolicyList",
		constants.MaaSModelRefGvr:     "MaaSModelRefList",
		constants.AITenantGvr:         "AITenantList",
	}, objects...)
}

func testMaaSObject(kind, namespace, name string) *unstructured.Unstructured {
	return &unstructured.Unstructured{Object: map[string]any{
		"apiVersion": "maas.opendatahub.io/v1alpha1",
		"kind":       kind,
		"metadata":   map[string]any{"name": name, "namespace": namespace},
	}}
}

func testAITenant(tenantNamespace string) *unstructured.Unstructured {
	aiTenant := testMaaSObject("AITenant", config.DefaultAITenantNamespace, testTenantName)
	if tenantNamespace != "" {
		aiTenant.Object["status"] = map[string]any{"tenantNamespace": tenantNamespace}
	}
	return aiTenant
}

func newTenantNamespaceTestEnv(t *testing.T, tenant models.TenantInfo, aiTenants ...runtime.Object) *tenantNamespaceTestEnv {
	t.Helper()
	testLogger := slog.New(slog.NewTextHandler(io.Discard, nil))
	fakeServer := maas.CreateMaasFakeServer()
	t.Cleanup(fakeServer.Close)
	cache, _ := newGatewayTestTenantCache([]models.TenantInfo{tenant}, nil)
	t.Cleanup(cache.Stop)

	caller := newTestDynamicClient(
		testMaaSObject("MaaSSubscription", testDefaultNamespace, "shared"),
		testMaaSObject("MaaSAuthPolicy", testDefaultNamespace, "shared"),
		testMaaSObject("MaaSSubscription", testTenantNamespace, "shared"),
		testMaaSObject("MaaSAuthPolicy", testTenantNamespace, "shared"),
	)
	serviceAccount := newTestDynamicClient(aiTenants...)
	factory := &fakeCallerFactory{client: caller}
	cfg := config.EnvConfig{
		AuthMethod:                config.AuthMethodUser,
		MockHTTPClient:            true,
		MaasApiUrl:                fakeServer.URL,
		MaaSSubscriptionNamespace: testDefaultNamespace,
		AITenantNamespace:         config.DefaultAITenantNamespace,
	}
	repos, err := newTestRepositories(testLogger, factory, cfg, false)
	if err != nil {
		t.Fatalf("newTestRepositories: %v", err)
	}
	repos.AITenants = repositories.NewAITenantsRepository(cfg.AITenantNamespace, func() (dynamic.Interface, error) {
		return serviceAccount, nil
	})
	return &tenantNamespaceTestEnv{
		app: &App{
			config:                  cfg,
			logger:                  testLogger,
			kubernetesClientFactory: factory,
			repositories:            repos,
			maasApiURL:              helper.NewMaasApiURLHolder(cfg.MaasApiUrl),
			tenantCache:             cache,
		},
		caller:         caller,
		serviceAccount: serviceAccount,
	}
}

func (env *tenantNamespaceTestEnv) do(route governanceTestRoute, tenants ...string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(route.method, route.url, strings.NewReader(route.body))
	request.Header.Set("Content-Type", "application/json")
	for _, tenant := range tenants {
		request.Header.Add(constants.MaaSTenantHeader, tenant)
	}
	rr := httptest.NewRecorder()
	env.app.Routes().ServeHTTP(rr, request)
	return rr
}

// governanceNamespaces returns the namespaces in which the caller used subscriptions and policies.
func (env *tenantNamespaceTestEnv) governanceNamespaces() []string {
	var namespaces []string
	for _, action := range env.caller.Actions() {
		if action.GetResource() == constants.MaaSModelRefGvr {
			continue
		}
		if !slices.Contains(namespaces, action.GetNamespace()) {
			namespaces = append(namespaces, action.GetNamespace())
		}
	}
	return namespaces
}

func assertErrorCode(t *testing.T, rr *httptest.ResponseRecorder, wantStatus int, wantCode string) {
	t.Helper()
	var response HTTPError
	if err := json.Unmarshal(rr.Body.Bytes(), &response); err != nil {
		t.Fatalf("decode %q: %v", rr.Body.String(), err)
	}
	if rr.Code != wantStatus || response.Error.Code != wantCode {
		t.Fatalf("answer = %d %q, want %d %q", rr.Code, response.Error.Code, wantStatus, wantCode)
	}
}

func TestGovernanceRoutesUseTheNamespaceOfTheTenant(t *testing.T) {
	fromDiscovery := models.TenantInfo{Name: testTenantName, TenantNamespace: testTenantNamespace}
	withoutNamespace := models.TenantInfo{Name: testTenantName}

	for _, route := range governanceTestRoutes {
		t.Run(route.method+" "+route.url, func(t *testing.T) {
			for _, test := range []struct {
				name        string
				tenant      models.TenantInfo
				header      []string
				want        string
				wantSAReads int
			}{
				{"no header", withoutNamespace, nil, testDefaultNamespace, 0},
				{"namespace from the AITenant", withoutNamespace, []string{" Research "}, testTenantNamespace, 1},
				{"namespace from discovery", fromDiscovery, []string{testTenantName}, testTenantNamespace, 0},
			} {
				t.Run(test.name, func(t *testing.T) {
					env := newTenantNamespaceTestEnv(t, test.tenant, testAITenant(testTenantNamespace))
					rr := env.do(route, test.header...)
					if rr.Code != route.wantStatus {
						t.Fatalf("status = %d, want %d; body = %s", rr.Code, route.wantStatus, rr.Body.String())
					}
					if got := env.governanceNamespaces(); !slices.Equal(got, []string{test.want}) {
						t.Fatalf("namespaces = %q, want only %q", got, test.want)
					}
					if got := len(env.serviceAccount.Actions()); got != test.wantSAReads {
						t.Fatalf("service account reads = %d, want %d", got, test.wantSAReads)
					}
				})
			}
		})
	}
}

// One BFF serves all tenants, so no request may leave its namespace behind for the next one.
func TestGovernanceRoutesKeepSeveralTenantsApart(t *testing.T) {
	const otherTenantName, otherTenantNamespace = "sales", "ai-tenant-sales"
	for _, route := range tenantWrapperTestRoutes {
		t.Run(route.method+" "+route.url, func(t *testing.T) {
			env := newTenantNamespaceTestEnv(t, models.TenantInfo{Name: testTenantName}, testAITenant(testTenantNamespace))
			cache, _ := newGatewayTestTenantCache([]models.TenantInfo{
				{Name: testTenantName},
				{Name: otherTenantName, TenantNamespace: otherTenantNamespace},
			}, nil)
			t.Cleanup(cache.Stop)
			env.app.tenantCache = cache

			for _, request := range []struct {
				header []string
				want   string
			}{
				{[]string{testTenantName}, testTenantNamespace},
				{[]string{otherTenantName}, otherTenantNamespace},
				{nil, testDefaultNamespace},
				{[]string{testTenantName}, testTenantNamespace},
			} {
				env.caller.ClearActions()
				env.do(route, request.header...)
				if got := env.governanceNamespaces(); !slices.Equal(got, []string{request.want}) {
					t.Fatalf("namespaces for %q = %q, want only %q", request.header, got, request.want)
				}
			}
		})
	}
}

// With internal authentication every caller shares the BFF's credentials, so the header is refused.
func TestGovernanceRoutesWithInternalAuthentication(t *testing.T) {
	for _, route := range tenantWrapperTestRoutes {
		t.Run(route.method+" "+route.url, func(t *testing.T) {
			env := newTenantNamespaceTestEnv(t, models.TenantInfo{Name: testTenantName}, testAITenant(testTenantNamespace))
			env.app.config.AuthMethod = config.AuthMethodInternal

			assertErrorCode(t, env.do(route, testTenantName), http.StatusServiceUnavailable, "configuration_error")
			if actions := append(env.caller.Actions(), env.serviceAccount.Actions()...); len(actions) != 0 {
				t.Fatalf("a client was used: %v", actions)
			}

			rr := env.do(route)
			if rr.Code != route.wantStatus {
				t.Fatalf("status without the header = %d, want %d; body = %s", rr.Code, route.wantStatus, rr.Body.String())
			}
			if got := env.governanceNamespaces(); !slices.Equal(got, []string{testDefaultNamespace}) {
				t.Fatalf("namespaces without the header = %q, want only %q", got, testDefaultNamespace)
			}
		})
	}
}

// A tenant that cannot be resolved must end the request before the caller's client is used.
func TestGovernanceRoutesNeverFallBackToTheDefaultNamespace(t *testing.T) {
	aiTenants := constants.AITenantGvr.GroupResource()
	for _, test := range []struct {
		name       string
		header     []string
		aiTenants  []runtime.Object
		readErr    error
		wantStatus int
		wantCode   string
	}{
		{"two headers", []string{testTenantName, "other"}, nil, nil, http.StatusBadRequest, "tenant_header_invalid"},
		{"empty header", []string{" "}, nil, nil, http.StatusBadRequest, "tenant_header_invalid"},
		{"unknown tenant", []string{"unknown"}, nil, nil, http.StatusNotFound, "tenant_not_found"},
		{"AITenant is gone", []string{testTenantName}, nil, nil, http.StatusNotFound, "tenant_not_found"},
		{"AITenant without a namespace", []string{testTenantName}, []runtime.Object{testAITenant("")}, nil, http.StatusServiceUnavailable, "tenant_lookup_unavailable"},
		{"service account may not read", []string{testTenantName}, nil, k8sErrors.NewForbidden(aiTenants, testTenantName, errors.New("no")), http.StatusServiceUnavailable, "tenant_lookup_unavailable"},
		{"read fails", []string{testTenantName}, nil, errors.New("connection refused"), http.StatusServiceUnavailable, "tenant_lookup_unavailable"},
	} {
		t.Run(test.name, func(t *testing.T) {
			for _, route := range tenantWrapperTestRoutes {
				env := newTenantNamespaceTestEnv(t, models.TenantInfo{Name: testTenantName}, test.aiTenants...)
				if test.readErr != nil {
					env.serviceAccount.PrependReactor("get", "aitenants", func(k8stesting.Action) (bool, runtime.Object, error) {
						return true, nil, test.readErr
					})
				}
				assertErrorCode(t, env.do(route, test.header...), test.wantStatus, test.wantCode)
				if actions := env.caller.Actions(); len(actions) != 0 {
					t.Fatalf("%s %s: caller client was used: %v", route.method, route.url, actions)
				}
			}
		})
	}
}

func TestGovernanceRoutesKeepKubernetesForbidden(t *testing.T) {
	for _, route := range governanceTestRoutes {
		for _, header := range [][]string{nil, {testTenantName}} {
			t.Run(fmt.Sprintf("%s %s %q", route.method, route.url, header), func(t *testing.T) {
				env := newTenantNamespaceTestEnv(t, models.TenantInfo{Name: testTenantName}, testAITenant(testTenantNamespace))
				env.caller.PrependReactor("*", "*", func(action k8stesting.Action) (bool, runtime.Object, error) {
					return true, nil, k8sErrors.NewForbidden(action.GetResource().GroupResource(), "",
						fmt.Errorf("not allowed in the namespace %q", action.GetNamespace()))
				})
				rr := env.do(route, header...)
				assertErrorCode(t, rr, http.StatusForbidden, "403")
				if strings.Contains(rr.Body.String(), testTenantNamespace) {
					t.Fatalf("body names the namespace of the tenant: %s", rr.Body.String())
				}
			})
		}
	}
}

// When the policy of a new subscription is refused, the BFF deletes the subscription again. In another
// namespace that delete would remove a subscription of a different tenant.
func TestFailedCreateCleansUpInTheNamespaceOfTheTenant(t *testing.T) {
	env := newTenantNamespaceTestEnv(t, models.TenantInfo{Name: testTenantName}, testAITenant(testTenantNamespace))
	env.caller.PrependReactor("create", "maasauthpolicies", func(action k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, k8sErrors.NewForbidden(action.GetResource().GroupResource(), "", errors.New("not allowed"))
	})
	route := governanceTestRoute{method: http.MethodPost, url: constants.SubscriptionCreatePath,
		body: `{"data":{"name":"created","createAuthPolicy":true,"owner":{"groups":[{"name":"users"}]},"modelRefs":[{"name":"model","namespace":"models","unlimited":true}]}}`}

	assertErrorCode(t, env.do(route, testTenantName), http.StatusForbidden, "403")

	var deleted []string
	for _, action := range env.caller.Actions() {
		if deletion, ok := action.(k8stesting.DeleteAction); ok {
			deleted = append(deleted, action.GetResource().Resource+" "+action.GetNamespace()+"/"+deletion.GetName())
		}
	}
	if want := []string{"maassubscriptions " + testTenantNamespace + "/created"}; !slices.Equal(deleted, want) {
		t.Fatalf("deleted = %q, want %q", deleted, want)
	}
	if got := env.governanceNamespaces(); !slices.Equal(got, []string{testTenantNamespace}) {
		t.Fatalf("namespaces = %q, want only %q", got, testTenantNamespace)
	}
}

// A tenant admin may read the subscriptions and policies of the tenant, but not list the models of the cluster.
func TestDetailsWithoutTheRightToListModels(t *testing.T) {
	forbidden := k8sErrors.NewForbidden(constants.MaaSModelRefGvr.GroupResource(), "", errors.New("not at the cluster scope"))
	modelRefs := []any{
		map[string]any{"name": "model-a", "namespace": "models"},
		map[string]any{"name": "model-b", "namespace": "other-models"},
	}
	for _, details := range []struct {
		url, kind string
		resource  schema.GroupVersionResource
	}{
		{"/api/v1/subscription-info/shared", "MaaSSubscription", constants.MaaSSubscriptionGvr},
		{"/api/v1/view-policy/shared", "MaaSAuthPolicy", constants.MaaSAuthPolicyGvr},
	} {
		for _, test := range []struct {
			name       string
			header     []string
			namespace  string
			listErr    error
			wantStatus int
		}{
			{"no header", nil, testDefaultNamespace, forbidden, http.StatusOK},
			{"tenant", []string{testTenantName}, testTenantNamespace, forbidden, http.StatusOK},
			{"another error", []string{testTenantName}, testTenantNamespace, errors.New("connection refused"), http.StatusInternalServerError},
		} {
			t.Run(details.kind+" "+test.name, func(t *testing.T) {
				env := newTenantNamespaceTestEnv(t, models.TenantInfo{Name: testTenantName}, testAITenant(testTenantNamespace))
				object := testMaaSObject(details.kind, test.namespace, "shared")
				object.Object["spec"] = map[string]any{"modelRefs": modelRefs}
				if err := env.caller.Tracker().Update(details.resource, object, test.namespace); err != nil {
					t.Fatalf("store the test object: %v", err)
				}
				env.caller.PrependReactor("list", "maasmodelrefs", func(k8stesting.Action) (bool, runtime.Object, error) {
					return true, nil, test.listErr
				})

				rr := env.do(governanceTestRoute{method: http.MethodGet, url: details.url}, test.header...)
				if rr.Code != test.wantStatus {
					t.Fatalf("status = %d, want %d; body = %s", rr.Code, test.wantStatus, rr.Body.String())
				}
				if test.wantStatus != http.StatusOK {
					return
				}
				var response Envelope[struct {
					ModelRefs []models.MaaSModelRefSummary `json:"modelRefs"`
				}, None]
				if err := json.Unmarshal(rr.Body.Bytes(), &response); err != nil {
					t.Fatalf("decode %q: %v", rr.Body.String(), err)
				}
				want := []models.MaaSModelRefSummary{
					{Name: "model-a", Namespace: "models"},
					{Name: "model-b", Namespace: "other-models"},
				}
				if !reflect.DeepEqual(response.Data.ModelRefs, want) {
					t.Fatalf("modelRefs = %+v, want %+v", response.Data.ModelRefs, want)
				}
				// The frontend refuses a summary without these two strings.
				if body := strings.Join(strings.Fields(rr.Body.String()), ""); !strings.Contains(body, `"modelRef":{"kind":"","name":""}`) {
					t.Fatalf("no empty modelRef in %s", body)
				}
			})
		}
	}
}

func TestAdminSubscriptionsNamespace(t *testing.T) {
	route := governanceTestRoute{method: http.MethodGet, url: constants.AdminSubscriptionListPath}
	gateway := models.GatewayMetadata{ExternalURL: "https://research.example.com"}
	for _, test := range []struct {
		name, fromDiscovery string
		header              []string
		want                string
	}{
		{"no header", "", nil, testDefaultNamespace},
		{"namespace from discovery", testTenantNamespace, []string{testTenantName}, testTenantNamespace},
		{"namespace not sent", "", []string{testTenantName}, ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			env := newTenantNamespaceTestEnv(t, models.TenantInfo{Name: testTenantName, TenantNamespace: test.fromDiscovery, Gateway: gateway})
			rr := env.do(route, test.header...)
			// Raw maps, because the frontend needs the field as a string also when it is empty.
			var response Envelope[[]map[string]any, None]
			if err := json.Unmarshal(rr.Body.Bytes(), &response); err != nil || rr.Code != http.StatusOK || len(response.Data) == 0 {
				t.Fatalf("answer = %d %s (%v)", rr.Code, rr.Body.String(), err)
			}
			for _, subscription := range response.Data {
				if got, ok := subscription["namespace"].(string); !ok || got != test.want {
					t.Errorf("namespace of %v = %v, want %q", subscription["name"], subscription["namespace"], test.want)
				}
			}
			// The service account of the MaaS Portal may not read AITenants.
			if actions := env.serviceAccount.Actions(); len(actions) != 0 {
				t.Errorf("service account was used: %v", actions)
			}
		})
	}
}
