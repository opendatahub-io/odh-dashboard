package kubernetes

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/opendatahub-io/ai-safety/bff/internal/constants"
	helper "github.com/opendatahub-io/ai-safety/bff/internal/helpers"
	authnv1 "k8s.io/api/authentication/v1"
	authv1 "k8s.io/api/authorization/v1"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
)

type TokenKubernetesClient struct {
	SharedClientLogic
	restConfig *rest.Config
}

func (kc *TokenKubernetesClient) IsClusterAdmin(_ *RequestIdentity) (bool, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	// We cannot list ClusterRoleBindings here because this client is initialized with a user token,
	// which typically does not have permissions to read cluster-scoped RBAC resources.
	// Instead, we use a SelfSubjectAccessReview with wildcard '*' verb and resource,
	// which safely asks the Kubernetes API server: "Can I do everything?"
	// If the review returns allowed=true, it means the user has cluster-admin-equivalent permissions.
	sar := &authv1.SelfSubjectAccessReview{
		Spec: authv1.SelfSubjectAccessReviewSpec{
			ResourceAttributes: &authv1.ResourceAttributes{
				Verb:     "*",
				Resource: "*",
			},
		},
	}

	resp, err := kc.Client.AuthorizationV1().SelfSubjectAccessReviews().Create(ctx, sar, metav1.CreateOptions{})
	if err != nil {
		kc.Logger.Error("failed to perform cluster-admin SAR", "error", err)
		return false, fmt.Errorf("failed to verify cluster-admin permissions: %w", err)
	}

	if !resp.Status.Allowed {
		kc.Logger.Info("user is NOT cluster-admin")
		return false, nil
	}

	return true, nil
}

// NewTokenKubernetesClient creates a Kubernetes client using a user bearer token.
// This function is exported to allow downstream code to customize client creation
// by setting TokenClientFactory.NewTokenKubernetesClientFn.
func NewTokenKubernetesClient(token string, logger *slog.Logger) (KubernetesClientInterface, error) {
	baseConfig, err := helper.GetKubeconfig()
	if err != nil {
		logger.Error("failed to get kubeconfig", "error", err)
		return nil, fmt.Errorf("failed to get kubeconfig: %w", err)
	}

	// Start with an anonymous config to avoid preloaded auth
	cfg := rest.AnonymousClientConfig(baseConfig)
	cfg.BearerToken = token

	// Explicitly clear all other auth mechanisms
	cfg.BearerTokenFile = ""
	cfg.Username = ""
	cfg.Password = ""
	cfg.ExecProvider = nil
	cfg.AuthProvider = nil

	clientset, err := kubernetes.NewForConfig(cfg)
	if err != nil {
		logger.Error("failed to create token-based Kubernetes client", "error", err)
		return nil, fmt.Errorf("failed to create Kubernetes client: %w", err)
	}

	dynamicClient, err := dynamic.NewForConfig(cfg)
	if err != nil {
		logger.Error("failed to create token-based dynamic Kubernetes client", "error", err)
		return nil, fmt.Errorf("failed to create dynamic Kubernetes client: %w", err)
	}

	return &TokenKubernetesClient{
		SharedClientLogic: SharedClientLogic{
			Client: clientset,
			Logger: logger,
			// Token is retained for follow-up calls; do not log it.
			Token:         NewBearerToken(token),
			DynamicClient: dynamicClient,
		},
		restConfig: cfg,
	}, nil
}

// selfSubjectAccessReview performs a SelfSubjectAccessReview for the token user.
// RequestIdentity is unused because the token already represents the user identity.
func (kc *TokenKubernetesClient) selfSubjectAccessReview(ctx context.Context, verb, group, resource, namespace string) (bool, error) {
	sar := &authv1.SelfSubjectAccessReview{
		Spec: authv1.SelfSubjectAccessReviewSpec{
			ResourceAttributes: &authv1.ResourceAttributes{
				Verb:      verb,
				Group:     group,
				Resource:  resource,
				Namespace: namespace,
			},
		},
	}

	resp, err := kc.Client.AuthorizationV1().SelfSubjectAccessReviews().Create(ctx, sar, metav1.CreateOptions{})
	if err != nil {
		kc.Logger.Error("self-SAR failed", "namespace", namespace, "resource", resource, "error", err)
		return false, fmt.Errorf("failed to create SelfSubjectAccessReview: %w", err)
	}
	return resp.Status.Allowed, nil
}

