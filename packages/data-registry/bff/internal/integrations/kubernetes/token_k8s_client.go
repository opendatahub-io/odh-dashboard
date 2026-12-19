package kubernetes

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"

	helper "github.com/opendatahub-io/data-registry/bff/internal/helpers"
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
			Client:        clientset,
			DynamicClient: dynamicClient,
			Logger:        logger,
			// Token is retained for follow-up calls; do not log it.
			Token: NewBearerToken(token),
		},
		restConfig: cfg,
	}, nil
}

// NewServiceAccountKubernetesClient creates the deliberately separate in-cluster client used
// for trusted control-plane reads. Request handlers must continue to use GetClient for
// caller-authorized Project and ConfigMap operations.
func NewServiceAccountKubernetesClient(logger *slog.Logger) (KubernetesClientInterface, error) {
	cfg, err := rest.InClusterConfig()
	if err != nil {
		return nil, fmt.Errorf("failed to get in-cluster service-account configuration: %w", err)
	}
	clientset, err := kubernetes.NewForConfig(cfg)
	if err != nil {
		return nil, fmt.Errorf("failed to create service-account Kubernetes client: %w", err)
	}
	dynamicClient, err := dynamic.NewForConfig(cfg)
	if err != nil {
		return nil, fmt.Errorf("failed to create service-account dynamic client: %w", err)
	}
	return &TokenKubernetesClient{
		SharedClientLogic: SharedClientLogic{
			Client:        clientset,
			DynamicClient: dynamicClient,
			Logger:        logger,
		},
		restConfig: cfg,
	}, nil
}

// RESTConfig returns the rest.Config used to create this client.
// This allows downstream code to access the underlying configuration
// for creating additional clients (e.g., dynamic clients).
func (kc *TokenKubernetesClient) RESTConfig() *rest.Config { //nolint:unused
	return kc.restConfig
}

const (
	registryAPIGroup  = "dataregistry.opendatahub.io"
	registryResource  = "registries"
	registryAccessTTL = 30 * time.Second
)

// GetRegistryAccess asks whether the token can create, patch, and delete Data Registry
// resources in the selected project. Feast maps label, collection, table, and volume writes
// to this resource. Name and subresource stay empty. A denied verb is false; an API or
// evaluation failure is an error so the caller can retry instead of treating it as a denial.
func (kc *TokenKubernetesClient) GetRegistryAccess(ctx context.Context, namespace string) (RegistryAccess, error) {
	ctx, cancel := context.WithTimeout(ctx, registryAccessTTL)
	defer cancel()

	var access RegistryAccess
	checks := []struct {
		verb string
		set  func(bool)
	}{
		{verb: "create", set: func(allowed bool) { access.Create = allowed }},
		{verb: "patch", set: func(allowed bool) { access.Patch = allowed }},
		{verb: "delete", set: func(allowed bool) { access.Delete = allowed }},
	}
	for _, check := range checks {
		allowed, err := kc.reviewRegistryVerb(ctx, namespace, check.verb)
		if err != nil {
			return RegistryAccess{}, err
		}
		check.set(allowed)
	}
	return access, nil
}

func (kc *TokenKubernetesClient) reviewRegistryVerb(ctx context.Context, namespace, verb string) (bool, error) {
	sar := &authv1.SelfSubjectAccessReview{
		Spec: authv1.SelfSubjectAccessReviewSpec{
			ResourceAttributes: &authv1.ResourceAttributes{
				Group:     registryAPIGroup,
				Verb:      verb,
				Resource:  registryResource,
				Namespace: namespace,
			},
		},
	}

	resp, err := kc.Client.AuthorizationV1().SelfSubjectAccessReviews().Create(ctx, sar, metav1.CreateOptions{})
	if err != nil {
		kc.Logger.Error("registry access review failed", "namespace", namespace, "verb", verb, "error", err)
		return false, fmt.Errorf("registry access review failed for verb %q", verb)
	}
	if resp.Status.EvaluationError != "" && !resp.Status.Allowed {
		kc.Logger.Error("registry access review could not be completed", "namespace", namespace, "verb", verb)
		return false, fmt.Errorf("registry access review failed for verb %q", verb)
	}
	return resp.Status.Allowed, nil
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
	return kc.listNamespaces(ctx)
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
		if len(parts) == 2 && parts[0] != "" && parts[1] != "" {
			// Preserve the canonical namespace-qualified username so service accounts with
			// the same name in different namespaces remain distinguishable upstream.
			return username, nil
		}
		kc.Logger.Warn("malformed service account username", "username", username)
	}

	return username, nil
}
