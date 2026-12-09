package repositories

import (
	"context"
	"errors"
	"fmt"

	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	authv1 "k8s.io/api/authorization/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	authorizationv1 "k8s.io/client-go/kubernetes/typed/authorization/v1"
)

// McpConfigMapAccessChecker asks the cluster what may be done with ConfigMaps; the caller's context limits the time.
type McpConfigMapAccessChecker struct {
	// Overridable in tests.
	authorizationClientFor func(client k8s.KubernetesClientInterface) (authorizationv1.AuthorizationV1Interface, error)
}

func NewMcpConfigMapAccessChecker() *McpConfigMapAccessChecker {
	return &McpConfigMapAccessChecker{authorizationClientFor: buildAuthorizationClient}
}

func buildAuthorizationClient(client k8s.KubernetesClientInterface) (authorizationv1.AuthorizationV1Interface, error) {
	cfg, err := restConfigForClient(client)
	if err != nil {
		return nil, err
	}
	clientset, err := kubernetes.NewForConfig(cfg)
	if err != nil {
		return nil, fmt.Errorf("failed to create Kubernetes client: %w", err)
	}
	return clientset.AuthorizationV1(), nil
}

func configMapsIn(namespace, verb string) *authv1.ResourceAttributes {
	return &authv1.ResourceAttributes{Verb: verb, Resource: ConfigMapsResource, Namespace: namespace}
}

// UserCanVerbConfigMaps asks about the given user, for a client that acts as the BFF service account.
func (c *McpConfigMapAccessChecker) UserCanVerbConfigMaps(
	ctx context.Context,
	client k8s.KubernetesClientInterface,
	identity *k8s.RequestIdentity,
	namespace string,
	verb string,
) (bool, error) {
	if identity == nil || identity.UserID == "" {
		return false, errors.New("missing request identity")
	}
	authorization, err := c.authorizationClientFor(client)
	if err != nil {
		return false, err
	}
	review, err := authorization.SubjectAccessReviews().Create(ctx, &authv1.SubjectAccessReview{
		Spec: authv1.SubjectAccessReviewSpec{
			User:               identity.UserID,
			Groups:             identity.Groups,
			ResourceAttributes: configMapsIn(namespace, verb),
		},
	}, metav1.CreateOptions{})
	if err != nil {
		return false, fmt.Errorf("failed to check ConfigMap access: %w", err)
	}
	return review.Status.Allowed, nil
}

// CallerCanVerbConfigMaps asks about the owner of the client's credentials, for a client with the user's token.
func (c *McpConfigMapAccessChecker) CallerCanVerbConfigMaps(
	ctx context.Context,
	client k8s.KubernetesClientInterface,
	namespace string,
	verb string,
) (bool, error) {
	authorization, err := c.authorizationClientFor(client)
	if err != nil {
		return false, err
	}
	review, err := authorization.SelfSubjectAccessReviews().Create(ctx, &authv1.SelfSubjectAccessReview{
		Spec: authv1.SelfSubjectAccessReviewSpec{ResourceAttributes: configMapsIn(namespace, verb)},
	}, metav1.CreateOptions{})
	if err != nil {
		return false, fmt.Errorf("failed to check ConfigMap access: %w", err)
	}
	return review.Status.Allowed, nil
}

// StaticMcpConfigMapAccessChecker gives a fixed answer. Used in mock mode.
type StaticMcpConfigMapAccessChecker struct {
	Allowed bool
}

func (c StaticMcpConfigMapAccessChecker) UserCanVerbConfigMaps(context.Context, k8s.KubernetesClientInterface, *k8s.RequestIdentity, string, string) (bool, error) {
	return c.Allowed, nil
}

func (c StaticMcpConfigMapAccessChecker) CallerCanVerbConfigMaps(context.Context, k8s.KubernetesClientInterface, string, string) (bool, error) {
	return c.Allowed, nil
}