// SelfSubjectAccessReview performs a generic access review for the
// caller's own identity (the client's bearer token): the standalone
// frontend's permission checks.
func (kc *TokenKubernetesClient) SelfSubjectAccessReview(ctx context.Context, _ *RequestIdentity, verb, group, resource, namespace, name string) (bool, error) {
	return kc.selfSubjectAccessReviewNamed(ctx, verb, group, resource, namespace, name)
}

// selfSubjectAccessReviewNamed performs a name-aware
// SelfSubjectAccessReview: the resource name makes the review match
// resourceNames-scoped grants (a user may get a specific resource without
// list access to the type).
func (kc *TokenKubernetesClient) selfSubjectAccessReviewNamed(ctx context.Context, verb, group, resource, namespace, name string) (bool, error) {
	sar := &authv1.SelfSubjectAccessReview{
		Spec: authv1.SelfSubjectAccessReviewSpec{
			ResourceAttributes: &authv1.ResourceAttributes{
				Verb:      verb,
				Group:     group,
				Resource:  resource,
				Namespace: namespace,
				Name:      name,
			},
		},
	}
	resp, err := kc.Client.AuthorizationV1().SelfSubjectAccessReviews().Create(ctx, sar, metav1.CreateOptions{})
	if err != nil {
		kc.Logger.Error("self-SAR failed", "namespace", namespace, "resource", resource, "name", name, "error", err)
		return false, fmt.Errorf("failed to create SelfSubjectAccessReview: %w", err)
	}
	return resp.Status.Allowed, nil
}

// CanGetConfigMap reports whether the token user may get the named
// ConfigMap — name-aware, so resourceNames-scoped grants pass.
// RequestIdentity is unused because the token already represents the user identity.
func (kc *TokenKubernetesClient) CanGetConfigMap(ctx context.Context, _ *RequestIdentity, namespace, name string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.selfSubjectAccessReviewNamed(ctx, "get", "", "configmaps", namespace, name)
}

// CanGetNemoGuardrails reports whether the token user may get the named
// NemoGuardrails resource — name-aware.
// RequestIdentity is unused because the token already represents the user identity.
func (kc *TokenKubernetesClient) CanGetNemoGuardrails(ctx context.Context, _ *RequestIdentity, namespace, name string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.selfSubjectAccessReviewNamed(ctx, "get", constants.NemoGuardrailsAPIGroup, constants.NemoGuardrailsPlural, namespace, name)
}

// CanListNemoGuardrails performs a SelfSubjectAccessReview for the token user
// against the NemoGuardrails resource in the namespace.
// RequestIdentity is unused because the token already represents the user identity.
func (kc *TokenKubernetesClient) CanListNemoGuardrails(ctx context.Context, _ *RequestIdentity, namespace string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.selfSubjectAccessReview(ctx, "list", constants.NemoGuardrailsAPIGroup, constants.NemoGuardrailsPlural, namespace)
}

// ValidateRequesterToken authenticates the caller's token by creating a
// SelfSubjectAccessReview with it: the apiserver rejects invalid
// credentials before evaluating the review, so any completed review
// (allowed or not) proves the token is authentic. The allow decision is
// irrelevant here — permission for the catalog is deliberately not
// required, only authentic identity.
func (kc *TokenKubernetesClient) ValidateRequesterToken(ctx context.Context, _ *RequestIdentity) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	_, err := kc.selfSubjectAccessReview(ctx, "list", "", "configmaps", "")
	if err != nil {
		return fmt.Errorf("requester token rejected: %w", err)
	}
	return nil
}

