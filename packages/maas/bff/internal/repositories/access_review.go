package repositories

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	authv1 "k8s.io/api/authorization/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
)

// AccessReviewRepositoryInterface defines the contract for access-review checks.
type AccessReviewRepositoryInterface interface {
	CheckAccess(ctx context.Context, group, resource, verb, namespace, name string) (bool, error)
}

// AccessReviewRepository performs Kubernetes SubjectAccessReview / SelfSubjectAccessReview checks.
type AccessReviewRepository struct {
	logger     *slog.Logger
	k8Factory  kubernetes.KubernetesClientFactory
	authMethod string
}

// NewAccessReviewRepository creates a new access-review repository.
func NewAccessReviewRepository(logger *slog.Logger, k8Factory kubernetes.KubernetesClientFactory, cfg config.EnvConfig) *AccessReviewRepository {
	return &AccessReviewRepository{
		logger:     logger,
		k8Factory:  k8Factory,
		authMethod: cfg.AuthMethod,
	}
}

// CheckAccess performs an access review for the caller identity stored in ctx.
// In internal mode it uses SubjectAccessReview with UserID/Groups (including system:authenticated);
// in user_token mode it uses SelfSubjectAccessReview with the caller token via the impersonated client.
func (r *AccessReviewRepository) CheckAccess(ctx context.Context, group, resource, verb, namespace, name string) (bool, error) {
	client, err := r.k8Factory.GetClient(ctx)
	if err != nil {
		return false, fmt.Errorf("failed to get Kubernetes client: %w", err)
	}

	if r.authMethod == config.AuthMethodInternal {
		// Internal mode: SAR with injected identity.
		// The identity is stored in ctx by InjectRequestIdentity middleware.
		// Extract it via type assertion; factory's GetClient already validated it exists.
		return r.checkSubjectAccess(ctx, client, group, resource, verb, namespace, name)
	}

	// user_token mode: SSAR via impersonated client.
	return r.checkSelfAccess(ctx, client, group, resource, verb, namespace, name)
}

func (r *AccessReviewRepository) checkSubjectAccess(ctx context.Context, client kubernetes.KubernetesClientInterface, group, resource, verb, namespace, name string) (bool, error) {
	identityVal := ctx.Value(constants.RequestIdentityKey)
	identity, _ := identityVal.(*kubernetes.RequestIdentity)
	if identity == nil || identity.UserID == "" {
		return false, fmt.Errorf("missing RequestIdentity for internal access review")
	}

	groups := withSystemAuthenticated(identity.Groups)

	sar := &authv1.SubjectAccessReview{
		Spec: authv1.SubjectAccessReviewSpec{
			User:   identity.UserID,
			Groups: groups,
			ResourceAttributes: &authv1.ResourceAttributes{
				Group:     group,
				Resource:  resource,
				Verb:      verb,
				Namespace: namespace,
				Name:      name,
			},
		},
	}

	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	resp, err := client.GetKubeClient().AuthorizationV1().SubjectAccessReviews().Create(ctx, sar, metav1.CreateOptions{})
	if err != nil {
		return false, fmt.Errorf("failed to perform access review: %w", err)
	}

	return resp.Status.Allowed, nil
}

func (r *AccessReviewRepository) checkSelfAccess(ctx context.Context, client kubernetes.KubernetesClientInterface, group, resource, verb, namespace, name string) (bool, error) {
	sar := &authv1.SelfSubjectAccessReview{
		Spec: authv1.SelfSubjectAccessReviewSpec{
			ResourceAttributes: &authv1.ResourceAttributes{
				Group:     group,
				Resource:  resource,
				Verb:      verb,
				Namespace: namespace,
				Name:      name,
			},
		},
	}

	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	resp, err := client.GetKubeClient().AuthorizationV1().SelfSubjectAccessReviews().Create(ctx, sar, metav1.CreateOptions{})
	if err != nil {
		return false, fmt.Errorf("failed to perform access review: %w", err)
	}

	return resp.Status.Allowed, nil
}

// withSystemAuthenticated returns a deduplicated copy of groups that includes system:authenticated.
func withSystemAuthenticated(groups []string) []string {
	seen := make(map[string]struct{}, len(groups)+1)
	out := make([]string, 0, len(groups)+1)
	for _, g := range groups {
		if _, ok := seen[g]; ok {
			continue
		}
		seen[g] = struct{}{}
		out = append(out, g)
	}
	if _, ok := seen["system:authenticated"]; !ok {
		out = append(out, "system:authenticated")
	}
	return out
}

