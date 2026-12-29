package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"

	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/maas-library/bff/internal/mocks"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

var _ = Describe("Organization service template handlers", func() {
	const (
		adminPath  = "/api/v1/service-templates"
		listPath   = "/api/v1/organization-service-templates"
		enabledID  = "premium-granite-3-8b"
		pendingID  = "standard-flan-t5-small"
		disabledID = "unlimited-llama-3-70b"
		failedID   = "external-gpt-4o"
		degradedID = "batch-gemma-7b"
		groupsBody = `{"data":{"groups":["data-science","qa"]}}`
	)

	var routes http.Handler
	BeforeEach(func() {
		routes = newServiceTemplateRoutes(true)
	})

	list := func(tenants ...string) map[string]models.OrganizationServiceTemplate {
		GinkgoHelper()
		items := readServiceTemplateData[[]models.OrganizationServiceTemplate](callServiceTemplates(routes, http.MethodGet, listPath, "", tenants...), http.StatusOK)
		byID := map[string]models.OrganizationServiceTemplate{}
		for _, item := range items {
			byID[item.ID] = item
		}
		return byID
	}
	change := func(method, id, action, body string) models.OrganizationServiceTemplate {
		GinkgoHelper()
		return readServiceTemplateData[models.OrganizationServiceTemplate](callServiceTemplates(routes, method, listPath+"/"+id+"/"+action, body), http.StatusOK)
	}
	enabledCount := func(id string) int {
		GinkgoHelper()
		return readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodGet, adminPath+"/"+id, ""), http.StatusOK).EnabledOrganizationCount
	}

	It("does not register the routes outside the mock HTTP mode", func() {
		normalRoutes := newServiceTemplateRoutes(false)
		for _, call := range [][2]string{
			{http.MethodGet, listPath},
			{http.MethodPost, listPath + "/" + disabledID + "/enable"},
			{http.MethodPut, listPath + "/" + enabledID + "/groups"},
			{http.MethodPost, listPath + "/" + enabledID + "/disable"},
		} {
			expectServiceTemplateError(callServiceTemplates(normalRoutes, call[0], call[1], groupsBody), http.StatusNotFound, "404", "")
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
			"createdAt": "2026-12-01T10:00:00Z",
			"updatedAt": "2026-12-01T10:00:00Z",
			"status": "Enabled",
			"groups": ["data-science", "ml-engineers"],
			"subscriptionName": "example-organization-premium-granite-3-8b",
			"hasOtherSubscription": true
		}`))
		Expect(response.Data[2]).To(MatchJSON(`{
			"id": "unlimited-llama-3-70b",
			"displayName": "Llama 3 Unlimited",
			"description": "No token limit.",
			"models": [{
				"name": "llama-3-70b-instruct",
				"namespace": "maas-models",
				"displayName": "Llama 3 70B Instruct",
				"kind": "LLMInferenceService",
				"unlimited": true
			}],
			"createdAt": "2026-12-03T11:00:00Z",
			"updatedAt": "2026-12-03T11:00:00Z",
			"status": "Disabled",
			"groups": [],
			"hasOtherSubscription": true
		}`))
	})

	It("has mock data for every status, which stays the same between lists", func() {
		for range 2 {
			items := list()
			Expect(items[enabledID].Status).To(Equal(models.ServiceTemplateEnabled))
			Expect(items[pendingID].Status).To(Equal(models.ServiceTemplatePending))
			Expect(items[pendingID].StatusReason).NotTo(BeEmpty())
			Expect(items[disabledID].Status).To(Equal(models.ServiceTemplateDisabled))
			Expect(items[failedID].Status).To(Equal(models.ServiceTemplateFailed))
			Expect(items[failedID].StatusReason).NotTo(BeEmpty())
			Expect(items[degradedID].Status).To(Equal(models.ServiceTemplateEnabled))
			Expect(items[degradedID].StatusReason).NotTo(BeEmpty())
		}
	})

	It("has mock access only for templates that count the organization", func() {
		templates := mocks.GetMockServiceTemplates()
		for tenant, byID := range mocks.GetMockOrganizationServiceTemplateAccess() {
			for id := range byID {
				Expect(templates[tenant]).To(ContainElement(And(
					HaveField("ID", id), HaveField("EnabledOrganizationCount", BeNumerically(">", 0)),
				)), tenant+"/"+id)
			}
		}
	})

	It("gives the second tenant its own templates", func() {
		items := list("research-tenant")
		Expect(items).To(HaveLen(2))
		Expect(items["research-gemma-7b"].Status).To(Equal(models.ServiceTemplateEnabled))
		Expect(items["research-flan-t5-small"].Status).To(Equal(models.ServiceTemplateDisabled))
	})

	DescribeTable("checks the tenant on every call",
		func(status int, code string, tenants ...string) {
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodGet, listPath, "", tenants...), status, code, "")
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodPost, listPath+"/"+disabledID+"/enable", groupsBody, tenants...), status, code, "")
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodPut, listPath+"/"+enabledID+"/groups", groupsBody, tenants...), status, code, "")
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodPost, listPath+"/"+enabledID+"/disable", "", tenants...), status, code, "")
		},
		Entry("a tenant that refuses the caller", http.StatusForbidden, "service_template_forbidden", "restricted-tenant"),
		Entry("an unknown tenant", http.StatusNotFound, "tenant_not_found", "unknown-tenant"),
		Entry("a malformed value", http.StatusBadRequest, "tenant_header_invalid", "not_a_tenant"),
	)

	Describe("with another caller", func() {
		type answer struct {
			status int
			body   string
		}
		organizationAdmin := answer{http.StatusOK, `{"sub":"user-1","org_id":"42c3e46f-2477-44d7-a85b-d3b43f6b31fa","roles":["admins"]}`}
		subscriptionAdmin := answer{http.StatusOK, `[{"roles":["admin"]}]`}

		var me, subscriptions answer
		BeforeEach(func() {
			me, subscriptions = organizationAdmin, subscriptionAdmin
			maasAPI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				response := me
				if r.URL.Path == "/v1/subscriptions" {
					response = subscriptions
				}
				w.WriteHeader(response.status)
				_, _ = io.WriteString(w, response.body)
			}))
			DeferCleanup(maasAPI.Close)
			routes = newServiceTemplateRoutesWithMaasAPI(true, &serviceTemplateModelRefsRepo{}, maasAPI.URL)
		})

		expectRefused := func(status int, code string, tenants ...string) {
			GinkgoHelper()
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodGet, listPath, "", tenants...), status, code, "")
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodPost, listPath+"/"+disabledID+"/enable", groupsBody, tenants...), status, code, "")
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodPut, listPath+"/"+enabledID+"/groups", groupsBody, tenants...), status, code, "")
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodPost, listPath+"/"+enabledID+"/disable", "", tenants...), status, code, "")
		}

		DescribeTable("only an organization admin can list or change anything",
			func(caller, callerSubscriptions answer, status int, code string, tenants ...string) {
				before := list()
				me, subscriptions = caller, callerSubscriptions
				expectRefused(status, code, tenants...)
				me, subscriptions = organizationAdmin, subscriptionAdmin
				Expect(list()).To(Equal(before))
			},
			Entry("an organization member without the admins role",
				answer{http.StatusOK, `{"sub":"user-1","org_id":"42c3e46f-2477-44d7-a85b-d3b43f6b31fa","roles":["members"]}`},
				subscriptionAdmin, http.StatusForbidden, "service_template_forbidden"),
			Entry("a subscription admin without an organization",
				answer{http.StatusOK, `{"sub":"user-1","roles":["admins"]}`},
				subscriptionAdmin, http.StatusForbidden, "service_template_forbidden"),
			Entry("a caller without an organization whose subscriptions cannot be read",
				answer{http.StatusOK, `{"sub":"user-1"}`},
				answer{http.StatusInternalServerError, `{"error":"Unavailable"}`}, http.StatusServiceUnavailable, "503"),
			Entry("a caller that MaaS does not know",
				answer{http.StatusUnauthorized, `{"error":"Unauthorized"}`},
				subscriptionAdmin, http.StatusUnauthorized, "401"),
			Entry("a caller that MaaS refuses",
				answer{http.StatusForbidden, `{"error":"Forbidden"}`},
				subscriptionAdmin, http.StatusForbidden, "403"),
			Entry("an organization member without the admins role in a selected tenant",
				answer{http.StatusOK, `{"sub":"user-1","org_id":"42c3e46f-2477-44d7-a85b-d3b43f6b31fa","roles":["members"]}`},
				subscriptionAdmin, http.StatusForbidden, "service_template_forbidden", mocks.MockDefaultTenant),
			Entry("a caller that MaaS does not know in a selected tenant",
				answer{http.StatusUnauthorized, `{"error":"Unauthorized"}`},
				subscriptionAdmin, http.StatusUnauthorized, "401", mocks.MockDefaultTenant),
			Entry("a caller that MaaS refuses in a selected tenant",
				answer{http.StatusForbidden, `{"error":"Forbidden"}`},
				subscriptionAdmin, http.StatusNotFound, "tenant_forbidden_mapped", mocks.MockDefaultTenant),
			Entry("a caller without an organization whose subscriptions MaaS refuses in a selected tenant",
				answer{http.StatusOK, `{"sub":"user-1"}`},
				answer{http.StatusForbidden, `{"error":"Forbidden"}`}, http.StatusNotFound, "tenant_forbidden_mapped", mocks.MockDefaultTenant),
			Entry("a failing MaaS API",
				answer{http.StatusInternalServerError, `{"error":"Unavailable"}`},
				subscriptionAdmin, http.StatusServiceUnavailable, "503"),
		)

		It("answers 503 without a MaaS API address", func() {
			routes = newServiceTemplateRoutesWithMaasAPI(true, &serviceTemplateModelRefsRepo{}, "")
			expectRefused(http.StatusServiceUnavailable, "503")
		})
	})

	DescribeTable("answers 404 when the tenant does not have the template",
		func(id string, tenants ...string) {
			path := listPath + "/" + id
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodPost, path+"/enable", groupsBody, tenants...), http.StatusNotFound, "service_template_not_found", "")
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodPut, path+"/groups", groupsBody, tenants...), http.StatusNotFound, "service_template_not_found", "")
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodPost, path+"/disable", "", tenants...), http.StatusNotFound, "service_template_not_found", "")
		},
		Entry("an unknown template", "missing"),
		Entry("a template of another tenant", enabledID, "research-tenant"),
	)

	It("enables a template: Pending first, Enabled from the next list on", func() {
		enabled := change(http.MethodPost, disabledID, "enable", groupsBody)
		Expect(enabled.Status).To(Equal(models.ServiceTemplatePending))
		Expect(enabled.StatusReason).NotTo(BeEmpty())
		Expect(enabled.Groups).To(Equal([]string{"data-science", "qa"}))
		Expect(enabled.SubscriptionName).NotTo(BeEmpty())
		Expect(enabledCount(disabledID)).To(Equal(1))

		item := list()[disabledID]
		Expect(item.Status).To(Equal(models.ServiceTemplateEnabled))
		Expect(item.StatusReason).To(BeEmpty())
		Expect(item.Groups).To(Equal(enabled.Groups))
		Expect(item.SubscriptionName).To(Equal(enabled.SubscriptionName))
	})

	It("does not create a second subscription when a template is enabled twice", func() {
		first := change(http.MethodPost, disabledID, "enable", groupsBody)
		Expect(change(http.MethodPost, disabledID, "enable", `{"data":{"groups":["other"]}}`)).To(Equal(first))
		Expect(enabledCount(disabledID)).To(Equal(1))

		before := list()
		for _, id := range []string{enabledID, pendingID, disabledID, failedID, degradedID} {
			Expect(change(http.MethodPost, id, "enable", `{"data":{"groups":["other"]}}`)).To(Equal(before[id]))
		}
		Expect(list()).To(Equal(before))
		Expect(enabledCount(enabledID)).To(Equal(3))
	})

	It("changes the groups of a failed template and disables it", func() {
		changed := change(http.MethodPut, failedID, "groups", groupsBody)
		Expect(changed.Status).To(Equal(models.ServiceTemplateFailed))
		Expect(changed.StatusReason).NotTo(BeEmpty())
		Expect(changed.Groups).To(Equal([]string{"data-science", "qa"}))
		Expect(change(http.MethodPost, failedID, "disable", "").Status).To(Equal(models.ServiceTemplatePending))
		Expect(list()[failedID].Status).To(Equal(models.ServiceTemplateDisabled))
		Expect(enabledCount(failedID)).To(BeZero())
	})

	It("refuses to enable a template while access is being removed", func() {
		before := list()[enabledID]
		change(http.MethodPost, enabledID, "disable", "")
		expectServiceTemplateError(callServiceTemplates(routes, http.MethodPost, listPath+"/"+enabledID+"/enable", groupsBody), http.StatusConflict, "service_template_being_removed", "")
		Expect(enabledCount(enabledID)).To(Equal(2))
		Expect(list()[enabledID].Status).To(Equal(models.ServiceTemplateDisabled))

		enabled := change(http.MethodPost, enabledID, "enable", groupsBody)
		Expect(enabled.Status).To(Equal(models.ServiceTemplatePending))
		Expect(enabled.Groups).To(Equal([]string{"data-science", "qa"}))
		Expect(enabled.SubscriptionName).NotTo(Equal(before.SubscriptionName))
		Expect(enabledCount(enabledID)).To(Equal(3))
	})

	It("gives a new subscription name each time a template is enabled again", func() {
		names := map[string]bool{}
		for range 3 {
			names[change(http.MethodPost, disabledID, "enable", groupsBody).SubscriptionName] = true
			change(http.MethodPost, disabledID, "disable", "")
			list()
		}
		Expect(names).To(HaveLen(3))
	})

	It("changes the groups while a template is still being enabled", func() {
		enabled := change(http.MethodPost, disabledID, "enable", groupsBody)
		changed := change(http.MethodPut, disabledID, "groups", `{"data":{"groups":["other"]}}`)
		Expect(changed.Status).To(Equal(models.ServiceTemplatePending))
		Expect(changed.Groups).To(Equal([]string{"other"}))
		item := list()[disabledID]
		Expect(item.Status).To(Equal(models.ServiceTemplateEnabled))
		Expect(item.Groups).To(Equal([]string{"other"}))
		Expect(item.SubscriptionName).To(Equal(enabled.SubscriptionName))
	})

	It("disables a template that is still being enabled", func() {
		enabled := change(http.MethodPost, disabledID, "enable", groupsBody)
		disabled := change(http.MethodPost, disabledID, "disable", "")
		Expect(disabled.Status).To(Equal(models.ServiceTemplatePending))
		Expect(disabled.StatusReason).NotTo(Equal(enabled.StatusReason))
		Expect(enabledCount(disabledID)).To(BeZero())
		Expect(list()[disabledID].Status).To(Equal(models.ServiceTemplateDisabled))
	})

	It("replaces the groups of an enabled template", func() {
		changed := change(http.MethodPut, enabledID, "groups", groupsBody)
		Expect(changed.Status).To(Equal(models.ServiceTemplateEnabled))
		Expect(changed.Groups).To(Equal([]string{"data-science", "qa"}))
		Expect(list()[enabledID]).To(Equal(changed))
	})

	It("does not change the groups of a template that is not enabled or is being disabled", func() {
		expectServiceTemplateError(callServiceTemplates(routes, http.MethodPut, listPath+"/"+disabledID+"/groups", groupsBody), http.StatusConflict, "service_template_not_enabled", "")
		change(http.MethodPost, enabledID, "disable", "")
		expectServiceTemplateError(callServiceTemplates(routes, http.MethodPut, listPath+"/"+enabledID+"/groups", groupsBody), http.StatusConflict, "service_template_not_enabled", "")
	})

	DescribeTable("refuses invalid groups",
		func(body string) {
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodPost, listPath+"/"+disabledID+"/enable", body), http.StatusBadRequest, "service_template_invalid", "groups")
			expectServiceTemplateError(callServiceTemplates(routes, http.MethodPut, listPath+"/"+enabledID+"/groups", body), http.StatusBadRequest, "service_template_invalid", "groups")
			Expect(list()[disabledID].Status).To(Equal(models.ServiceTemplateDisabled))
			Expect(list()[enabledID].Groups).To(Equal([]string{"data-science", "ml-engineers"}))
		},
		Entry("missing", `{"data":{}}`),
		Entry("empty", `{"data":{"groups":[]}}`),
		Entry("blank name", `{"data":{"groups":["data-science"," "]}}`),
		Entry("wrong type", `{"data":{"groups":"data-science"}}`),
		Entry("longer than 256 bytes", `{"data":{"groups":["`+strings.Repeat("a", 257)+`"]}}`),
		Entry("a character outside the MaaS pattern", `{"data":{"groups":["team@example"]}}`),
		Entry("a letter outside ASCII", `{"data":{"groups":["équipe"]}}`),
		Entry("a line break at the end", `{"data":{"groups":["data-science\n"]}}`),
		Entry("an organization prefix", `{"data":{"groups":["0b6f2c1e-5d3a-4f7b-9c8d-1e2f3a4b5c6d/data-science"]}}`),
	)

	DescribeTable("checks what follows the JSON value in the body",
		func(trailing string, valid bool) {
			before := list()
			enabled := callServiceTemplates(routes, http.MethodPost, listPath+"/"+disabledID+"/enable", groupsBody+trailing)
			changed := callServiceTemplates(routes, http.MethodPut, listPath+"/"+enabledID+"/groups", groupsBody+trailing)
			if valid {
				Expect(enabled.Code).To(Equal(http.StatusOK))
				Expect(changed.Code).To(Equal(http.StatusOK))
				return
			}
			expectServiceTemplateError(enabled, http.StatusBadRequest, "service_template_invalid", "")
			expectServiceTemplateError(changed, http.StatusBadRequest, "service_template_invalid", "")
			Expect(list()).To(Equal(before))
		},
		Entry("text", "garbage", false),
		Entry("a second JSON value", `{"data":{}}`, false),
		Entry("whitespace", " \n\t", true),
	)

	DescribeTable("limits the size of the body",
		func(body string) {
			before := list()
			expectServiceTemplateBodyTooLarge(callServiceTemplates(routes, http.MethodPost, listPath+"/"+disabledID+"/enable", body))
			expectServiceTemplateBodyTooLarge(callServiceTemplates(routes, http.MethodPut, listPath+"/"+enabledID+"/groups", body))
			Expect(list()).To(Equal(before))
		},
		Entry("a large JSON value", `{"data":{"groups":["`+strings.Repeat("a", 1_048_576)+`"]}}`),
		Entry("whitespace after the JSON value", groupsBody+strings.Repeat(" ", 1_048_576)),
	)

	It("keeps valid group names exactly as they were sent", func() {
		groups := []string{
			" padded ", "system:authenticated", "/org/Team A", "IAM#group_1.x-y", strings.Repeat("a", 256),
			"0B6F2C1E-5D3A-4F7B-9C8D-1E2F3A4B5C6D/upper", "0b6f2c1e-5d3a-4f7b-9c8d-1e2f3a4b5c6d",
		}
		body, err := json.Marshal(Envelope[models.ServiceTemplateGroupsRequest, None]{Data: models.ServiceTemplateGroupsRequest{Groups: groups}})
		Expect(err).NotTo(HaveOccurred())
		Expect(change(http.MethodPut, enabledID, "groups", string(body)).Groups).To(Equal(groups))
		Expect(list()[enabledID].Groups).To(Equal(groups))
	})

	It("disables a template: Pending first, Disabled from the next list on", func() {
		before := list()[enabledID]
		disabled := change(http.MethodPost, enabledID, "disable", "")
		Expect(disabled.Status).To(Equal(models.ServiceTemplatePending))
		Expect(disabled.StatusReason).To(ContainSubstring("removed"))
		Expect(disabled.Groups).To(Equal(before.Groups))
		Expect(disabled.SubscriptionName).To(Equal(before.SubscriptionName))
		Expect(change(http.MethodPost, enabledID, "disable", "")).To(Equal(disabled))
		Expect(enabledCount(enabledID)).To(Equal(2))

		item := list()[enabledID]
		Expect(item.Status).To(Equal(models.ServiceTemplateDisabled))
		Expect(item.StatusReason).To(BeEmpty())
		Expect(item.Groups).To(BeEmpty())
		Expect(item.SubscriptionName).To(BeEmpty())
		Expect(change(http.MethodPost, enabledID, "disable", "")).To(Equal(item))
		Expect(enabledCount(enabledID)).To(Equal(2))
	})

	It("shows the admin's changes to the organization", func() {
		// The new template uses the model of a template that the organization has enabled.
		created := readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodPost, adminPath,
			`{"data":{"displayName":"Gemma Basic","models":[{"name":"gemma-7b-it","namespace":"maas-models","unlimited":true}]}}`), http.StatusCreated)
		Expect(list()[created.ID].Status).To(Equal(models.ServiceTemplateDisabled))
		Expect(list()[created.ID].HasOtherSubscription).To(BeTrue())
		Expect(list()[degradedID].HasOtherSubscription).To(BeFalse())

		readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodPut, adminPath+"/"+degradedID,
			`{"data":{"displayName":"Renamed","resourceVersion":"1","models":[{"name":"gemma-7b-it","namespace":"maas-models","unlimited":true}]}}`), http.StatusOK)
		Expect(list()[degradedID].DisplayName).To(Equal("Renamed"))
		Expect(list()[degradedID].Models[0].Unlimited).To(BeTrue())
		Expect(list()[degradedID].Status).To(Equal(models.ServiceTemplateEnabled))

		Expect(callServiceTemplates(routes, http.MethodDelete, adminPath+"/"+degradedID, "").Code).To(Equal(http.StatusOK))
		Expect(list()).NotTo(HaveKey(degradedID))
		Expect(list()[created.ID].HasOtherSubscription).To(BeFalse())
	})

	It("does not count a subscription for a model with the same name in another namespace", func() {
		// The organization has gemma through a template and granite also through another subscription.
		names := []string{"gemma-7b-it", "granite-3-8b-instruct"}
		routes = newServiceTemplateRoutesWithModels(true, &serviceTemplateModelRefsRepo{list: func() ([]models.MaaSModelRefSummary, error) {
			summaries := []models.MaaSModelRefSummary{}
			for _, name := range names {
				summaries = append(summaries, models.MaaSModelRefSummary{Name: name, Namespace: "other-models"})
			}
			return summaries, nil
		}})
		for _, name := range names {
			created := readServiceTemplateData[models.ServiceTemplate](callServiceTemplates(routes, http.MethodPost, adminPath,
				`{"data":{"displayName":"Other","models":[{"name":"`+name+`","namespace":"other-models","unlimited":true}]}}`), http.StatusCreated)
			Expect(list()[created.ID].HasOtherSubscription).To(BeFalse(), name)
		}
	})

	It("agrees with the fake MaaS API about the organization and its subscriptions", func() {
		fakeServer := maas.CreateMaasFakeServer()
		defer fakeServer.Close()
		read := func(path string, target any) {
			GinkgoHelper()
			response, err := http.Get(fakeServer.URL + path)
			Expect(err).NotTo(HaveOccurred())
			defer func() { _ = response.Body.Close() }()
			Expect(json.NewDecoder(response.Body).Decode(target)).To(Succeed())
		}
		var me models.MaaSWhoAmIUpstream
		read("/v1/me", &me)
		Expect(me.Roles).To(ContainElement("admins"))
		var subscriptions []models.SubscriptionListItem
		read("/v1/subscriptions", &subscriptions)

		enabled := map[string]models.OrganizationServiceTemplate{}
		for _, item := range list() {
			if item.Status == models.ServiceTemplateEnabled {
				enabled[item.SubscriptionName] = item
			}
		}
		Expect(enabled).To(HaveLen(2))
		otherModels := []models.ModelRef{}
		for _, subscription := range subscriptions {
			if subscription.Owner == nil {
				continue
			}
			item, fromTemplate := enabled[subscription.SubscriptionIDHeader]
			if !fromTemplate {
				for _, ref := range subscription.ModelRefs {
					otherModels = append(otherModels, models.ModelRef{Name: ref.Name, Namespace: ref.Namespace})
				}
				continue
			}
			delete(enabled, subscription.SubscriptionIDHeader)
			groups := []models.GroupReference{}
			for _, group := range item.Groups {
				groups = append(groups, models.GroupReference{Name: me.OrgID + "/" + group})
			}
			Expect(subscription.Owner.Groups).To(Equal(groups))
			Expect(subscription.InferencePriority).To(Equal(item.InferencePriority))
			Expect(subscription.ModelRefs).To(HaveLen(1))
			ref, model := subscription.ModelRefs[0], item.Models[0]
			Expect([]string{ref.Namespace, ref.Name}).To(Equal([]string{model.Namespace, model.Name}))
			limits := []models.TokenRateLimit{}
			for _, limit := range ref.TokenRateLimits {
				limits = append(limits, models.TokenRateLimit(limit))
			}
			Expect(limits).To(Equal(model.TokenRateLimits))
		}
		Expect(enabled).To(BeEmpty())
		Expect(otherModels).To(ConsistOf(mocks.GetMockOrganizationSubscribedModels()[mocks.MockDefaultTenant]))
	})
})
