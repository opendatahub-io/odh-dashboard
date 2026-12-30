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
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	helper "github.com/opendatahub-io/maas-library/bff/internal/helpers"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
	"github.com/opendatahub-io/maas-library/bff/internal/repositories"
)

// newMockEnrichmentTestApp builds an App with mock repositories and a fake MaaS API
// for unit-testing enrichAPIKeysWithSubscriptionDetails without an HTTP round-trip.
func newMockEnrichmentTestApp(factory kubernetes.KubernetesClientFactory) (*App, *http.Request, func()) {
	maasFakeServer := maas.CreateMaasFakeServer()
	envConfig := config.EnvConfig{
		AllowedOrigins:            []string{"*"},
		AuthMethod:                config.AuthMethodInternal,
		GatewayNamespace:          "openshift-ingress",
		GatewayName:               "maas-default-gateway",
		MockHTTPClient:            true,
		MaasApiUrl:                maasFakeServer.URL,
		MaaSSubscriptionNamespace: "maas-system",
	}
	testLogger := slog.New(slog.NewTextHandler(io.Discard, nil))
	repos, err := newTestRepositories(testLogger, factory, envConfig, true)
	Expect(err).NotTo(HaveOccurred())

	app := &App{
		config:                  envConfig,
		kubernetesClientFactory: factory,
		repositories:            repos,
		logger:                  testLogger,
		maasApiURL:              helper.NewMaasApiURLHolder(envConfig.MaasApiUrl),
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/api-keys/search", nil)
	return app, req, maasFakeServer.Close
}

var _ = Describe("APIKeysHandlers", Ordered, func() {
	var _ = Describe("SearchAPIKeysHandler", Ordered, func() {
		It("returns 200 and a paginated list of API keys", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			searchRequest := models.APIKeySearchRequest{
				Filters: &models.APIKeySearchFilters{
					Status: []string{"active"},
				},
			}
			actual, rs, err := setupApiTest[Envelope[*models.APIKeyListResponse, None]](
				http.MethodPost,
				"/api/v1/api-keys/search",
				Envelope[models.APIKeySearchRequest, None]{
					Data: searchRequest,
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data).NotTo(BeNil())
			Expect(actual.Data.Object).To(Equal("list"))
			Expect(len(actual.Data.Data)).Should(BeNumerically(">", 0))
		})
		It("returns subscription on API keys and enriches with subscription details from the MaaS API", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			searchRequest := models.APIKeySearchRequest{}
			actual, rs, err := setupApiTest[Envelope[*models.APIKeyListResponse, None]](
				http.MethodPost,
				"/api/v1/api-keys/search",
				Envelope[models.APIKeySearchRequest, None]{
					Data: searchRequest,
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data).NotTo(BeNil())

			hasSubscriptionName := false
			for _, key := range actual.Data.Data {
				if key.SubscriptionName != "" {
					hasSubscriptionName = true
					break
				}
			}
			Expect(hasSubscriptionName).To(BeTrue(), "mock data should include subscription on API keys")

			Expect(actual.Data.SubscriptionDetails).NotTo(BeNil())
			Expect(actual.Data.SubscriptionDetails).To(HaveKey("premium-team-sub"))
			Expect(actual.Data.SubscriptionDetails["premium-team-sub"].DisplayName).To(Equal("Premium Team"))
			Expect(actual.Data.SubscriptionDetails["premium-team-sub"].Models).To(ConsistOf("Granite 3 8B Instruct", "Flan T5 Small"))
			Expect(actual.Data.SubscriptionDetails).To(HaveKey("basic-team-sub"))
			Expect(actual.Data.SubscriptionDetails["basic-team-sub"].DisplayName).To(Equal("Basic Team"))
			Expect(actual.Data.SubscriptionDetails["basic-team-sub"].Models).To(ConsistOf("Flan T5 Small"))
		})
		It("enriches with subscription details from K8s MaaSSubscriptions for MaaS admins", func() {
			originalCheck := isMaasAdminCheck
			isMaasAdminCheck = func(_ *App, _ *http.Request) (bool, error) { return true, nil }
			DeferCleanup(func() { isMaasAdminCheck = originalCheck })

			identity := &kubernetes.RequestIdentity{UserID: "admin@example.com"}
			actual, rs, err := setupMockApiTest[Envelope[*models.APIKeyListResponse, None]](
				http.MethodPost,
				"/api/v1/api-keys/search",
				Envelope[models.APIKeySearchRequest, None]{
					Data: models.APIKeySearchRequest{},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data).NotTo(BeNil())
			Expect(actual.Data.SubscriptionDetails).NotTo(BeNil())

			// K8s mock display names differ from MaaS API ("Premium Team" / "Basic Team").
			Expect(actual.Data.SubscriptionDetails).To(HaveKey("premium-team-sub"))
			Expect(actual.Data.SubscriptionDetails["premium-team-sub"].DisplayName).To(Equal("Premium Team Subscription"))
			Expect(actual.Data.SubscriptionDetails["premium-team-sub"].Models).To(ConsistOf(
				"Granite 3 8B Instruct",
				"Flan T5 Small",
				"GPT-4o External",
				"Failed Reconcile Model",
				"Not Applicable Model",
				"Unsupported Model",
				"No Objective Required Model",
			))
			Expect(actual.Data.SubscriptionDetails).To(HaveKey("basic-team-sub"))
			Expect(actual.Data.SubscriptionDetails["basic-team-sub"].DisplayName).To(Equal("Basic Team Subscription"))
			Expect(actual.Data.SubscriptionDetails["basic-team-sub"].Models).To(ConsistOf("Flan T5 Small"))
		})
		It("tenant search uses the whoami admin status for subscription enrichment", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			actual, rs, err := setupApiTest[Envelope[*models.APIKeyListResponse, None]](
				http.MethodPost,
				"/api/v1/api-keys/search/tenant",
				Envelope[models.APIKeySearchRequest, None]{
					Data: models.APIKeySearchRequest{
						Filters:    &models.APIKeySearchFilters{Subscription: "premium-team-sub", Status: []string{"active"}},
						Sort:       &models.APIKeySearchSort{By: "name", Order: "asc"},
						Pagination: &models.APIKeySearchPagination{Limit: 1, Offset: 1},
					},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data).NotTo(BeNil())
			Expect(actual.Data.Data).To(HaveLen(1))
			Expect(actual.Data.Data[0].Name).To(Equal("api-gateway"))
			Expect(actual.Data.Data[0].SubscriptionName).To(Equal("premium-team-sub"))
			Expect(actual.Data.Data[0].Status).To(Equal(models.APIKeyStatusActive))
			Expect(actual.Data.HasMore).To(BeTrue())
			Expect(actual.Data.SubscriptionDetails).To(HaveKey("premium-team-sub"))
			Expect(actual.Data.SubscriptionDetails["premium-team-sub"].DisplayName).To(Equal("Premium Team"))
		})
		It("rejects tenant searches without a data envelope", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			for _, body := range []any{
				nil,
				map[string]any{"filters": map[string]any{"status": []string{"active"}}},
				map[string]any{"data": nil},
			} {
				_, rs, err := setupMockApiTest[HTTPError](
					http.MethodPost,
					"/api/v1/api-keys/search/tenant",
					body,
					k8Factory,
					identity,
				)
				Expect(err).NotTo(HaveOccurred())
				Expect(rs.StatusCode).To(Equal(http.StatusBadRequest))
			}
		})
		It("for admins includes K8s subscriptions that are absent from the MaaS API My Subscriptions list", func() {
			originalCheck := isMaasAdminCheck
			isMaasAdminCheck = func(_ *App, _ *http.Request) (bool, error) { return true, nil }
			DeferCleanup(func() { isMaasAdminCheck = originalCheck })

			app, req, cleanup := newMockEnrichmentTestApp(k8Factory)
			DeferCleanup(cleanup)

			response := &models.APIKeyListResponse{
				Object: "list",
				Data: []models.APIKey{
					{
						ID:               "key-inaccessible-sub",
						Name:             "other-user-key",
						Status:           models.APIKeyStatusActive,
						SubscriptionName: "negative-priority-sub",
					},
				},
			}
			enrichAPIKeysWithSubscriptionDetails(app, req, response)

			Expect(response.SubscriptionDetails).To(HaveKey("negative-priority-sub"))
			Expect(response.SubscriptionDetails["negative-priority-sub"].DisplayName).To(Equal("Negative Priority Subscription"))
			Expect(response.SubscriptionDetails["negative-priority-sub"].Models).To(ConsistOf("Flan T5 Small"))
		})
		It("for non-admins does not include subscriptions missing from the MaaS API My Subscriptions list", func() {
			originalCheck := isMaasAdminCheck
			isMaasAdminCheck = func(_ *App, _ *http.Request) (bool, error) { return false, nil }
			DeferCleanup(func() { isMaasAdminCheck = originalCheck })

			app, req, cleanup := newMockEnrichmentTestApp(k8Factory)
			DeferCleanup(cleanup)

			response := &models.APIKeyListResponse{
				Object: "list",
				Data: []models.APIKey{
					{
						ID:               "key-inaccessible-sub",
						Name:             "other-user-key",
						Status:           models.APIKeyStatusActive,
						SubscriptionName: "negative-priority-sub",
					},
				},
			}
			enrichAPIKeysWithSubscriptionDetails(app, req, response)

			Expect(response.SubscriptionDetails).NotTo(HaveKey("negative-priority-sub"))
		})
		It("returns 400 if the user ID is missing", func() {
			identity := &kubernetes.RequestIdentity{UserID: ""}
			searchRequest := models.APIKeySearchRequest{}
			actual, rs, err := setupApiTest[Envelope[*models.APIKeyListResponse, None]](
				http.MethodPost,
				"/api/v1/api-keys/search",
				Envelope[models.APIKeySearchRequest, None]{
					Data: searchRequest,
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusBadRequest))
			Expect(actual.Data).To(BeNil())
		})
	})
	var _ = Describe("GetAPIKeyConfigHandler", Ordered, func() {
		It("returns 200 and the API key config", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			actual, rs, err := setupApiTest[Envelope[*models.APIKeyConfig, None]](
				http.MethodGet,
				"/api/v1/api-keys-config",
				nil,
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data).NotTo(BeNil())
			Expect(actual.Data.MaxExpirationDays).To(Equal(90))
			Expect(actual.Data.EphemeralMaxExpiration).To(Equal("1h"))
		})
	})
	var _ = Describe("GetAPIKeyHandler", Ordered, func() {
		It("returns 200 and the API key", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			actual, rs, err := setupApiTest[Envelope[*models.APIKey, None]](
				http.MethodGet,
				"/api/v1/api-keys/key_prod_backend_001",
				nil,
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data.ID).NotTo(BeEmpty())
			Expect(actual.Data.Name).To(Equal("production-backend"))
			Expect(actual.Data.Description).To(Equal("Production API key for backend service"))
			Expect(actual.Data.CreationDate).NotTo(BeZero())
			Expect(actual.Data.Status).To(Equal(models.APIKeyStatusActive))
		})

		It("returns 400 if API key ID is not provided", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			req := httptest.NewRequest(http.MethodGet, "/api/v1/api-keys/", nil)

			ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
			req = req.WithContext(ctx)

			rr := httptest.NewRecorder()
			params := httprouter.Params{httprouter.Param{Key: "id", Value: ""}}

			GetAPIKeyHandler(nil, rr, req, params)

			Expect(rr.Code).To(Equal(http.StatusBadRequest))
		})
	})
	var _ = Describe("CreateAPIKeyHandler", Ordered, func() {
		It("returns 201 and the created API key", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			apiKey := models.APIKeyCreateRequest{
				Name:         "new-api-key",
				Description:  "Newly created API key",
				ExpiresIn:    "90d",
				Subscription: "test-subscription",
			}
			actual, rs, err := setupApiTest[Envelope[*models.APIKeyCreateResponse, None]](
				http.MethodPost,
				"/api/v1/api-keys",
				Envelope[models.APIKeyCreateRequest, None]{
					Data: apiKey,
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusCreated))
			Expect(actual.Data.Key).NotTo(BeEmpty())
			Expect(actual.Data.KeyPrefix).NotTo(BeEmpty())
			Expect(actual.Data.ID).NotTo(BeEmpty())
			Expect(actual.Data.Name).To(Equal("new-api-key"))
			Expect(actual.Data.CreatedAt).NotTo(BeZero())
		})
		It("returns a bad request error if the request is invalid", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			req := httptest.NewRequest(http.MethodPost, "/api/v1/api-keys", nil)

			ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
			req = req.WithContext(ctx)

			rr := httptest.NewRecorder()

			CreateAPIKeyHandler(nil, rr, req, httprouter.Params{})

			Expect(rr.Code).To(Equal(http.StatusBadRequest))
		})
		It("returns 400 when name is empty", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			actual, rs, err := setupApiTest[HTTPError](
				http.MethodPost,
				"/api/v1/api-keys",
				Envelope[models.APIKeyCreateRequest, None]{
					Data: models.APIKeyCreateRequest{Name: "", Subscription: "test-subscription"},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusBadRequest))
			Expect(actual.Error.Message).To(ContainSubstring("name is required"))
		})
		It("returns 400 when subscription is empty", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			actual, rs, err := setupApiTest[HTTPError](
				http.MethodPost,
				"/api/v1/api-keys",
				Envelope[models.APIKeyCreateRequest, None]{
					Data: models.APIKeyCreateRequest{Name: "my-key", Subscription: ""},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusBadRequest))
			Expect(actual.Error.Message).To(ContainSubstring("subscription is required"))
		})
		It("returns 503 with the upstream message when MaaS rejects with a server error", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			actual, rs, err := setupApiTest[HTTPError](
				http.MethodPost,
				"/api/v1/api-keys",
				Envelope[models.APIKeyCreateRequest, None]{
					Data: models.APIKeyCreateRequest{Name: "my-key", ExpiresIn: "trigger_expiration_exceeded", Subscription: "test-subscription"},
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusServiceUnavailable))
			Expect(actual.Error.Message).To(ContainSubstring("requested expiration (8760h0m0s) exceeds maximum allowed (90 days)"))
		})
	})
	var _ = Describe("RevokeAPIKeyHandler", Ordered, func() {
		It("returns 200 and the revoked API key", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			actual, rs, err := setupApiTest[Envelope[*models.APIKey, None]](
				http.MethodDelete,
				"/api/v1/api-keys/key_prod_backend_001",
				nil,
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data.ID).NotTo(BeEmpty())
			Expect(actual.Data.Status).To(Equal(models.APIKeyStatusRevoked))
		})

		It("returns 400 if API key ID is not provided", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			req := httptest.NewRequest(http.MethodDelete, "/api/v1/api-keys/", nil)

			ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
			req = req.WithContext(ctx)

			rr := httptest.NewRecorder()
			params := httprouter.Params{httprouter.Param{Key: "id", Value: ""}}

			RevokeAPIKeyHandler(nil, rr, req, params)

			Expect(rr.Code).To(Equal(http.StatusBadRequest))
		})
	})
	var _ = Describe("BulkRevokeAPIKeysHandler", Ordered, func() {
		It("returns 200 with revoke count", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			bulkRequest := models.APIKeyBulkRevokeRequest{
				Username: "admin-user",
			}
			actual, rs, err := setupApiTest[Envelope[*models.APIKeyBulkRevokeResponse, None]](
				http.MethodPost,
				"/api/v1/api-keys/bulk-revoke",
				Envelope[models.APIKeyBulkRevokeRequest, None]{
					Data: bulkRequest,
				},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data.RevokedCount).To(BeNumerically(">", 0))
			Expect(actual.Data.Message).NotTo(BeEmpty())
		})

		It("returns a bad request error if username is missing", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			bulkRequest := models.APIKeyBulkRevokeRequest{
				Username: "",
			}
			req := httptest.NewRequest(http.MethodPost, "/api/v1/api-keys/bulk-revoke", nil)

			ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
			req = req.WithContext(ctx)

			rr := httptest.NewRecorder()

			_ = bulkRequest
			BulkRevokeAPIKeysHandler(nil, rr, req, httprouter.Params{})

			Expect(rr.Code).To(Equal(http.StatusBadRequest))
		})
	})

	var _ = Describe("ListSubscriptionsPassthroughHandler", Ordered, func() {
		type subscriptionResponse struct {
			SubscriptionIDHeader string            `json:"subscription_id_header"`
			KeyCount             int32             `json:"key_count"`
			ModelRefs            []map[string]any  `json:"model_refs"`
			Owner                *models.OwnerSpec `json:"owner"`
		}

		It("returns Unlimited in My Subscriptions and filters owner-scoped subscriptions", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			actual, rs, err := setupApiTest[Envelope[[]subscriptionResponse, None]](
				http.MethodGet,
				"/api/v1/subscriptions",
				nil,
				k8Factory,
				identity,
			)

			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data).NotTo(BeNil())
			Expect(actual.Data).To(HaveLen(1))
			Expect(actual.Data[0].SubscriptionIDHeader).To(Equal("basic-team-sub"))
			Expect(actual.Data[0].ModelRefs).To(ConsistOf(SatisfyAll(
				HaveKeyWithValue("name", "flan-t5-small"),
				HaveKeyWithValue("display_name", "Flan T5 Small"),
				HaveKeyWithValue("unlimited", true),
				Not(HaveKey("token_rate_limits")),
			)))
			Expect(actual.Data[0].KeyCount).To(Equal(int32(subscriptionKeyCountCap)))
		})

		It("returns both token limit modes and owner groups when reading a subscription by ID", func() {
			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			actual, rs, err := setupApiTest[Envelope[subscriptionResponse, None]](
				http.MethodGet,
				"/api/v1/subscriptions/premium-team-sub",
				nil,
				k8Factory,
				identity,
			)

			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data.SubscriptionIDHeader).To(Equal("premium-team-sub"))
			Expect(actual.Data.Owner).NotTo(BeNil())
			Expect(actual.Data.Owner.Groups).To(HaveLen(2))
			Expect(actual.Data.ModelRefs).To(ConsistOf(
				SatisfyAll(
					HaveKeyWithValue("name", "granite-3-8b-instruct"),
					HaveKeyWithValue("token_rate_limits", ConsistOf(SatisfyAll(
						HaveKeyWithValue("limit", BeEquivalentTo(100000)),
						HaveKeyWithValue("window", "24h"),
					))),
					Not(HaveKey("unlimited")),
				),
				SatisfyAll(
					HaveKeyWithValue("name", "flan-t5-small"),
					HaveKeyWithValue("unlimited", true),
					Not(HaveKey("token_rate_limits")),
				),
			))
		})

		It("returns 400 when no identity is provided", func() {
			_, rs, err := setupApiTest[Envelope[[]models.MySubscriptionListItem, None]](
				http.MethodGet,
				"/api/v1/subscriptions",
				nil,
				k8Factory,
				nil,
			)

			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusBadRequest))
		})

		It("returns 200 with KeyCount 0 for all subscriptions when SearchAPIKeys fails", func() {
			// Fake server that returns subscriptions normally but fails on API key search,
			// exercising the non-fatal error branch in enrichSubscriptionsWithKeyCount.
			failSearchServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == http.MethodPost && r.URL.Path == "/v1/api-keys/search" {
					w.WriteHeader(http.StatusInternalServerError)
					return
				}
				if r.Method == http.MethodGet && r.URL.Path == "/v1/subscriptions" {
					w.Header().Set("Content-Type", "application/json")
					w.WriteHeader(http.StatusOK)
					_, _ = w.Write([]byte(`[{"subscription_id_header":"test-sub","subscription_description":"Test Sub","model_refs":[]}]`))
					return
				}
				w.WriteHeader(http.StatusNotFound)
			}))
			defer failSearchServer.Close()

			envConfig := config.EnvConfig{
				AllowedOrigins:            []string{"*"},
				AuthMethod:                config.AuthMethodInternal,
				GatewayNamespace:          "openshift-ingress",
				GatewayName:               "maas-default-gateway",
				MockHTTPClient:            true,
				MaasApiUrl:                failSearchServer.URL,
				MaaSSubscriptionNamespace: "maas-system",
			}
			testLogger := slog.New(slog.NewTextHandler(io.Discard, nil))
			subsRepo := repositories.NewSubscriptionsRepository(testLogger, k8Factory, envConfig.MaaSSubscriptionNamespace)
			policiesRepo := repositories.NewPoliciesRepository(testLogger, k8Factory, envConfig.MaaSSubscriptionNamespace)
			modelRefsRepo := repositories.NewMaaSModelRefsRepository(testLogger, k8Factory)
			repos, err := repositories.NewRepositories(testLogger, k8Factory, envConfig, subsRepo, policiesRepo, modelRefsRepo, nil, nil, nil, nil)
			Expect(err).NotTo(HaveOccurred())

			app := &App{
				config:                  envConfig,
				kubernetesClientFactory: k8Factory,
				repositories:            repos,
				logger:                  testLogger,
				maasApiURL:              helper.NewMaasApiURLHolder(envConfig.MaasApiUrl),
			}

			identity := &kubernetes.RequestIdentity{UserID: "user@example.com"}
			req, err := http.NewRequest(http.MethodGet, "/api/v1/subscriptions", http.NoBody)
			Expect(err).NotTo(HaveOccurred())
			req.Header.Set(constants.KubeflowUserIDHeader, identity.UserID)
			req = req.WithContext(context.WithValue(req.Context(), constants.RequestIdentityKey, identity))

			rr := httptest.NewRecorder()
			app.Routes().ServeHTTP(rr, req)
			res := rr.Result()
			defer res.Body.Close()

			Expect(res.StatusCode).To(Equal(http.StatusOK))
			body, err := io.ReadAll(res.Body)
			Expect(err).NotTo(HaveOccurred())
			var actual Envelope[[]models.MySubscriptionListItem, None]
			Expect(json.Unmarshal(body, &actual)).To(Succeed())
			Expect(actual.Data).NotTo(BeNil())
			Expect(len(actual.Data)).Should(BeNumerically(">", 0))
			for _, sub := range actual.Data {
				Expect(sub.KeyCount).To(Equal(int32(0)), "KeyCount should remain 0 when SearchAPIKeys fails")
			}
		})
	})
})

