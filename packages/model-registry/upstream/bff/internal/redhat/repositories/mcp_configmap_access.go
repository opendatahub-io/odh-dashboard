package repositories

import (
	"context"
	"errors"
	"fmt"
	"time"

	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	authv1 "k8s.io/api/authorization/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	authorizationv1 "k8s.io/client-go/kubernetes/typed/authorization/v1"
)

const mcpAccessReviewTimeout = 30 * time.Second

// McpConfigMapAccessChecker asks the cluster whether ConfigMaps may be created in a namespace.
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

func createConfigMapsIn(namespace string) *authv1.ResourceAttributes {
	return &authv1.ResourceAttributes{Verb: "create", Resource: "configmaps", Namespace: namespace}
}

// UserCanCreateConfigMaps asks about the given user. Use it when the client acts as the BFF
// service account, which sends the review on the user's behalf.
func (c *McpConfigMapAccessChecker) UserCanCreateConfigMaps(
	ctx context.Context,
	client k8s.KubernetesClientInterface,
	identity *k8s.RequestIdentity,
	namespace string,
) (bool, error) {
	if identity == nil || identity.UserID == "" {
		return false, errors.New("missing request identity")
	}
	authorization, err := c.authorizationClientFor(client)
	if err != nil {
		return false, err
	}
	ctx, cancel := context.WithTimeout(ctx, mcpAccessReviewTimeout)
	defer cancel()
	review, err := authorization.SubjectAccessReviews().Create(ctx, &authv1.SubjectAccessReview{
		Spec: authv1.SubjectAccessReviewSpec{
			User:               identity.UserID,
			Groups:             identity.Groups,
			ResourceAttributes: createConfigMapsIn(namespace),
		},
	}, metav1.CreateOptions{})
	if err != nil {
		return false, fmt.Errorf("failed to check ConfigMap access: %w", err)
	}
	return review.Status.Allowed, nil
}

// CallerCanCreateConfigMaps asks about the owner of the client's credentials. Use it when the
// client acts with the user's token.
func (c *McpConfigMapAccessChecker) CallerCanCreateConfigMaps(
	ctx context.Context,
	client k8s.KubernetesClientInterface,
	namespace string,
) (bool, error) {
	authorization, err := c.authorizationClientFor(client)
	if err != nil {
		return false, err
	}
	ctx, cancel := context.WithTimeout(ctx, mcpAccessReviewTimeout)
	defer cancel()
	review, err := authorization.SelfSubjectAccessReviews().Create(ctx, &authv1.SelfSubjectAccessReview{
		Spec: authv1.SelfSubjectAccessReviewSpec{ResourceAttributes: createConfigMapsIn(namespace)},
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

func (c StaticMcpConfigMapAccessChecker) UserCanCreateConfigMaps(context.Context, k8s.KubernetesClientInterface, *k8s.RequestIdentity, string) (bool, error) {
	return c.Allowed, nil
}

func (c StaticMcpConfigMapAccessChecker) CallerCanCreateConfigMaps(context.Context, k8s.KubernetesClientInterface, string) (bool, error) {
	return c.Allowed, nil
}