// CanListConfigMaps performs a SelfSubjectAccessReview for the token user
// against ConfigMaps in the namespace.
// RequestIdentity is unused because the token already represents the user identity.
func (kc *TokenKubernetesClient) CanListConfigMaps(ctx context.Context, _ *RequestIdentity, namespace string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.selfSubjectAccessReview(ctx, "list", "", "configmaps", namespace)
}

// CanCreateConfigMaps performs a SelfSubjectAccessReview for the token user
// against ConfigMap creation in the namespace.
// RequestIdentity is unused because the token already represents the user identity.
func (kc *TokenKubernetesClient) CanCreateConfigMaps(ctx context.Context, _ *RequestIdentity, namespace string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.selfSubjectAccessReview(ctx, "create", "", "configmaps", namespace)
}

// CanUpdateConfigMaps performs a SelfSubjectAccessReview for the token user
// against ConfigMap updates in the namespace.
// RequestIdentity is unused because the token already represents the user identity.
func (kc *TokenKubernetesClient) CanUpdateConfigMaps(ctx context.Context, _ *RequestIdentity, namespace, name string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.selfSubjectAccessReviewNamed(ctx, "update", "", "configmaps", namespace, name)
}

// CanDeleteConfigMaps performs a SelfSubjectAccessReview for the token user
// against ConfigMap deletions in the namespace.
// RequestIdentity is unused because the token already represents the user identity.
func (kc *TokenKubernetesClient) CanDeleteConfigMaps(ctx context.Context, _ *RequestIdentity, namespace, name string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.selfSubjectAccessReviewNamed(ctx, "delete", "", "configmaps", namespace, name)
}

// CanUpdateNemoGuardrails performs a SelfSubjectAccessReview for the token
// user against NemoGuardrails updates in the namespace.
// RequestIdentity is unused because the token already represents the user identity.
func (kc *TokenKubernetesClient) CanUpdateNemoGuardrails(ctx context.Context, _ *RequestIdentity, namespace, name string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.selfSubjectAccessReviewNamed(ctx, "update", constants.NemoGuardrailsAPIGroup, constants.NemoGuardrailsPlural, namespace, name)
}

// CanListInferenceServices performs a SelfSubjectAccessReview for the token
// user against KServe InferenceServices in the namespace.
// RequestIdentity is unused because the token already represents the user identity.
func (kc *TokenKubernetesClient) CanListInferenceServices(ctx context.Context, _ *RequestIdentity, namespace string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.selfSubjectAccessReview(ctx, "list", constants.KServeAPIGroup, constants.InferenceServicePlural, namespace)
}

// CanListLLMInferenceServices performs a SelfSubjectAccessReview for the token
// user against KServe LLMInferenceServices in the namespace.
// RequestIdentity is unused because the token already represents the user identity.
func (kc *TokenKubernetesClient) CanListLLMInferenceServices(ctx context.Context, _ *RequestIdentity, namespace string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.selfSubjectAccessReview(ctx, "list", constants.KServeAPIGroup, constants.LLMInferenceServicePlural, namespace)
}

// CanDeleteNemoGuardrails performs a SelfSubjectAccessReview for the token
// user against NemoGuardrails deletion in the namespace.
// RequestIdentity is unused because the token already represents the user identity.
func (kc *TokenKubernetesClient) CanDeleteNemoGuardrails(ctx context.Context, _ *RequestIdentity, namespace, name string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.selfSubjectAccessReviewNamed(ctx, "delete", constants.NemoGuardrailsAPIGroup, constants.NemoGuardrailsPlural, namespace, name)
}

// CanCreateNemoGuardrails performs a SelfSubjectAccessReview for the token
// user against NemoGuardrails creation in the namespace. Server creation
// attaches existing configurations and creates no ConfigMaps, so this is
// the only verb the creation path performs.
// RequestIdentity is unused because the token already represents the user identity.
func (kc *TokenKubernetesClient) CanCreateNemoGuardrails(ctx context.Context, _ *RequestIdentity, namespace string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.selfSubjectAccessReview(ctx, "create", constants.NemoGuardrailsAPIGroup, constants.NemoGuardrailsPlural, namespace)
}