func TestCreateAPIKeyHandlerMapsSelectedTenantForbidden(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1/api-keys" {
			t.Errorf("upstream request = %s %s, want POST /v1/api-keys", r.Method, r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		_, _ = io.WriteString(w, `{"error":"Forbidden"}`)
	}))
	defer upstream.Close()

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.EnvConfig{MaasApiUrl: upstream.URL}
	repos, err := repositories.NewRepositories(logger, nil, cfg, nil, nil, nil, nil, nil, nil, nil)
	if err != nil {
		t.Fatalf("NewRepositories: %v", err)
	}
	cache, _ := newGatewayTestTenantCache([]models.TenantInfo{{
		Name:    "tenant-a",
		Gateway: models.GatewayMetadata{Name: "gateway", ExternalURL: upstream.URL},
	}}, nil)
	defer cache.Stop()
	app := &App{
		config:       cfg,
		logger:       logger,
		repositories: repos,
		maasApiURL:   helper.NewMaasApiURLHolder(upstream.URL),
		tenantCache:  cache,
	}
	requestBody := `{"data":{"name":"my-key","subscription":"test-subscription"}}`

	request := httptest.NewRequest(http.MethodPost, "/api/v1/api-keys", strings.NewReader(requestBody))
	request.Header.Set(constants.MaaSTenantHeader, "tenant-a")
	request = request.WithContext(context.WithValue(request.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "identity-token"}))
	requestRepositories, err := app.repositoriesForMaasAPIURL(upstream.URL)
	if err != nil {
		t.Fatalf("tenant repositories: %v", err)
	}
	request = request.WithContext(context.WithValue(request.Context(), constants.RequestRepositoriesKey, requestRepositories))
	rr := httptest.NewRecorder()
	CreateAPIKeyHandler(app, rr, request, httprouter.Params{})

	if rr.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d; body = %s", rr.Code, http.StatusNotFound, rr.Body.String())
	}
	var response HTTPError
	if err := json.Unmarshal(rr.Body.Bytes(), &response); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if response.Error.Code != "tenant_forbidden_mapped" {
		t.Fatalf("code = %q, want tenant_forbidden_mapped", response.Error.Code)
	}
}

