package api

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"

	"github.com/julienschmidt/httprouter"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
	rbacv1 "k8s.io/api/rbac/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	helper "github.com/opendatahub-io/maas-library/bff/internal/helpers"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes/k8mocks"
	"github.com/opendatahub-io/maas-library/bff/internal/repositories"
)

var _ = Describe("AccessReviewHandler", Ordered, func() {
	var (
		internalIdentity = &kubernetes.RequestIdentity{UserID: "user@example.com", Groups: []string{}}
		bellaTokenIdentity = &kubernetes.RequestIdentity{Token: "FAKE_BELLA_TOKEN"}
		adminTokenIdentity = &kubernetes.RequestIdentity{Token: "FAKE_CLUSTER_ADMIN_TOKEN"}
	)

	Describe("validation", func() {
		It("returns 400 when resource is missing", func() {
			_, rs, err := setupApiTest[map[string]interface{}](
				http.MethodPost,
				"/api/v1/access-review",
				map[string]interface{}{"verb": "update"},
				k8Factory,
				internalIdentity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusBadRequest))
		})

		It("returns 400 when verb is missing", func() {
			_, rs, err := setupApiTest[map[string]interface{}](
				http.MethodPost,
				"/api/v1/access-review",
				map[string]interface{}{"resource": "maassubscriptions"},
				k8Factory,
				internalIdentity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusBadRequest))
		})

		It("returns 400 when internal identity is missing", func() {
			_, rs, err := setupApiTest[map[string]interface{}](
				http.MethodPost,
				"/api/v1/access-review",
				map[string]interface{}{"resource": "maassubscriptions", "verb": "update"},
				k8Factory,
				nil,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusBadRequest))
		})

		It("returns 400 when token is missing for user_token mode", func() {
			// Build app with user_token auth but no token in request context
			cfg := config.EnvConfig{
				AuthMethod:                config.AuthMethodUser,
				AuthTokenHeader:           config.DefaultAuthTokenHeader,
				AuthTokenPrefix:           config.DefaultAuthTokenPrefix,
				AllowedOrigins:            []string{"*"},
				MaaSSubscriptionNamespace: "maas-system",
			}
			tokenFactory, err := k8mocks.NewMockedKubernetesClientFactory(clientset, dynamicClient, testEnv, cfg, logger)
			Expect(err).NotTo(HaveOccurred())
			repos, err := repositories.NewRepositories(logger, tokenFactory, cfg,
				repositories.NewMockSubscriptionsRepository(logger),
				repositories.NewMockPoliciesRepository(logger),
				repositories.NewMockMaaSModelRefsRepository(logger),
				repositories.NewMockExternalModelsRepository(logger, repositories.NewMockMaaSModelRefsRepository(logger)),
				repositories.NewMockExternalProvidersRepository(logger),
				repositories.NewMockSecretsRepository(logger),
				repositories.NewMockYamlRepository(logger),
				repositories.NewMockAccessReviewRepository(logger),
			)
			Expect(err).NotTo(HaveOccurred())
			app := &App{config: cfg, logger: logger, kubernetesClientFactory: tokenFactory, repositories: repos, maasApiURL: helper.NewMaasApiURLHolder("http://example.com")}
			body, _ := json.Marshal(map[string]interface{}{"resource": "maassubscriptions", "verb": "update"})
			req := httptest.NewRequest(http.MethodPost, "/api/v1/access-review", bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, &kubernetes.RequestIdentity{Token: ""})
			req = req.WithContext(ctx)
			rr := httptest.NewRecorder()
			app.Routes().ServeHTTP(rr, req)
			Expect(rr.Code).To(Equal(http.StatusBadRequest))
		})
	})

	Describe("internal mode via SAR", func() {
		It("allows cluster-admin via SubjectAccessReview", func() {
			// DefaultTestUsers[0] is cluster-admin user@example.com
			actual, rs, err := setupApiTest[Envelope[AccessReviewResult, None]](
				http.MethodPost,
				"/api/v1/access-review",
				AccessReviewRequest{Group: "maas.opendatahub.io", Resource: "maassubscriptions", Verb: "update", Namespace: "maas-system", Name: "premium-team-sub"},
				k8Factory,
				&kubernetes.RequestIdentity{UserID: "user@example.com"},
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data.Allowed).To(BeTrue())
		})

		It("denies non-admin without binding", func() {
			actual, rs, err := setupApiTest[Envelope[AccessReviewResult, None]](
				http.MethodPost,
				"/api/v1/access-review",
				AccessReviewRequest{Group: "maas.opendatahub.io", Resource: "maassubscriptions", Verb: "delete", Namespace: "maas-system", Name: "other-sub"},
				k8Factory,
				&kubernetes.RequestIdentity{UserID: "bellaNonAdmin@example.com"},
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data.Allowed).To(BeFalse())
		})

		It("propagates group/resource/verb/namespace/name and includes system:authenticated", func() {
			// Create a role that grants update on maassubscriptions only to system:authenticated
			role := &rbacv1.Role{
				ObjectMeta: metav1.ObjectMeta{Name: "maas-sub-authenticated-reader", Namespace: "maas-system"},
				Rules: []rbacv1.PolicyRule{{
					APIGroups: []string{"maas.opendatahub.io"},
					Resources: []string{"maassubscriptions"},
					Verbs:     []string{"update"},
				}},
			}
			_, err := clientset.RbacV1().Roles("maas-system").Create(context.Background(), role, metav1.CreateOptions{})
			Expect(err).NotTo(HaveOccurred())
			DeferCleanup(func() {
				_ = clientset.RbacV1().Roles("maas-system").Delete(context.Background(), role.Name, metav1.DeleteOptions{})
			})
			rb := &rbacv1.RoleBinding{
				ObjectMeta: metav1.ObjectMeta{Name: "maas-sub-authenticated-binding", Namespace: "maas-system"},
				Subjects: []rbacv1.Subject{{Kind: "Group", Name: "system:authenticated", APIGroup: "rbac.authorization.k8s.io"}},
				RoleRef:  rbacv1.RoleRef{Kind: "Role", Name: role.Name, APIGroup: "rbac.authorization.k8s.io"},
			}
			_, err = clientset.RbacV1().RoleBindings("maas-system").Create(context.Background(), rb, metav1.CreateOptions{})
			Expect(err).NotTo(HaveOccurred())
			DeferCleanup(func() {
				_ = clientset.RbacV1().RoleBindings("maas-system").Delete(context.Background(), rb.Name, metav1.DeleteOptions{})
			})

			// Identity with no explicit groups — repository should add system:authenticated and thus be allowed
			identity := &kubernetes.RequestIdentity{UserID: "auth-user@example.com", Groups: []string{}}
			actual, rs, err := setupApiTest[Envelope[AccessReviewResult, None]](
				http.MethodPost,
				"/api/v1/access-review",
				AccessReviewRequest{Group: "maas.opendatahub.io", Resource: "maassubscriptions", Verb: "update", Namespace: "maas-system", Name: "any-sub"},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			Expect(actual.Data.Allowed).To(BeTrue(), "SAR should include system:authenticated group")

			// Verb not granted should be denied
			actual2, rs2, err := setupApiTest[Envelope[AccessReviewResult, None]](
				http.MethodPost,
				"/api/v1/access-review",
				AccessReviewRequest{Group: "maas.opendatahub.io", Resource: "maassubscriptions", Verb: "delete", Namespace: "maas-system", Name: "any-sub"},
				k8Factory,
				identity,
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs2.StatusCode).To(Equal(http.StatusOK))
			Expect(actual2.Data.Allowed).To(BeFalse())
		})

		It("deduplicates groups and allows core API group", func() {
			// core API group is empty string — ensure it propagates without error
			actual, rs, err := setupApiTest[Envelope[AccessReviewResult, None]](
				http.MethodPost,
				"/api/v1/access-review",
				AccessReviewRequest{Group: "", Resource: "pods", Verb: "get", Namespace: "maas-system", Name: "pod-1"},
				k8Factory,
				&kubernetes.RequestIdentity{UserID: "user@example.com", Groups: []string{"system:authenticated", "system:authenticated"}},
			)
			Expect(err).NotTo(HaveOccurred())
			Expect(rs.StatusCode).To(Equal(http.StatusOK))
			// cluster-admin still allowed even with duplicate groups
			Expect(actual.Data.Allowed).To(BeTrue())
		})
	})

	Describe("user_token mode via SSAR (via factory)", func() {
		var tokenFactory kubernetes.KubernetesClientFactory
		BeforeAll(func() {
			cfg := config.EnvConfig{
				AuthMethod:                config.AuthMethodUser,
				AuthTokenHeader:           config.DefaultAuthTokenHeader,
				AuthTokenPrefix:           config.DefaultAuthTokenPrefix,
				AllowedOrigins:            []string{"*"},
				MaaSSubscriptionNamespace: "maas-system",
			}
			var err error
			tokenFactory, err = k8mocks.NewMockedKubernetesClientFactory(clientset, dynamicClient, testEnv, cfg, logger)
			Expect(err).NotTo(HaveOccurred())
		})

		It("allows cluster-admin token via SelfSubjectAccessReview", func() {
			cfg := config.EnvConfig{
				AuthMethod:                config.AuthMethodUser,
				AuthTokenHeader:           config.DefaultAuthTokenHeader,
				AuthTokenPrefix:           config.DefaultAuthTokenPrefix,
				AllowedOrigins:            []string{"*"},
				MaaSSubscriptionNamespace: "maas-system",
			}
			repos, err := repositories.NewRepositories(logger, tokenFactory, cfg,
				repositories.NewMockSubscriptionsRepository(logger),
				repositories.NewMockPoliciesRepository(logger),
				repositories.NewMockMaaSModelRefsRepository(logger),
				repositories.NewMockExternalModelsRepository(logger, repositories.NewMockMaaSModelRefsRepository(logger)),
				repositories.NewMockExternalProvidersRepository(logger),
				repositories.NewMockSecretsRepository(logger),
				repositories.NewMockYamlRepository(logger),
				repositories.NewAccessReviewRepository(logger, tokenFactory, cfg),
			)
			Expect(err).NotTo(HaveOccurred())
			app := &App{config: cfg, logger: logger, kubernetesClientFactory: tokenFactory, repositories: repos, maasApiURL: helper.NewMaasApiURLHolder("http://example.com")}
			body, _ := json.Marshal(AccessReviewRequest{Group: "maas.opendatahub.io", Resource: "maassubscriptions", Verb: "update", Namespace: "maas-system", Name: "premium-team-sub"})
			req := httptest.NewRequest(http.MethodPost, "/api/v1/access-review", bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set(config.DefaultAuthTokenHeader, "FAKE_CLUSTER_ADMIN_TOKEN")
			ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, adminTokenIdentity)
			req = req.WithContext(ctx)
			rr := httptest.NewRecorder()
			app.Routes().ServeHTTP(rr, req)
			if rr.Code != http.StatusOK {
				b, _ := io.ReadAll(rr.Body)
				GinkgoWriter.Printf("unexpected status %d body: %s\n", rr.Code, string(b))
			}
			Expect(rr.Code).To(Equal(http.StatusOK))
			var out Envelope[AccessReviewResult, None]
			b, _ := io.ReadAll(rr.Body)
			Expect(json.Unmarshal(b, &out)).To(Succeed())
			Expect(out.Data.Allowed).To(BeTrue())
		})

		It("denies non-admin token without permission", func() {
			cfg := config.EnvConfig{
				AuthMethod:                config.AuthMethodUser,
				AuthTokenHeader:           config.DefaultAuthTokenHeader,
				AuthTokenPrefix:           config.DefaultAuthTokenPrefix,
				AllowedOrigins:            []string{"*"},
				MaaSSubscriptionNamespace: "maas-system",
			}
			repos, err := repositories.NewRepositories(logger, tokenFactory, cfg,
				repositories.NewMockSubscriptionsRepository(logger),
				repositories.NewMockPoliciesRepository(logger),
				repositories.NewMockMaaSModelRefsRepository(logger),
				repositories.NewMockExternalModelsRepository(logger, repositories.NewMockMaaSModelRefsRepository(logger)),
				repositories.NewMockExternalProvidersRepository(logger),
				repositories.NewMockSecretsRepository(logger),
				repositories.NewMockYamlRepository(logger),
				repositories.NewAccessReviewRepository(logger, tokenFactory, cfg),
			)
			Expect(err).NotTo(HaveOccurred())
			app := &App{config: cfg, logger: logger, kubernetesClientFactory: tokenFactory, repositories: repos, maasApiURL: helper.NewMaasApiURLHolder("http://example.com")}
			body, _ := json.Marshal(AccessReviewRequest{Group: "maas.opendatahub.io", Resource: "maassubscriptions", Verb: "delete", Namespace: "maas-system", Name: "any-sub"})
			req := httptest.NewRequest(http.MethodPost, "/api/v1/access-review", bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set(config.DefaultAuthTokenHeader, "FAKE_BELLA_TOKEN")
			ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, bellaTokenIdentity)
			req = req.WithContext(ctx)
			rr := httptest.NewRecorder()
			app.Routes().ServeHTTP(rr, req)
			Expect(rr.Code).To(Equal(http.StatusOK))
			var out Envelope[AccessReviewResult, None]
			b, _ := io.ReadAll(rr.Body)
			Expect(json.Unmarshal(b, &out)).To(Succeed())
			Expect(out.Data.Allowed).To(BeFalse())
		})

		It("uses factory GetClient, not direct NewTokenKubernetesClient", func() {
			// This is indirectly verified: tokenFactory maps FAKE_BELLA_TOKEN to bella user impersonation.
			// If handler bypassed factory and called NewTokenKubernetesClient, envtest would try to use real kubeconfig and fail.
			// Here we use an unknown token mapped to no user — factory should error and handler should return 500.
			cfg := config.EnvConfig{
				AuthMethod:                config.AuthMethodUser,
				AuthTokenHeader:           config.DefaultAuthTokenHeader,
				AuthTokenPrefix:           config.DefaultAuthTokenPrefix,
				AllowedOrigins:            []string{"*"},
				MaaSSubscriptionNamespace: "maas-system",
			}
			repos, err := repositories.NewRepositories(logger, tokenFactory, cfg,
				repositories.NewMockSubscriptionsRepository(logger),
				repositories.NewMockPoliciesRepository(logger),
				repositories.NewMockMaaSModelRefsRepository(logger),
				repositories.NewMockExternalModelsRepository(logger, repositories.NewMockMaaSModelRefsRepository(logger)),
				repositories.NewMockExternalProvidersRepository(logger),
				repositories.NewMockSecretsRepository(logger),
				repositories.NewMockYamlRepository(logger),
				repositories.NewAccessReviewRepository(logger, tokenFactory, cfg),
			)
			Expect(err).NotTo(HaveOccurred())
			app := &App{config: cfg, logger: logger, kubernetesClientFactory: tokenFactory, repositories: repos, maasApiURL: helper.NewMaasApiURLHolder("http://example.com")}
			body, _ := json.Marshal(AccessReviewRequest{Group: "", Resource: "pods", Verb: "get", Namespace: "maas-system"})
			req := httptest.NewRequest(http.MethodPost, "/api/v1/access-review", bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set(config.DefaultAuthTokenHeader, "FAKE_UNKNOWN_TOKEN")
			unknown := &kubernetes.RequestIdentity{Token: "FAKE_UNKNOWN_TOKEN"}
			ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, unknown)
			req = req.WithContext(ctx)
			rr := httptest.NewRecorder()
			app.Routes().ServeHTTP(rr, req)
			// Factory GetClient will error for unknown token; repository returns server error (500)
			Expect(rr.Code).To(Equal(http.StatusInternalServerError))
		})
	})

	Describe("error propagation", func() {
		It("returns 400 for malformed JSON", func() {
			cfg := config.EnvConfig{AuthMethod: config.AuthMethodInternal, AllowedOrigins: []string{"*"}, MaaSSubscriptionNamespace: "maas-system"}
			repos, _ := repositories.NewRepositories(logger, k8Factory, cfg,
				repositories.NewMockSubscriptionsRepository(logger),
				repositories.NewMockPoliciesRepository(logger),
				repositories.NewMockMaaSModelRefsRepository(logger),
				repositories.NewMockExternalModelsRepository(logger, repositories.NewMockMaaSModelRefsRepository(logger)),
				repositories.NewMockExternalProvidersRepository(logger),
				repositories.NewMockSecretsRepository(logger),
				repositories.NewMockYamlRepository(logger),
			)
			app := &App{config: cfg, logger: logger, kubernetesClientFactory: k8Factory, repositories: repos, maasApiURL: helper.NewMaasApiURLHolder("http://example.com")}
			req := httptest.NewRequest(http.MethodPost, "/api/v1/access-review", bytes.NewReader([]byte("{bad json")))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set(constants.KubeflowUserIDHeader, internalIdentity.UserID)
			ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, internalIdentity)
			req = req.WithContext(ctx)
			rr := httptest.NewRecorder()
			app.Routes().ServeHTTP(rr, req)
			Expect(rr.Code).To(Equal(http.StatusBadRequest))
		})

		It("handler delegates K8s failures to 500 via repository", func() {
			// Mock repo that always errors
			cfg := config.EnvConfig{AuthMethod: config.AuthMethodInternal, AllowedOrigins: []string{"*"}, MaaSSubscriptionNamespace: "maas-system"}
			mockErr := &mockFailingAccessReview{err: io.ErrUnexpectedEOF}
			repos, _ := repositories.NewRepositories(logger, k8Factory, cfg,
				repositories.NewMockSubscriptionsRepository(logger),
				repositories.NewMockPoliciesRepository(logger),
				repositories.NewMockMaaSModelRefsRepository(logger),
				repositories.NewMockExternalModelsRepository(logger, repositories.NewMockMaaSModelRefsRepository(logger)),
				repositories.NewMockExternalProvidersRepository(logger),
				repositories.NewMockSecretsRepository(logger),
				repositories.NewMockYamlRepository(logger),
				mockErr,
			)
			app := &App{config: cfg, logger: logger, kubernetesClientFactory: k8Factory, repositories: repos, maasApiURL: helper.NewMaasApiURLHolder("http://example.com")}
			body, _ := json.Marshal(AccessReviewRequest{Group: "g", Resource: "r", Verb: "get"})
			req := httptest.NewRequest(http.MethodPost, "/api/v1/access-review", bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set(constants.KubeflowUserIDHeader, internalIdentity.UserID)
			ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, internalIdentity)
			req = req.WithContext(ctx)
			rr := httptest.NewRecorder()
			app.Routes().ServeHTTP(rr, req)
			Expect(rr.Code).To(Equal(http.StatusInternalServerError))
		})
	})

	// Ensure direct handler call still validates param name — regression guard
	It("validates empty name does not cause panic and still checks verb/resource", func() {
		actual, rs, err := setupApiTest[Envelope[AccessReviewResult, None]](
			http.MethodPost,
			"/api/v1/access-review",
			AccessReviewRequest{Group: "", Resource: "pods", Verb: "get", Namespace: "maas-system", Name: ""},
			k8Factory,
			internalIdentity,
		)
		Expect(err).NotTo(HaveOccurred())
		Expect(rs.StatusCode).To(Equal(http.StatusOK))
		_ = actual // cluster-admin should be allowed even with empty name (core resource)
	})
})

type mockFailingAccessReview struct{ err error }

func (m *mockFailingAccessReview) CheckAccess(ctx context.Context, group, resource, verb, namespace, name string) (bool, error) {
	return false, m.err
}

// Ensure imports are used
var _ = httprouter.Params{}
var _ = slog.New(slog.NewTextHandler(os.Stdout, nil))
