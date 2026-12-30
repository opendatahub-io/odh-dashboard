package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"

	k8sErrors "k8s.io/apimachinery/pkg/api/errors"

	"github.com/julienschmidt/httprouter"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	helper "github.com/opendatahub-io/maas-library/bff/internal/helpers"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
	"github.com/opendatahub-io/maas-library/bff/internal/repositories"
)

func int32Ptr(v int32) *int32 {
	return &v
}

// conflictOnUpdateSubscriptionsRepo wraps the mock and forces UpdateSubscription to return a K8s conflict.
type conflictOnUpdateSubscriptionsRepo struct {
	*repositories.MockSubscriptionsRepository
}

func (r *conflictOnUpdateSubscriptionsRepo) UpdateSubscription(
	_ context.Context,
	name string,
	_ models.UpdateSubscriptionRequest,
) (*models.CreateSubscriptionResponse, error) {
	return nil, k8sErrors.NewConflict(
		constants.MaaSSubscriptionGvr.GroupResource(),
		name,
		fmt.Errorf("the object has been modified; please apply your changes to the latest version and try again"),
	)
}

var _ = Describe("SubscriptionHandlers", Ordered, func() {
	identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}

	DescribeTable("rejects invalid token limit modes on create and update", func(fields string) {
		body := json.RawMessage(fmt.Sprintf(`{"data":{
			"name":"invalid-rate-limit-sub",
			"owner":{"groups":[{"name":"users"}]},
			"modelRefs":[{"name":"granite-3-8b-instruct","namespace":"maas-models"%s}]
		}}`, fields))

		for _, endpoint := range []struct {
			method string
			path   string
		}{
			{http.MethodPost, "/api/v1/new-subscription"},
			{http.MethodPut, "/api/v1/update-subscription/invalid-rate-limit-sub"},
		} {
			_, response, err := setupApiTest[map[string]any](
				endpoint.method, endpoint.path, body, k8Factory, identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(response.StatusCode).To(Equal(http.StatusBadRequest), "%s %s", endpoint.method, endpoint.path)
		}
	},
		Entry("neither mode", ""),
		Entry("empty numeric limits", `,"tokenRateLimits":[]`),
		Entry("null unlimited flag with numeric limits", `,"unlimited":null,"tokenRateLimits":[{"limit":1000,"window":"1h"}]`),
		Entry("unlimited with numeric limits", `,"unlimited":true,"tokenRateLimits":[{"limit":1000,"window":"1h"}]`),
		Entry("unlimited with empty limits", `,"unlimited":true,"tokenRateLimits":[]`),
		Entry("unlimited with null limits", `,"unlimited":true,"tokenRateLimits":null`),
	)

	var _ = Describe("CreateSubscriptionHandler", Ordered, func() {
		It("returns 201 and the created subscription with auth policy", func() {
			subName := fmt.Sprintf("test-sub-%d", GinkgoRandomSeed())

			actual, rs, err := setupApiTest[Envelope[*models.CreateSubscriptionResponse, None]](
				http.MethodPost,
				"/api/v1/new-subscription",
				Envelope[models.CreateSubscriptionRequest, None]{
					Data: models.CreateSubscriptionRequest{
						Name: subName,
						Owner: models.OwnerSpec{
							Groups: []models.GroupReference{
								{Name: "premium-users"},
							},
						},
						ModelRefs: []models.ModelSubscriptionRef{
							{
								Name:      "granite-3-8b-instruct",
								Namespace: "maas-models",
								TokenRateLimits: []models.TokenRateLimit{
									{Limit: 100000, Window: "24h"},
								},
							},
						},
						TokenMetadata: &models.TokenMetadata{
							OrganizationID: "org-123",
							CostCenter:     "engineering",
						},
						InferencePriority: int32Ptr(10),
						CreateAuthPolicy:  true,
					},
				},
				k8Factory,
				identity,
			)

			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusCreated))
			Expect(actual.Data.Subscription.Name).To(Equal(subName))
			Expect(actual.Data.Subscription.Namespace).To(Equal("maas-system"))
			Expect(actual.Data.Subscription.InferencePriority).NotTo(BeNil())
			Expect(*actual.Data.Subscription.InferencePriority).To(Equal(int32(10)))
			Expect(actual.Data.Subscription.Owner.Groups).To(HaveLen(1))
			Expect(actual.Data.Subscription.Owner.Groups[0].Name).To(Equal("premium-users"))
			Expect(actual.Data.Subscription.ModelRefs).To(HaveLen(1))
			Expect(actual.Data.Subscription.ModelRefs[0].Name).To(Equal("granite-3-8b-instruct"))
			Expect(actual.Data.Subscription.ModelRefs[0].TokenRateLimits).To(HaveLen(1))
			Expect(actual.Data.Subscription.ModelRefs[0].TokenRateLimits[0].Limit).To(Equal(int64(100000)))
			Expect(actual.Data.Subscription.TokenMetadata).NotTo(BeNil())
			Expect(actual.Data.Subscription.TokenMetadata.OrganizationID).To(Equal("org-123"))

			// Auth policy should also be created
			Expect(actual.Data.AuthPolicy).NotTo(BeNil())
			Expect(actual.Data.AuthPolicy.Name).To(Equal(subName + "-policy"))
			Expect(actual.Data.AuthPolicy.Namespace).To(Equal("maas-system"))
			Expect(actual.Data.AuthPolicy.ModelRefs).To(HaveLen(1))
			Expect(actual.Data.AuthPolicy.ModelRefs[0].Name).To(Equal("granite-3-8b-instruct"))
			Expect(actual.Data.AuthPolicy.Subjects.Groups).To(HaveLen(1))
			Expect(actual.Data.AuthPolicy.Subjects.Groups[0].Name).To(Equal("premium-users"))
		})

		It("returns 409 when subscription already exists", func() {
			subName := fmt.Sprintf("dup-sub-%d", GinkgoRandomSeed())

			// Create first
			_, rs1, err := setupApiTest[Envelope[*models.CreateSubscriptionResponse, None]](
				http.MethodPost,
				"/api/v1/new-subscription",
				Envelope[models.CreateSubscriptionRequest, None]{
					Data: models.CreateSubscriptionRequest{
						Name: subName,
						Owner: models.OwnerSpec{
							Groups: []models.GroupReference{{Name: "users"}},
						},
						ModelRefs: []models.ModelSubscriptionRef{
							{Name: "granite-3-8b-instruct", Namespace: "maas-models", TokenRateLimits: []models.TokenRateLimit{{Limit: 1000, Window: "1h"}}},
						},
					},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs1.StatusCode).To(Equal(http.StatusCreated))

			// Duplicate
			_, rs2, err := setupApiTest[map[string]interface{}](
				http.MethodPost,
				"/api/v1/new-subscription",
				Envelope[models.CreateSubscriptionRequest, None]{
					Data: models.CreateSubscriptionRequest{
						Name: subName,
						Owner: models.OwnerSpec{
							Groups: []models.GroupReference{{Name: "users"}},
						},
						ModelRefs: []models.ModelSubscriptionRef{
							{Name: "granite-3-8b-instruct", Namespace: "maas-models", TokenRateLimits: []models.TokenRateLimit{{Limit: 1000, Window: "1h"}}},
						},
					},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs2.StatusCode).To(Equal(http.StatusConflict))
		})

		It("returns 400 when name is missing", func() {
			_, rs, err := setupApiTest[map[string]interface{}](
				http.MethodPost,
				"/api/v1/new-subscription",
				Envelope[models.CreateSubscriptionRequest, None]{
					Data: models.CreateSubscriptionRequest{
						Name: "",
						ModelRefs: []models.ModelSubscriptionRef{
							{Name: "granite-3-8b-instruct", Namespace: "maas-models"},
						},
					},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusBadRequest))
		})

		It("returns 400 when modelRefs is empty", func() {
			_, rs, err := setupApiTest[map[string]interface{}](
				http.MethodPost,
				"/api/v1/new-subscription",
				Envelope[models.CreateSubscriptionRequest, None]{
					Data: models.CreateSubscriptionRequest{
						Name:      "no-models-sub",
						ModelRefs: []models.ModelSubscriptionRef{},
					},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusBadRequest))
		})
	})

	var _ = Describe("ListSubscriptionsHandler", Ordered, func() {
		BeforeAll(func() {
			// Seed a subscription for listing
			_, rs, err := setupApiTest[Envelope[*models.CreateSubscriptionResponse, None]](
				http.MethodPost,
				"/api/v1/new-subscription",
				Envelope[models.CreateSubscriptionRequest, None]{
					Data: models.CreateSubscriptionRequest{
						Name: "list-test-sub",
						Owner: models.OwnerSpec{
							Groups: []models.GroupReference{{Name: "users"}},
						},
						ModelRefs: []models.ModelSubscriptionRef{
							{Name: "granite-3-8b-instruct", Namespace: "maas-models", TokenRateLimits: []models.TokenRateLimit{{Limit: 1000, Window: "1h"}}},
						},
					},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusCreated))
		})

		It("returns 200 and a list of subscriptions", func() {
			actual, rs, err := setupApiTest[Envelope[[]models.MaaSSubscription, None]](
				http.MethodGet,
				"/api/v1/all-subscriptions",
				nil,
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data).NotTo(BeNil())
			Expect(len(actual.Data)).Should(BeNumerically(">", 0))

			// Find our seeded subscription
			found := false
			for _, sub := range actual.Data {
				if sub.Name == "list-test-sub" {
					found = true
					Expect(sub.Namespace).To(Equal("maas-system"))
					break
				}
			}
			Expect(found).To(BeTrue(), "list-test-sub should be in the list")
		})
	})

	var _ = Describe("ListAdminSubscriptionsHandler", Ordered, func() {
		BeforeAll(func() {
			// A CR seeded in the cluster: the admin listing must NOT read Kubernetes, so this
			// subscription must not show up in /admin-subscriptions (it only appears in
			// /all-subscriptions).
			_, rs, err := setupApiTest[Envelope[*models.CreateSubscriptionResponse, None]](
				http.MethodPost,
				"/api/v1/new-subscription",
				Envelope[models.CreateSubscriptionRequest, None]{
					Data: models.CreateSubscriptionRequest{
						Name: "admin-list-test-sub",
						Owner: models.OwnerSpec{
							Groups: []models.GroupReference{{Name: "users"}},
						},
						ModelRefs: []models.ModelSubscriptionRef{
							{Name: "granite-3-8b-instruct", Namespace: "maas-models", TokenRateLimits: []models.TokenRateLimit{{Limit: 1000, Window: "1h"}}},
						},
					},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusCreated))
		})

		It("returns only subscriptions with the admin role shaped like all-subscriptions", func() {
			adminSubscriptions, rs, err := setupApiTest[Envelope[[]models.MaaSSubscription, None]](
				http.MethodGet,
				"/api/v1/admin-subscriptions",
				nil,
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(adminSubscriptions.Data).NotTo(BeNil())
			names := make([]string, 0, len(adminSubscriptions.Data))
			for _, subscription := range adminSubscriptions.Data {
				names = append(names, subscription.Name)
			}
			// All but basic have the admin role; basic is excluded.
			Expect(names).To(Equal([]string{
				"premium-team-sub",
				"llama-team-sub",
				"example-organization-premium-granite-3-8b",
				"example-organization-batch-gemma-7b",
			}))

			premium := adminSubscriptions.Data[0]
			Expect(premium.DisplayName).To(Equal("Premium Team"))
			Expect(premium.Description).To(Equal("Premium Team Subscription"))
			Expect(premium.Namespace).To(Equal("maas-system"))
			Expect(premium.InferencePriority).NotTo(BeNil())
			Expect(*premium.InferencePriority).To(Equal(int32(10)))
			Expect(premium.TokenMetadata).NotTo(BeNil())
			Expect(premium.TokenMetadata.OrganizationID).To(Equal("org-123"))
			Expect(premium.TokenMetadata.CostCenter).To(Equal("engineering"))
			// Mock upstream group names are mapped to owner.groups for the UI.
			Expect(premium.Owner.Groups).To(ConsistOf(
				models.GroupReference{Name: "42c3e46f-2477-44d7-a85b-d3b43f6b31fa/ai-grid-users"},
				models.GroupReference{Name: "42c3e46f-2477-44d7-a85b-d3b43f6b31fa/data-science"},
			))
			Expect(premium.ModelRefs).To(HaveLen(2))
			Expect(premium.ModelRefs[0].Name).To(Equal("granite-3-8b-instruct"))
			Expect(premium.ModelRefs[0].Namespace).To(Equal("maas-models"))
			Expect(premium.ModelRefs[0].DisplayName).To(Equal("Granite 3 8B Instruct"))
			Expect(premium.ModelRefs[0].Unlimited).To(BeFalse())
			Expect(premium.ModelRefs[0].TokenRateLimits).To(HaveLen(1))
			Expect(premium.ModelRefs[0].TokenRateLimits[0].Limit).To(Equal(int64(100000)))
			Expect(premium.ModelRefs[0].TokenRateLimits[0].Window).To(Equal("24h"))
			Expect(premium.ModelRefs[1].Name).To(Equal("flan-t5-small"))
			Expect(premium.ModelRefs[1].Unlimited).To(BeTrue())
			Expect(premium.ModelRefs[1].TokenRateLimits).To(BeNil())
		})

		It("does not read Kubernetes resources", func() {
			adminSubscriptions, rs, err := setupApiTest[Envelope[[]models.MaaSSubscription, None]](
				http.MethodGet,
				"/api/v1/admin-subscriptions",
				nil,
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))

			for _, sub := range adminSubscriptions.Data {
				Expect(sub.Name).NotTo(Equal("admin-list-test-sub"),
					"admin-subscriptions is served by maas-api, not by the Kubernetes API")
				Expect(sub.ModelRefs).NotTo(BeEmpty())
				for _, ref := range sub.ModelRefs {
					Expect(ref.Namespace).NotTo(BeEmpty(),
						"model refs must be namespaced for the all-subscriptions contract")
				}
			}
		})
	})

	var _ = Describe("GetSubscriptionInfoHandler", Ordered, func() {
		BeforeAll(func() {
			_, rs, err := setupApiTest[Envelope[*models.CreateSubscriptionResponse, None]](
				http.MethodPost,
				"/api/v1/new-subscription",
				Envelope[models.CreateSubscriptionRequest, None]{
					Data: models.CreateSubscriptionRequest{
						Name: "info-test-sub",
						Owner: models.OwnerSpec{
							Groups: []models.GroupReference{{Name: "premium-users"}},
						},
						ModelRefs: []models.ModelSubscriptionRef{
							{Name: "granite-3-8b-instruct", Namespace: "maas-models", TokenRateLimits: []models.TokenRateLimit{{Limit: 1000, Window: "1h"}}},
						},
						TokenMetadata: &models.TokenMetadata{
							OrganizationID: "org-456",
						},
						InferencePriority: int32Ptr(5),
					},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusCreated))
		})

		It("returns 200 with subscription info, model refs, and auth policies", func() {
			actual, rs, err := setupApiTest[Envelope[models.SubscriptionInfoResponse, None]](
				http.MethodGet,
				"/api/v1/subscription-info/info-test-sub",
				nil,
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data.Subscription.Name).To(Equal("info-test-sub"))
			Expect(actual.Data.Subscription.Namespace).To(Equal("maas-system"))
			Expect(actual.Data.Subscription.InferencePriority).NotTo(BeNil())
			Expect(*actual.Data.Subscription.InferencePriority).To(Equal(int32(5)))
			Expect(actual.Data.Subscription.TokenMetadata).NotTo(BeNil())
			Expect(actual.Data.Subscription.TokenMetadata.OrganizationID).To(Equal("org-456"))
			Expect(actual.Data.Subscription.DisplayName).To(BeAssignableToTypeOf(""))
			Expect(actual.Data.Subscription.Description).To(BeAssignableToTypeOf(""))
			Expect(actual.Data.ModelRefs).To(HaveLen(1))
			Expect(actual.Data.ModelRefs[0].Name).To(Equal("granite-3-8b-instruct"))
			Expect(actual.Data.ModelRefs[0].DisplayName).To(BeAssignableToTypeOf(""))
			Expect(actual.Data.ModelRefs[0].Description).To(BeAssignableToTypeOf(""))

			// Auth policies may be empty if not created with the subscription
			Expect(actual.Data.AuthPolicies).NotTo(BeNil())
		})

		It("returns 404 for non-existent subscription", func() {
			_, rs, err := setupApiTest[map[string]interface{}](
				http.MethodGet,
				"/api/v1/subscription-info/non-existent-sub",
				nil,
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusNotFound))
		})

		It("returns 400 when name is empty", func() {
			req := httptest.NewRequest(http.MethodGet, "/api/v1/subscription-info/", nil)
			rr := httptest.NewRecorder()
			params := httprouter.Params{httprouter.Param{Key: "name", Value: ""}}
			GetSubscriptionInfoHandler(nil, rr, req, params)
			Expect(rr.Code).To(Equal(http.StatusBadRequest))
		})
	})

	var _ = Describe("ListGroupsHandler", Ordered, func() {
		It("returns 200 with groups", func() {
			actual, rs, err := setupApiTest[Envelope[[]string, None]](
				http.MethodGet,
				"/api/v1/all-groups",
				nil,
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data).NotTo(BeNil())

			// Groups fallback to system:authenticated since envtest doesn't have user.openshift.io
			Expect(actual.Data).To(ContainElement("system:authenticated"))
		})
	})

	var _ = Describe("UpdateSubscriptionHandler", Ordered, func() {
		BeforeAll(func() {
			_, rs, err := setupApiTest[Envelope[*models.CreateSubscriptionResponse, None]](
				http.MethodPost,
				"/api/v1/new-subscription",
				Envelope[models.CreateSubscriptionRequest, None]{
					Data: models.CreateSubscriptionRequest{
						Name: "update-test-sub",
						Owner: models.OwnerSpec{
							Groups: []models.GroupReference{{Name: "users"}},
						},
						ModelRefs: []models.ModelSubscriptionRef{
							{Name: "granite-3-8b-instruct", Namespace: "maas-models", TokenRateLimits: []models.TokenRateLimit{{Limit: 1000, Window: "1h"}}},
						},
						InferencePriority: int32Ptr(1),
					},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusCreated))
		})

		It("returns 200 and the updated subscription", func() {
			actual, rs, err := setupApiTest[Envelope[*models.CreateSubscriptionResponse, None]](
				http.MethodPut,
				"/api/v1/update-subscription/update-test-sub",
				Envelope[models.UpdateSubscriptionRequest, None]{
					Data: models.UpdateSubscriptionRequest{
						Owner: models.OwnerSpec{
							Groups: []models.GroupReference{{Name: "premium-users"}},
						},
						ModelRefs: []models.ModelSubscriptionRef{
							{Name: "granite-3-8b-instruct", Namespace: "maas-models", TokenRateLimits: []models.TokenRateLimit{{Limit: 2000, Window: "1h"}}},
							{Name: "flan-t5-small", Namespace: "maas-models", TokenRateLimits: []models.TokenRateLimit{{Limit: 500, Window: "1m"}}},
						},
						TokenMetadata: &models.TokenMetadata{
							OrganizationID: "updated-org",
						},
						InferencePriority: int32Ptr(20),
					},
				},
				k8Factory,
				identity,
			)

			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data.Subscription.Name).To(Equal("update-test-sub"))
			Expect(actual.Data.Subscription.InferencePriority).NotTo(BeNil())
			Expect(*actual.Data.Subscription.InferencePriority).To(Equal(int32(20)))
			Expect(actual.Data.Subscription.Owner.Groups).To(HaveLen(1))
			Expect(actual.Data.Subscription.Owner.Groups[0].Name).To(Equal("premium-users"))
			Expect(actual.Data.Subscription.ModelRefs).To(HaveLen(2))
			Expect(actual.Data.Subscription.TokenMetadata).NotTo(BeNil())
			Expect(actual.Data.Subscription.TokenMetadata.OrganizationID).To(Equal("updated-org"))

			// Auth policy is not managed during update
			Expect(actual.Data.AuthPolicy).To(BeNil())
		})

		It("returns 404 for non-existent subscription", func() {
			_, rs, err := setupApiTest[map[string]interface{}](
				http.MethodPut,
				"/api/v1/update-subscription/non-existent-sub",
				Envelope[models.UpdateSubscriptionRequest, None]{
					Data: models.UpdateSubscriptionRequest{
						Owner: models.OwnerSpec{
							Groups: []models.GroupReference{{Name: "users"}},
						},
						ModelRefs: []models.ModelSubscriptionRef{
							{Name: "granite-3-8b-instruct", Namespace: "maas-models", TokenRateLimits: []models.TokenRateLimit{{Limit: 1000, Window: "1h"}}},
						},
					},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusNotFound))
		})

		It("returns 400 when modelRefs is empty", func() {
			_, rs, err := setupApiTest[map[string]interface{}](
				http.MethodPut,
				"/api/v1/update-subscription/update-test-sub",
				Envelope[models.UpdateSubscriptionRequest, None]{
					Data: models.UpdateSubscriptionRequest{
						Owner: models.OwnerSpec{
							Groups: []models.GroupReference{{Name: "users"}},
						},
						ModelRefs: []models.ModelSubscriptionRef{},
					},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusBadRequest))
		})

		It("preserves spec.owner.users set outside the UI when updating via the API", func() {
			subName := fmt.Sprintf("preserve-users-sub-%d", GinkgoRandomSeed())

			// Create a subscription via the API (groups only — as the UI does)
			_, rs, err := setupApiTest[Envelope[*models.CreateSubscriptionResponse, None]](
				http.MethodPost,
				"/api/v1/new-subscription",
				Envelope[models.CreateSubscriptionRequest, None]{
					Data: models.CreateSubscriptionRequest{
						Name: subName,
						Owner: models.OwnerSpec{
							Groups: []models.GroupReference{{Name: "users"}},
						},
						ModelRefs: []models.ModelSubscriptionRef{
							{Name: "granite-3-8b-instruct", Namespace: "maas-models", TokenRateLimits: []models.TokenRateLimit{{Limit: 1000, Window: "1h"}}},
						},
					},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusCreated))

			// Directly inject spec.owner.users into the live K8s object (simulating a YAML apply)
			ctx := context.Background()
			existing, err := dynamicClient.Resource(constants.MaaSSubscriptionGvr).Namespace("maas-system").Get(ctx, subName, metav1.GetOptions{})
			Expect(err).NotTo(HaveOccurred())

			owner, _, _ := unstructured.NestedMap(existing.Object, "spec", "owner")
			if owner == nil {
				owner = map[string]interface{}{}
			}
			owner["users"] = []interface{}{
				map[string]interface{}{"name": "injected-user"},
			}
			Expect(unstructured.SetNestedMap(existing.Object, owner, "spec", "owner")).To(Succeed())
			_, err = dynamicClient.Resource(constants.MaaSSubscriptionGvr).Namespace("maas-system").Update(ctx, existing, metav1.UpdateOptions{})
			Expect(err).NotTo(HaveOccurred())

			// Update via the API (groups only — simulating a normal UI save)
			_, rs, err = setupApiTest[Envelope[*models.CreateSubscriptionResponse, None]](
				http.MethodPut,
				"/api/v1/update-subscription/"+subName,
				Envelope[models.UpdateSubscriptionRequest, None]{
					Data: models.UpdateSubscriptionRequest{
						Owner: models.OwnerSpec{
							Groups: []models.GroupReference{{Name: "premium-users"}},
						},
						ModelRefs: []models.ModelSubscriptionRef{
							{Name: "granite-3-8b-instruct", Namespace: "maas-models", TokenRateLimits: []models.TokenRateLimit{{Limit: 2000, Window: "1h"}}},
						},
					},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))

			// Read the raw K8s object and verify spec.owner.users was not removed
			updated, err := dynamicClient.Resource(constants.MaaSSubscriptionGvr).Namespace("maas-system").Get(ctx, subName, metav1.GetOptions{})
			Expect(err).NotTo(HaveOccurred())

			users, found, err := unstructured.NestedSlice(updated.Object, "spec", "owner", "users")
			Expect(err).NotTo(HaveOccurred())
			Expect(found).To(BeTrue(), "spec.owner.users should still be present after UI update")
			Expect(users).To(HaveLen(1))
			userMap, ok := users[0].(map[string]interface{})
			Expect(ok).To(BeTrue(), "user entry should be a map")
			Expect(userMap["name"]).To(Equal("injected-user"))
		})

		It("switches both token limit modes without losing existing model metadata", func() {
			const namespace = "maas-models"
			const granite = "granite-3-8b-instruct"
			const flan = "flan-t5-small"
			subName := fmt.Sprintf("mixed-rate-limits-sub-%d", GinkgoRandomSeed())
			ctx := context.Background()
			resource := dynamicClient.Resource(constants.MaaSSubscriptionGvr).Namespace("maas-system")
			DeferCleanup(func() {
				if err := resource.Delete(ctx, subName, metav1.DeleteOptions{}); !k8sErrors.IsNotFound(err) {
					Expect(err).NotTo(HaveOccurred())
				}
			})

			type wireSubscription struct {
				Name      string
				ModelRefs []map[string]any
			}
			type wireSubscriptionResponse struct {
				Subscription wireSubscription
			}
			assertModes := func(refs any, unlimitedModel, limitedModel string, limit int64) {
				Expect(refs).To(ConsistOf(
					SatisfyAll(
						HaveKeyWithValue("name", unlimitedModel),
						HaveKeyWithValue("namespace", namespace),
						HaveKeyWithValue("unlimited", true),
						Not(HaveKey("tokenRateLimits")),
					),
					SatisfyAll(
						HaveKeyWithValue("name", limitedModel),
						HaveKeyWithValue("namespace", namespace),
						Not(HaveKey("unlimited")),
						HaveKeyWithValue("tokenRateLimits", ConsistOf(SatisfyAll(
							HaveKeyWithValue("limit", BeEquivalentTo(limit)),
							HaveKeyWithValue("window", "1h"),
						))),
					),
				))
			}

			created, rs, err := setupApiTest[Envelope[wireSubscriptionResponse, None]](
				http.MethodPost,
				"/api/v1/new-subscription",
				Envelope[map[string]any, None]{Data: map[string]any{
					"name":  subName,
					"owner": models.OwnerSpec{Groups: []models.GroupReference{{Name: "users"}}},
					"modelRefs": []map[string]any{
						{"name": granite, "namespace": namespace, "unlimited": false, "tokenRateLimits": []models.TokenRateLimit{{Limit: 1000, Window: "1h"}}},
						{"name": flan, "namespace": namespace, "unlimited": true},
					},
				}},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusCreated))
			assertModes(created.Data.Subscription.ModelRefs, flan, granite, 1000)

			existing, err := resource.Get(ctx, subName, metav1.GetOptions{})
			Expect(err).NotTo(HaveOccurred())
			modelRefs, found, err := unstructured.NestedSlice(existing.Object, "spec", "modelRefs")
			Expect(err).NotTo(HaveOccurred())
			Expect(found).To(BeTrue())
			assertModes(modelRefs, flan, granite, 1000)

			// Add metadata as a Kubernetes client would, then omit it from the UI update.
			billingRate := map[string]any{"perToken": "0.001"}
			for _, rawRef := range modelRefs {
				ref := rawRef.(map[string]any)
				if ref["name"] == granite {
					ref["billingRate"] = billingRate
				}
			}
			Expect(unstructured.SetNestedSlice(existing.Object, modelRefs, "spec", "modelRefs")).To(Succeed())
			_, err = resource.Update(ctx, existing, metav1.UpdateOptions{})
			Expect(err).NotTo(HaveOccurred())

			updated, rs, err := setupApiTest[Envelope[wireSubscriptionResponse, None]](
				http.MethodPut,
				"/api/v1/update-subscription/"+subName,
				Envelope[map[string]any, None]{Data: map[string]any{
					"owner": models.OwnerSpec{Groups: []models.GroupReference{{Name: "users"}}},
					"modelRefs": []map[string]any{
						{"name": flan, "namespace": namespace, "tokenRateLimits": []models.TokenRateLimit{{Limit: 2000, Window: "1h"}}},
						{"name": granite, "namespace": namespace, "unlimited": true},
					},
				}},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			assertModes(updated.Data.Subscription.ModelRefs, granite, flan, 2000)

			persisted, err := resource.Get(ctx, subName, metav1.GetOptions{})
			Expect(err).NotTo(HaveOccurred())
			persistedRefs, found, err := unstructured.NestedSlice(persisted.Object, "spec", "modelRefs")
			Expect(err).NotTo(HaveOccurred())
			Expect(found).To(BeTrue())
			assertModes(persistedRefs, granite, flan, 2000)
			Expect(persistedRefs).To(ContainElement(SatisfyAll(
				HaveKeyWithValue("name", granite),
				HaveKeyWithValue("billingRate", billingRate),
			)))

			detail, rs, err := setupApiTest[Envelope[wireSubscriptionResponse, None]](
				http.MethodGet, "/api/v1/subscription-info/"+subName, nil, k8Factory, identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			assertModes(detail.Data.Subscription.ModelRefs, granite, flan, 2000)

			all, rs, err := setupApiTest[Envelope[[]wireSubscription, None]](
				http.MethodGet, "/api/v1/all-subscriptions", nil, k8Factory, identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			var listed wireSubscription
			Expect(all.Data).To(ContainElement(HaveField("Name", subName), &listed))
			assertModes(listed.ModelRefs, granite, flan, 2000)
		})

		It("returns 409 when update hits a resource version conflict", func() {
			logger := slog.New(slog.NewTextHandler(io.Discard, nil))
			mockSubs := repositories.NewMockSubscriptionsRepository(logger)
			subsRepo := &conflictOnUpdateSubscriptionsRepo{MockSubscriptionsRepository: mockSubs}

			modelRefsRepo := repositories.NewMockMaaSModelRefsRepository(logger)
			repos, err := repositories.NewRepositories(
				logger,
				k8Factory,
				config.EnvConfig{MaaSSubscriptionNamespace: "maas-system"},
				subsRepo,
				repositories.NewMockPoliciesRepository(logger),
				modelRefsRepo,
				repositories.NewMockExternalModelsRepository(logger, modelRefsRepo),
				repositories.NewMockExternalProvidersRepository(logger),
				repositories.NewMockSecretsRepository(logger),
				repositories.NewMockYamlRepository(logger),
			)
			Expect(err).NotTo(HaveOccurred())

			app := &App{
				config: config.EnvConfig{
					AllowedOrigins: []string{"*"},
					AuthMethod:     config.AuthMethodInternal,
					MockHTTPClient: true,
				},
				kubernetesClientFactory: k8Factory,
				repositories:            repos,
				logger:                  logger,
				maasApiURL:              helper.NewMaasApiURLHolder(""),
			}

			body, err := json.Marshal(Envelope[models.UpdateSubscriptionRequest, None]{
				Data: models.UpdateSubscriptionRequest{
					Owner: models.OwnerSpec{
						Groups: []models.GroupReference{{Name: "users"}},
					},
					ModelRefs: []models.ModelSubscriptionRef{
						{
							Name:            "granite-3-8b-instruct",
							Namespace:       "maas-models",
							TokenRateLimits: []models.TokenRateLimit{{Limit: 1000, Window: "1h"}},
						},
					},
					InferencePriority: int32Ptr(20),
				},
			})
			Expect(err).NotTo(HaveOccurred())

			req := httptest.NewRequest(
				http.MethodPut,
				"/api/v1/update-subscription/premium-team-sub",
				bytes.NewReader(body),
			)
			req.Header.Set(constants.KubeflowUserIDHeader, identity.UserID)
			req = req.WithContext(context.WithValue(req.Context(), constants.RequestIdentityKey, identity))

			rr := httptest.NewRecorder()
			app.Routes().ServeHTTP(rr, req)

			Expect(rr.Code).To(Equal(http.StatusConflict))

			var resp HTTPError
			Expect(json.Unmarshal(rr.Body.Bytes(), &resp)).To(Succeed())
			Expect(resp.Error.Code).To(Equal("409"))
			Expect(resp.Error.Message).To(ContainSubstring("modified by someone else"))
		})
	})

	var _ = Describe("DeleteSubscriptionHandler", Ordered, func() {
		BeforeAll(func() {
			_, rs, err := setupApiTest[Envelope[*models.CreateSubscriptionResponse, None]](
				http.MethodPost,
				"/api/v1/new-subscription",
				Envelope[models.CreateSubscriptionRequest, None]{
					Data: models.CreateSubscriptionRequest{
						Name: "delete-test-sub",
						Owner: models.OwnerSpec{
							Groups: []models.GroupReference{{Name: "users"}},
						},
						ModelRefs: []models.ModelSubscriptionRef{
							{Name: "granite-3-8b-instruct", Namespace: "maas-models", TokenRateLimits: []models.TokenRateLimit{{Limit: 1000, Window: "1h"}}},
						},
					},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusCreated))
		})

		It("returns 200 and deletes the subscription", func() {
			_, rs, err := setupApiTest[Envelope[None, None]](
				http.MethodDelete,
				"/api/v1/subscription/delete-test-sub",
				nil,
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))

			// Verify it's gone
			_, rs2, err := setupApiTest[map[string]interface{}](
				http.MethodGet,
				"/api/v1/subscription-info/delete-test-sub",
				nil,
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs2.StatusCode).To(Equal(http.StatusNotFound))
		})

		It("returns 404 for non-existent subscription", func() {
			_, rs, err := setupApiTest[map[string]interface{}](
				http.MethodDelete,
				"/api/v1/subscription/non-existent-sub",
				nil,
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusNotFound))
		})

		It("returns 400 when name is empty", func() {
			req := httptest.NewRequest(http.MethodDelete, "/api/v1/subscription/", nil)
			rr := httptest.NewRecorder()
			params := httprouter.Params{httprouter.Param{Key: "name", Value: ""}}
			DeleteSubscriptionHandler(nil, rr, req, params)
			Expect(rr.Code).To(Equal(http.StatusBadRequest))
		})
	})

})