func TestCreateAPIKeyHandlerPreservesDefaultForbiddenAsBadRequest(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		_, _ = io.WriteString(w, `{"error":"Forbidden"}`)
	}))
	defer upstream.Close()

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.EnvConfig{MaasApiUrl: upstream.URL}
	repos, err := repositories.NewRepositories(logger, nil, cfg, nil, nil, nil, nil, nil, nil, nil)
	if err != nil {
		t.Fatalf("NewRepositories: %v", err)
	}
	app := &App{config: cfg, logger: logger, repositories: repos, maasApiURL: helper.NewMaasApiURLHolder(upstream.URL)}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/api-keys", strings.NewReader(`{"data":{"name":"my-key","subscription":"test-subscription"}}`))
	request = request.WithContext(context.WithValue(request.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "identity-token"}))
	rr := httptest.NewRecorder()
	CreateAPIKeyHandler(app, rr, request, httprouter.Params{})

	if rr.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d; body = %s", rr.Code, http.StatusBadRequest, rr.Body.String())
	}
	var response HTTPError
	if err := json.Unmarshal(rr.Body.Bytes(), &response); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if response.Error.Code != "400" {
		t.Fatalf("code = %q, want 400", response.Error.Code)
	}
}

func TestAPIKeyHandlersReturnNotFoundForCrossTenantKeys(t *testing.T) {
	tenantAUpstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/maas-api/v1/api-keys/key-b" {
			t.Errorf("tenant A upstream path = %s, want /maas-api/v1/api-keys/key-b", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusNotFound)
		_, _ = io.WriteString(w, `{"error":"API key not found"}`)
	}))
	defer tenantAUpstream.Close()

	tenantBRevokeCalls := 0
	tenantBUpstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/maas-api/v1/api-keys/key-b" {
			t.Errorf("tenant B upstream path = %s, want /maas-api/v1/api-keys/key-b", r.URL.Path)
		}
		if r.Method == http.MethodDelete {
			tenantBRevokeCalls++
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"id":"key-b","status":"active"}`)
	}))
	defer tenantBUpstream.Close()

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := config.EnvConfig{MaasApiUrl: tenantBUpstream.URL}
	repos, err := repositories.NewRepositories(logger, nil, cfg, nil, nil, nil, nil, nil, nil, nil)
	if err != nil {
		t.Fatalf("NewRepositories: %v", err)
	}
	cache, _ := newGatewayTestTenantCache([]models.TenantInfo{
		{Name: "tenant-a", Gateway: models.GatewayMetadata{Name: "gateway-a", ExternalURL: tenantAUpstream.URL}},
		{Name: "tenant-b", Gateway: models.GatewayMetadata{Name: "gateway-b", ExternalURL: tenantBUpstream.URL}},
	}, nil)
	defer cache.Stop()
	app := &App{
		config:       cfg,
		logger:       logger,
		repositories: repos,
		maasApiURL:   helper.NewMaasApiURLHolder(tenantBUpstream.URL),
		tenantCache:  cache,
	}
	requestAPIKey := func(tenant string, handler AppHandler, method string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, "/api/v1/api-keys/key-b", nil)
		request.Header.Set(constants.MaaSTenantHeader, tenant)
		request = request.WithContext(context.WithValue(request.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: "identity-token"}))
		rr := httptest.NewRecorder()
		handlerWithMaasApi(app, handler)(rr, request, httprouter.Params{{Key: "id", Value: "key-b"}})
		return rr
	}

	rr := requestAPIKey("tenant-a", GetAPIKeyHandler, http.MethodGet)
	if rr.Code != http.StatusNotFound {
		t.Fatalf("tenant A GET status = %d, want %d; body = %s", rr.Code, http.StatusNotFound, rr.Body.String())
	}
	var notFound HTTPError
	if err := json.Unmarshal(rr.Body.Bytes(), &notFound); err != nil {
		t.Fatalf("decode tenant A GET response: %v", err)
	}
	if notFound.Error.Code != "api_key_not_found" {
		t.Fatalf("tenant A GET code = %q, want api_key_not_found", notFound.Error.Code)
	}

	rr = requestAPIKey("tenant-b", GetAPIKeyHandler, http.MethodGet)
	if rr.Code != http.StatusOK {
		t.Fatalf("tenant B GET status = %d, want %d; body = %s", rr.Code, http.StatusOK, rr.Body.String())
	}
	var key Envelope[*models.APIKey, None]
	if err := json.Unmarshal(rr.Body.Bytes(), &key); err != nil {
		t.Fatalf("decode tenant B GET response: %v", err)
	}
	if key.Data.ID != "key-b" || key.Data.Status != models.APIKeyStatusActive {
		t.Fatalf("tenant B key = %+v, want active key-b", key.Data)
	}

	rr = requestAPIKey("tenant-a", RevokeAPIKeyHandler, http.MethodDelete)
	if rr.Code != http.StatusNotFound {
		t.Fatalf("tenant A DELETE status = %d, want %d; body = %s", rr.Code, http.StatusNotFound, rr.Body.String())
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &notFound); err != nil {
		t.Fatalf("decode tenant A DELETE response: %v", err)
	}
	if notFound.Error.Code != "api_key_not_found" {
		t.Fatalf("tenant A DELETE code = %q, want api_key_not_found", notFound.Error.Code)
	}

	rr = requestAPIKey("tenant-b", GetAPIKeyHandler, http.MethodGet)
	if rr.Code != http.StatusOK {
		t.Fatalf("tenant B GET after rejected DELETE status = %d, want %d; body = %s", rr.Code, http.StatusOK, rr.Body.String())
	}
	if err := json.Unmarshal(rr.Body.Bytes(), &key); err != nil {
		t.Fatalf("decode tenant B GET after rejected DELETE: %v", err)
	}
	if key.Data.ID != "key-b" || key.Data.Status != models.APIKeyStatusActive {
		t.Fatalf("tenant B key after rejected DELETE = %+v, want active key-b", key.Data)
	}
	if tenantBRevokeCalls != 0 {
		t.Fatalf("tenant B revoke calls = %d, want 0", tenantBRevokeCalls)
	}
}
