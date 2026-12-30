package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/maas-library/bff/internal/mocks"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
	"github.com/opendatahub-io/maas-library/bff/internal/repositories"
)

// serviceTemplateModelRefsRepo answers the model lookup of a service template with its own function.
type serviceTemplateModelRefsRepo struct {
	repositories.MaaSModelRefsRepositoryInterface
	list func() ([]models.MaaSModelRefSummary, error)
}

func (r *serviceTemplateModelRefsRepo) ListMaaSModelRefs(context.Context) ([]models.MaaSModelRefSummary, error) {
	return r.list()
}

// newServiceTemplateRoutes returns the routes of one BFF, so that a test can see its own changes.
func newServiceTemplateRoutes(mockHTTPClient bool) http.Handler {
	return newServiceTemplateRoutesWithModels(mockHTTPClient, repositories.NewMockMaaSModelRefsRepository(slog.New(slog.NewTextHandler(io.Discard, nil))))
}

func newServiceTemplateRoutesWithModels(mockHTTPClient bool, modelRefsRepo repositories.MaaSModelRefsRepositoryInterface) http.Handler {
	fakeServer := maas.CreateMaasFakeServer()
	DeferCleanup(fakeServer.Close)
	return newServiceTemplateRoutesWithMaasAPI(mockHTTPClient, modelRefsRepo, fakeServer.URL)
}

func newServiceTemplateRoutesWithMaasAPI(mockHTTPClient bool, modelRefsRepo repositories.MaaSModelRefsRepositoryInterface, maasAPIURL string) http.Handler {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.EnvConfig{AuthMethod: config.AuthMethodInternal, MockHTTPClient: mockHTTPClient, MaasApiUrl: maasAPIURL}
	repos, err := repositories.NewRepositories(logger, k8Factory, cfg, nil, nil, modelRefsRepo, nil, nil, nil, nil)
	Expect(err).NotTo(HaveOccurred())
	// Like the tenants of the fake MaaS API, these have a gateway address that does not exist.
	tenants := []models.TenantInfo{}
	for _, name := range []string{mocks.MockDefaultTenant, mocks.MockSecondTenant, mocks.MockForbiddenTenant} {
		tenants = append(tenants, models.TenantInfo{Name: name, Gateway: models.GatewayMetadata{Name: "gateway", ExternalURL: "https://maas.invalid"}})
	}
	tenantCache, _ := newGatewayTestTenantCache(tenants, nil)
	DeferCleanup(tenantCache.Stop)
	app := &App{config: cfg, logger: logger, kubernetesClientFactory: k8Factory, repositories: repos, tenantCache: tenantCache}
	return app.Routes()
}

// callServiceTemplates sends one request. Each entry of tenants becomes one tenant header.
func callServiceTemplates(routes http.Handler, method, path, body string, tenants ...string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	request.Header.Set(constants.KubeflowUserIDHeader, "user@example.com")
	for _, tenant := range tenants {
		request.Header.Add(constants.MaaSTenantHeader, tenant)
	}
	recorder := httptest.NewRecorder()
	routes.ServeHTTP(recorder, request)
	return recorder
}

func readServiceTemplateData[T any](recorder *httptest.ResponseRecorder, status int) T {
	GinkgoHelper()
	Expect(recorder.Code).To(Equal(status), recorder.Body.String())
	var response Envelope[T, None]
	Expect(json.Unmarshal(recorder.Body.Bytes(), &response)).To(Succeed())
	return response.Data
}

func expectServiceTemplateError(recorder *httptest.ResponseRecorder, status int, code, field string) {
	GinkgoHelper()
	Expect(recorder.Code).To(Equal(status), recorder.Body.String())
	var response HTTPError
	Expect(json.Unmarshal(recorder.Body.Bytes(), &response)).To(Succeed())
	Expect(response.Error.Code).To(Equal(code))
	Expect(response.Error.Message).NotTo(BeEmpty())
	Expect(response.Error.Field).To(Equal(field))
}