// RESTConfig returns the rest.Config used to create this client.
// This allows downstream code to access the underlying configuration
// for creating additional clients (e.g., dynamic clients).
func (kc *TokenKubernetesClient) RESTConfig() *rest.Config { //nolint:unused
	return kc.restConfig
}

// RequestIdentity is unused because the token already represents the user identity.
func (kc *TokenKubernetesClient) CanListServicesInNamespace(ctx context.Context, _ *RequestIdentity, namespace string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	for _, verb := range []string{"get", "list"} {
		sar := &authv1.SelfSubjectAccessReview{
			Spec: authv1.SelfSubjectAccessReviewSpec{
				ResourceAttributes: &authv1.ResourceAttributes{
					Verb:      verb,
					Resource:  "services",
					Namespace: namespace,
				},
			},
		}

		resp, err := kc.Client.AuthorizationV1().SelfSubjectAccessReviews().Create(ctx, sar, metav1.CreateOptions{})
		if err != nil {
			kc.Logger.Error("self-SAR failed", "namespace", namespace, "verb", verb, "error", err)
			return false, err
		}

		if !resp.Status.Allowed {
			kc.Logger.Error("self-SAR denied", "namespace", namespace, "verb", verb)
			return false, nil
		}
	}

	return true, nil
}

// RequestIdentity is unused because the token already represents the user identity.
func (kc *TokenKubernetesClient) CanAccessServiceInNamespace(ctx context.Context, _ *RequestIdentity, namespace, serviceName string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	sar := &authv1.SelfSubjectAccessReview{
		Spec: authv1.SelfSubjectAccessReviewSpec{
			ResourceAttributes: &authv1.ResourceAttributes{
				Verb:      "get",
				Resource:  "services",
				Namespace: namespace,
				Name:      serviceName,
			},
		},
	}

	resp, err := kc.Client.AuthorizationV1().SelfSubjectAccessReviews().Create(ctx, sar, metav1.CreateOptions{})
	if err != nil {
		kc.Logger.Error("self-SAR failed", "service", serviceName, "namespace", namespace, "error", err)
		return false, err
	}
	if !resp.Status.Allowed {
		kc.Logger.Error("self-SAR denied", "service", serviceName, "namespace", namespace)
		return false, nil
	}

	return true, nil
}

// RequestIdentity is unused because the token already represents the user identity.
// This endpoint is used only on dev mode that is why is safe to ignore permissions errors
func (kc *TokenKubernetesClient) GetNamespaces(ctx context.Context, _ *RequestIdentity) ([]corev1.Namespace, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	nsList, err := kc.Client.CoreV1().Namespaces().List(ctx, metav1.ListOptions{})
	if err != nil {
		kc.Logger.Error("user is not allowed to list namespaces or failed to list namespaces")
		return []corev1.Namespace{}, fmt.Errorf("failed to list namespaces: %w", err)
	}

	return nsList.Items, nil
}

func (kc *TokenKubernetesClient) GetUser(_ *RequestIdentity) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	ssr := &authnv1.SelfSubjectReview{
		TypeMeta: metav1.TypeMeta{
			Kind:       "SelfSubjectReview",
			APIVersion: "authentication.k8s.io/v1",
		},
	}

	resp, err := kc.Client.AuthenticationV1().SelfSubjectReviews().Create(ctx, ssr, metav1.CreateOptions{})
	if err != nil {
		kc.Logger.Error("failed to get user identity from token", "error", err)
		return "", fmt.Errorf("failed to get user identity: %w", err)
	}

	username := resp.Status.UserInfo.Username
	if username == "" {
		kc.Logger.Error("user identity not found in token")
		return "", fmt.Errorf("no username found in token")
	}

	// If it's a service account, extract the SA name
	const saPrefix = "system:serviceaccount:"
	if strings.HasPrefix(username, saPrefix) {
		parts := strings.SplitN(strings.TrimPrefix(username, saPrefix), ":", 2)
		if len(parts) == 2 {
			return parts[1], nil // Return just the service account name
		}
		kc.Logger.Warn("malformed service account username", "username", username)
	}

	return username, nil
}