func expectServiceTemplateBodyTooLarge(recorder *httptest.ResponseRecorder) {
	GinkgoHelper()
	expectServiceTemplateError(recorder, http.StatusBadRequest, "service_template_invalid", "")
	Expect(recorder.Body.String()).To(ContainSubstring("the request body must not be larger than 1048576 bytes"))
}

func serviceTemplateIDs(templates []models.ServiceTemplate) []string {
	ids := make([]string, 0, len(templates))
	for _, template := range templates {
		ids = append(ids, template.ID)
	}
	return ids
}

var _ = Describe("Service template handlers", func() {
	const (
		listPath     = "/api/v1/service-templates"
		granitePath  = listPath + "/premium-granite-3-8b"
		externalPath = listPath + "/external-gpt-4o"
		limits       = `"tokenRateLimits":[{"limit":1000,"window":"1h"}]`
		granite      = `"name":"granite-3-8b-instruct","namespace":"maas-models"`
		external     = `"name":"gpt-4o-external","namespace":"maas-models"`
		graniteModel = `"models":[{` + granite + `,` + limits + `}]`
	)

	var routes http.Handler
	BeforeEach(func() {
		routes = newServiceTemplateRoutes(true)
	})

	It("does not register the routes outside the mock HTTP mode", func() {
		normalRoutes := newServiceTemplateRoutes(false)
		for _, call := range [][2]string{
			{http.MethodGet, listPath},
			{http.MethodPost, listPath},
			{http.MethodGet, granitePath},
			{http.MethodPut, granitePath},
			{http.MethodDelete, granitePath},
		} {
			expectServiceTemplateError(callServiceTemplates(normalRoutes, call[0], call[1], "{}"), http.StatusNotFound, "404", "")
		}
	})

	It("lists the templates with the documented fields", func() {
		recorder := callServiceTemplates(routes, http.MethodGet, listPath, "")
		Expect(recorder.Code).To(Equal(http.StatusOK))

		var response struct {
			Data []json.RawMessage `json:"data"`
		}
		Expect(json.Unmarshal(recorder.Body.Bytes(), &response)).To(Succeed())
		Expect(response.Data).To(HaveLen(5))
		Expect(response.Data[0]).To(MatchJSON(`{
			"id": "premium-granite-3-8b",
			"displayName": "Granite Premium",
			"description": "High token limit and high priority for production workloads.",
			"models": [{
				"name": "granite-3-8b-instruct",
				"namespace": "maas-models",
				"displayName": "Granite 3 8B Instruct",
				"kind": "LLMInferenceService",
				"unlimited": false,
				"tokenRateLimits": [{"limit": 1000000, "window": "1h"}]
			}],
			"inferencePriority": 10,
			"resourceVersion": "1",
			"createdAt": "2026-12-01T10:00:00Z",
			"updatedAt": "2026-12-01T10:00:00Z",
			"enabledOrganizationCount": 3
		}`))
	})

	It("has mock templates whose model is in the mock model list", func() {
		for tenant, templates := range mocks.GetMockServiceTemplates() {
			for _, template := range templates {
				Expect(validateServiceTemplateFields(template.DisplayName, template.Models)).To(Succeed(), tenant+"/"+template.ID)
				model := template.Models[0]
				found := slices.ContainsFunc(mocks.GetMockMaaSModelRefSummaries(), func(summary models.MaaSModelRefSummary) bool {
					return summary.Name == model.Name && summary.Namespace == model.Namespace &&
						summary.DisplayName == model.DisplayName && summary.ModelRef.Kind == model.Kind
				})
				Expect(found).To(BeTrue(), tenant+"/"+template.ID)
			}
		}
	})

	Describe("tenant selection", func() {
		It("uses the default tenant only when the header is missing", func() {
			byDefault := readServiceTemplateData[[]models.ServiceTemplate](callServiceTemplates(routes, http.MethodGet, listPath, ""), http.StatusOK)
			byName := readServiceTemplateData[[]models.ServiceTemplate](callServiceTemplates(routes, http.MethodGet, listPath, "", "models-as-a-service"), http.StatusOK)
			Expect(byDefault).To(Equal(byName))
		})

		It("gives the second tenant its own templates", func() {
			templates := readServiceTemplateData[[]models.ServiceTemplate](callServiceTemplates(routes, http.MethodGet, listPath, "", " Research-Tenant "), http.StatusOK)
			Expect(serviceTemplateIDs(templates)).To(Equal([]string{"research-gemma-7b", "research-flan-t5-small"}))
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodGet, granitePath, "", "research-tenant"), http.StatusNotFound, "service_template_not_found", "")
		})

		DescribeTable("applies to every call",
			func(status int, code string, tenants ...string) {
				createBody := `{"data":{"displayName":"New",` + graniteModel + `}}`
				updateBody := `{"data":{"displayName":"New","resourceVersion":"1",` + graniteModel + `}}`
				expectServiceTemplateError(callServiceTemplates(routes, http.MethodGet, listPath, "", tenants...), status, code, "")
				expectServiceTemplateError(callServiceTemplates(routes, http.MethodGet, granitePath, "", tenants...), status, code, "")
				expectServiceTemplateError(callServiceTemplates(routes, http.MethodPost, listPath, createBody, tenants...), status, code, "")
				expectServiceTemplateError(callServiceTemplates(routes, http.MethodPut, granitePath, updateBody, tenants...), status, code, "")
				expectServiceTemplateError(callServiceTemplates(routes, http.MethodDelete, granitePath, "", tenants...), status, code, "")
			},
			Entry("a tenant that refuses the caller", http.StatusForbidden, "service_template_forbidden", "restricted-tenant"),
			Entry("an unknown tenant", http.StatusNotFound, "tenant_not_found", "unknown-tenant"),
			Entry("an empty value", http.StatusBadRequest, "tenant_header_invalid", ""),
			Entry("a malformed value", http.StatusBadRequest, "tenant_header_invalid", "not_a_tenant"),
			Entry("two values", http.StatusBadRequest, "tenant_header_invalid", "models-as-a-service", "research-tenant"),
		)
	})

	It("gets one template and answers 404 for an unknown one", func() {
		template := readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodGet, granitePath, ""), http.StatusOK)
		Expect(template.ID).To(Equal("premium-granite-3-8b"))
		Expect(template.EnabledOrganizationCount).To(Equal(3))
		for _, method := range []string{http.MethodGet, http.MethodDelete} {
			expectServiceTemplateError(callServiceTemplates(routes, method, listPath+"/missing", ""), http.StatusNotFound, "service_template_not_found", "")
		}
		expectServiceTemplateError(callServiceTemplates(routes, http.MethodPut, listPath+"/missing",
			`{"data":{"displayName":"New","resourceVersion":"1",`+graniteModel+`}}`), http.StatusNotFound, "service_template_not_found", "")
	})

	It("creates a template that the selected tenant then lists", func() {
		body := `{"data":{"displayName":" Granite Premium! ","description":"For tests",` + graniteModel + `,"inferencePriority":-3}}`
		created := readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodPost, listPath, body), http.StatusCreated)
		Expect(created.ID).To(Equal("granite-premium"))
		Expect(created.DisplayName).To(Equal("Granite Premium!"))
		Expect(created.Description).To(Equal("For tests"))
		Expect(created.Models).To(Equal([]models.ServiceTemplateModel{{
			Name: "granite-3-8b-instruct", Namespace: "maas-models", DisplayName: "Granite 3 8B Instruct", Kind: "LLMInferenceService",
			TokenRateLimits: []models.TokenRateLimit{{Limit: 1000, Window: "1h"}},
		}}))
		Expect(*created.InferencePriority).To(Equal(int32(-3)))
		Expect(created.ResourceVersion).NotTo(BeEmpty())
		Expect(created.CreatedAt).NotTo(BeZero())
		Expect(created.EnabledOrganizationCount).To(BeZero())

		again := readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodPost, listPath, body), http.StatusCreated)
		Expect(again.ID).To(Equal("granite-premium-2"))

		templates := readServiceTemplateData[[]models.ServiceTemplate](callServiceTemplates(routes, http.MethodGet, listPath, ""), http.StatusOK)
		Expect(templates).To(ContainElements(created, again))
		other := readServiceTemplateData[[]models.ServiceTemplate](callServiceTemplates(routes, http.MethodGet, listPath, "", "research-tenant"), http.StatusOK)
		Expect(serviceTemplateIDs(other)).NotTo(ContainElement("granite-premium"))
	})

	It("creates an unlimited template for an external model", func() {
		created := readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodPost, listPath,
			`{"data":{"displayName":"External","models":[{`+external+`,"unlimited":true}]}}`), http.StatusCreated)
		Expect(created.Models[0].Unlimited).To(BeTrue())
		Expect(created.Models[0].TokenRateLimits).To(BeEmpty())
		Expect(created.Models[0].Kind).To(Equal("ExternalModel"))
	})

	It("creates a template for a model in any phase", func() {
		phases := map[string]string{}
		for _, summary := range mocks.GetMockMaaSModelRefSummaries() {
			phases[summary.Name] = summary.Phase
		}
		for name, phase := range map[string]string{"unsupported-model": "Pending", "failed-reconcile-model": "Failed"} {
			Expect(phases).To(HaveKeyWithValue(name, phase))
			created := readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodPost, listPath,
				`{"data":{"displayName":"New","models":[{"name":"`+name+`","namespace":"maas-models","unlimited":true}]}}`), http.StatusCreated)
			Expect(created.Models[0].Name).To(Equal(name))
		}
	})

	It("looks the model up in the MaaSModelRefs repository without blocking other calls", func() {
		var lookupRoutes http.Handler
		lookupRoutes = newServiceTemplateRoutesWithModels(true, &serviceTemplateModelRefsRepo{list: func() ([]models.MaaSModelRefSummary, error) {
			status := make(chan int, 1)
			go func() { status <- callServiceTemplates(lookupRoutes, http.MethodGet, listPath, "").Code }()
			Eventually(status).Should(Receive(Equal(http.StatusOK)))
			return []models.MaaSModelRefSummary{{
				Name: "cluster-model", Namespace: "team-models", DisplayName: "Cluster Model", ModelRef: models.ModelReference{Kind: "ExternalModel"},
			}}, nil
		}})

		created := readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(lookupRoutes, http.MethodPost, listPath,
			`{"data":{"displayName":"New","models":[{"name":"cluster-model","namespace":"team-models","unlimited":true}]}}`), http.StatusCreated)
		Expect(created.Models).To(Equal([]models.ServiceTemplateModel{{
			Name: "cluster-model", Namespace: "team-models", DisplayName: "Cluster Model", Kind: "ExternalModel", Unlimited: true,
		}}))
		expectServiceTemplateError(callServiceTemplates(lookupRoutes, http.MethodPost, listPath,
			`{"data":{"displayName":"New",`+graniteModel+`}}`), http.StatusBadRequest, "service_template_invalid", "models")
	})

	It("answers 500 when the model lookup fails", func() {
		failingRoutes := newServiceTemplateRoutesWithModels(true, &serviceTemplateModelRefsRepo{list: func() ([]models.MaaSModelRefSummary, error) {
			return nil, errors.New("lookup failed")
		}})
		expectServiceTemplateError(callServiceTemplates(failingRoutes, http.MethodPost, listPath,
			`{"data":{"displayName":"New",`+graniteModel+`}}`), http.StatusInternalServerError, "500", "")
		templates := readServiceTemplateData[[]models.ServiceTemplate](callServiceTemplates(failingRoutes, http.MethodGet, listPath, ""), http.StatusOK)
		Expect(templates).To(HaveLen(5))
	})

	DescribeTable("names the invalid field on create",
		func(field, fields string) {
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodPost, listPath, `{"data":{`+fields+`}}`),
				http.StatusBadRequest, "service_template_invalid", field)
		},
		Entry("missing displayName", "displayName", graniteModel),
		Entry("blank displayName", "displayName", `"displayName":"  ",`+graniteModel),
		Entry("displayName of the wrong type", "displayName", `"displayName":1`),
		Entry("no model", "models", `"displayName":"New"`),
		Entry("two models", "models", `"displayName":"New","models":[{`+granite+`,`+limits+`},{`+external+`,`+limits+`}]`),
		Entry("unknown model", "models", `"displayName":"New","models":[{"name":"missing","namespace":"maas-models",`+limits+`}]`),
		Entry("models of the wrong type", "models", `"displayName":"New","models":"granite"`),
		Entry("neither limits nor unlimited", "tokenRateLimits", `"displayName":"New","models":[{`+granite+`}]`),
		Entry("limits and unlimited", "tokenRateLimits", `"displayName":"New","models":[{`+granite+`,"unlimited":true,`+limits+`}]`),
		Entry("limits on the template", "tokenRateLimits", `"displayName":"New","models":[{`+granite+`}],`+limits),
		Entry("limit of the wrong type", "tokenRateLimits", `"displayName":"New","models":[{`+granite+`,"tokenRateLimits":[{"limit":1.5,"window":"1h"}]}]`),
		Entry("inferencePriority above int32", "inferencePriority", `"displayName":"New","inferencePriority":2147483648,`+graniteModel),
		Entry("inferencePriority below int32", "inferencePriority", `"displayName":"New","inferencePriority":-2147483649,`+graniteModel),
		Entry("inferencePriority for an external model", "inferencePriority",
			`"displayName":"New","inferencePriority":1,"models":[{`+external+`,`+limits+`}]`),
	)

	It("answers 400 without a field when the body is not JSON", func() {
		expectServiceTemplateError(callServiceTemplates(routes, http.MethodPost, listPath, "not json"), http.StatusBadRequest, "service_template_invalid", "")
		expectServiceTemplateError(callServiceTemplates(routes, http.MethodPost, listPath, ""), http.StatusBadRequest, "service_template_invalid", "")
	})

	DescribeTable("checks what follows the JSON value in the body",
		func(trailing string, valid bool) {
			before := readServiceTemplateData[[]models.ServiceTemplate](callServiceTemplates(routes, http.MethodGet, listPath, ""), http.StatusOK)
			created := callServiceTemplates(routes, http.MethodPost, listPath, `{"data":{"displayName":"New",`+graniteModel+`}}`+trailing)
			updated := callServiceTemplates(routes, http.MethodPut, granitePath,
				`{"data":{"displayName":"New","resourceVersion":"1",`+graniteModel+`}}`+trailing)
			if valid {
				Expect(created.Code).To(Equal(http.StatusCreated))
				Expect(updated.Code).To(Equal(http.StatusOK))
				return
			}
			expectServiceTemplateError(created, http.StatusBadRequest, "service_template_invalid", "")
			expectServiceTemplateError(updated, http.StatusBadRequest, "service_template_invalid", "")
			after := readServiceTemplateData[[]models.ServiceTemplate](callServiceTemplates(routes, http.MethodGet, listPath, ""), http.StatusOK)
			Expect(after).To(Equal(before))
		},
		Entry("text", "garbage", false),
		Entry("a second JSON value", `{"data":{}}`, false),
		Entry("whitespace", " \n\t", true),
	)

	DescribeTable("limits the size of the body",
		func(description, trailing string) {
			before := readServiceTemplateData[[]models.ServiceTemplate](callServiceTemplates(routes, http.MethodGet, listPath, ""), http.StatusOK)
			fields := `"displayName":"New","description":"` + description + `",` + graniteModel
			expectServiceTemplateBodyTooLarge(callServiceTemplates(routes, http.MethodPost, listPath, `{"data":{`+fields+`}}`+trailing))
			expectServiceTemplateBodyTooLarge(callServiceTemplates(routes, http.MethodPut, granitePath, `{"data":{"resourceVersion":"1",`+fields+`}}`+trailing))
			after := readServiceTemplateData[[]models.ServiceTemplate](callServiceTemplates(routes, http.MethodGet, listPath, ""), http.StatusOK)
			Expect(after).To(Equal(before))
		},
		Entry("a large JSON value", strings.Repeat("a", 1_048_576), ""),
		Entry("whitespace after the JSON value", "", strings.Repeat(" ", 1_048_576)),
	)

	DescribeTable("checks the range of a token rate limit",
		func(limit int64, window string, valid bool) {
			err := validateServiceTemplateFields("New", []models.ServiceTemplateModel{{
				TokenRateLimits: []models.TokenRateLimit{{Limit: 1, Window: "1s"}, {Limit: limit, Window: window}},
			}})
			if valid {
				Expect(err).NotTo(HaveOccurred())
				return
			}
			var invalidErr *repositories.ServiceTemplateInvalidError
			Expect(err).To(BeAssignableToTypeOf(invalidErr))
			Expect(err.(*repositories.ServiceTemplateInvalidError).Field).To(Equal("tokenRateLimits"))
		},
		Entry(nil, int64(0), "1h", false),
		Entry(nil, int64(-1), "1h", false),
		Entry(nil, int64(1), "1h", true),
		Entry(nil, int64(1_000_000_000), "1h", true),
		Entry(nil, int64(1_000_000_001), "1h", false),
		Entry(nil, int64(1), "", false),
		Entry(nil, int64(1), "0s", false),
		Entry(nil, int64(1), "9999s", true),
		Entry(nil, int64(1), "9999m", true),
		Entry(nil, int64(1), "10000m", false),
		Entry(nil, int64(1), "8784h", true),
		Entry(nil, int64(1), "8785h", false),
		Entry(nil, int64(1), "1d", false),
		Entry(nil, int64(1), "1h30m", false),
	)

	It("replaces the editable fields and changes the resourceVersion", func() {
		before := readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodGet, granitePath, ""), http.StatusOK)
		updated := readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodPut, granitePath,
			`{"data":{"displayName":"Granite Unlimited","resourceVersion":"1","models":[{`+granite+`,"unlimited":true}]}}`), http.StatusOK)
		Expect(updated.DisplayName).To(Equal("Granite Unlimited"))
		Expect(updated.Description).To(BeEmpty())
		Expect(updated.InferencePriority).To(BeNil())
		Expect(updated.ResourceVersion).NotTo(Or(BeEmpty(), Equal(before.ResourceVersion)))
		Expect(updated.UpdatedAt).NotTo(BeTemporally("==", before.UpdatedAt))
		Expect(updated.ID).To(Equal(before.ID))
		Expect(updated.Models).To(Equal([]models.ServiceTemplateModel{{
			Name: "granite-3-8b-instruct", Namespace: "maas-models", DisplayName: "Granite 3 8B Instruct", Kind: "LLMInferenceService",
			Unlimited: true,
		}}))
		Expect(updated.CreatedAt).To(Equal(before.CreatedAt))
		Expect(updated.EnabledOrganizationCount).To(Equal(before.EnabledOrganizationCount))

		templates := readServiceTemplateData[[]models.ServiceTemplate](callServiceTemplates(routes, http.MethodGet, listPath, ""), http.StatusOK)
		Expect(templates[0]).To(Equal(updated))
	})

	It("stores the new values of every editable field", func() {
		updated := readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodPut, granitePath,
			`{"data":{"displayName":"  Granite Plus ","description":"New description","inferencePriority":7,"resourceVersion":"1",
				"models":[{`+granite+`,"tokenRateLimits":[{"limit":2000,"window":"5m"},{"limit":90000,"window":"12h"}]}]}}`), http.StatusOK)
		Expect(updated.DisplayName).To(Equal("Granite Plus"))
		Expect(updated.Description).To(Equal("New description"))
		Expect(updated.InferencePriority).To(HaveValue(Equal(int32(7))))
		Expect(updated.Models[0].Unlimited).To(BeFalse())
		Expect(updated.Models[0].TokenRateLimits).To(Equal([]models.TokenRateLimit{{Limit: 2000, Window: "5m"}, {Limit: 90000, Window: "12h"}}))

		Expect(readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodGet, granitePath, ""), http.StatusOK)).To(Equal(updated))
	})

	It("answers 409 when someone else changed the template", func() {
		body := `{"data":{"displayName":"New","resourceVersion":"1",` + graniteModel + `}}`
		readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodPut, granitePath, body), http.StatusOK)
		expectServiceTemplateError(callServiceTemplates(routes, http.MethodPut, granitePath, body), http.StatusConflict, "service_template_conflict", "")
	})

	It("answers 409 for the version of a deleted template that was created again", func() {
		createBody := `{"data":{"displayName":"New",` + graniteModel + `}}`
		update := func(version string) *httptest.ResponseRecorder {
			return callServiceTemplates(routes, http.MethodPut, listPath+"/new",
				`{"data":{"displayName":"New","resourceVersion":"`+version+`",`+graniteModel+`}}`)
		}
		first := readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodPost, listPath, createBody), http.StatusCreated)
		Expect(callServiceTemplates(routes, http.MethodDelete, listPath+"/new", "").Code).To(Equal(http.StatusOK))
		second := readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodPost, listPath, createBody), http.StatusCreated)
		Expect(second.ID).To(Equal(first.ID))

		expectServiceTemplateError(update(first.ResourceVersion), http.StatusConflict, "service_template_conflict", "")
		readServiceTemplateData[models.ServiceTemplate](update(second.ResourceVersion), http.StatusOK)
	})

	It("starts new versions above the ones of the mock templates", func() {
		for tenant, templates := range mocks.GetMockServiceTemplates() {
			for _, template := range templates {
				version, err := strconv.Atoi(template.ResourceVersion)
				Expect(err).NotTo(HaveOccurred())
				Expect(version).To(BeNumerically("<=", mocks.MockServiceTemplateLastVersion), tenant+"/"+template.ID)
			}
		}
	})

	DescribeTable("names the invalid field on update",
		func(path, field, fields string) {
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodPut, path, `{"data":{`+fields+`}}`),
				http.StatusBadRequest, "service_template_invalid", field)
		},
		Entry("missing displayName", granitePath, "displayName", `"resourceVersion":"1",`+graniteModel),
		Entry("missing models", granitePath, "models", `"displayName":"New","resourceVersion":"1"`),
		Entry("missing limits", granitePath, "tokenRateLimits", `"displayName":"New","resourceVersion":"1","models":[{`+granite+`}]`),
		Entry("missing resourceVersion", granitePath, "resourceVersion", `"displayName":"New",`+graniteModel),
		Entry("another model", granitePath, "models", `"displayName":"New","resourceVersion":"1","models":[{`+external+`,`+limits+`}]`),
		Entry("another namespace", granitePath, "models",
			`"displayName":"New","resourceVersion":"1","models":[{"name":"granite-3-8b-instruct","namespace":"other",`+limits+`}]`),
		Entry("inferencePriority for an external model", externalPath, "inferencePriority",
			`"displayName":"New","resourceVersion":"2","inferencePriority":1,"models":[{`+external+`,`+limits+`}]`),
	)

	It("deletes a template", func() {
		recorder := callServiceTemplates(routes, http.MethodDelete, granitePath, "")
		Expect(recorder.Code).To(Equal(http.StatusOK))
		Expect(recorder.Body.String()).To(MatchJSON(`{"data":null}`))
		templates := readServiceTemplateData[[]models.ServiceTemplate](callServiceTemplates(routes, http.MethodGet, listPath, ""), http.StatusOK)
		Expect(serviceTemplateIDs(templates)).To(Equal([]string{"standard-flan-t5-small", "unlimited-llama-3-70b", "external-gpt-4o", "batch-gemma-7b"}))
	})
})
