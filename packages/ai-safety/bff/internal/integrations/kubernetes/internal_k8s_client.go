package kubernetes

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/opendatahub-io/ai-safety/bff/internal/constants"
	k8shelper "github.com/opendatahub-io/ai-safety/bff/internal/helpers"
	authv1 "k8s.io/api/authorization/v1"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
)

type InternalKubernetesClient struct {
	SharedClientLogic
}

// newInternalKubernetesClient creates a Kubernetes client
// using the credentials of the running backend to create a single instance of the client
// If running inside the cluster, it uses the pod's service account.
// If running locally (e.g. for development), it uses the current user's kubeconfig context.
func newInternalKubernetesClient(logger *slog.Logger) (KubernetesClientInterface, error) {
	// Get kubeconfig
	kubeconfig, err := k8shelper.GetKubeconfig()
	if err != nil {
		logger.Error("failed to get kubeconfig", "error", err)
		return nil, fmt.Errorf("failed to get kubeconfig: %w", err)
	}

	// Create client
	clientset, err := kubernetes.NewForConfig(kubeconfig)
	if err != nil {
		logger.Error("failed to create Kubernetes client", "error", err)
		return nil, fmt.Errorf("failed to create Kubernetes client: %w", err)
	}

	dynamicClient, err := dynamic.NewForConfig(kubeconfig)
	if err != nil {
		logger.Error("failed to create dynamic Kubernetes client", "error", err)
		return nil, fmt.Errorf("failed to create dynamic Kubernetes client: %w", err)
	}

	return &InternalKubernetesClient{
		SharedClientLogic: SharedClientLogic{
			Client:        clientset,
			Logger:        logger,
			Token:         NewBearerToken(kubeconfig.BearerToken),
			DynamicClient: dynamicClient,
		},
	}, nil
}

// subjectAccessReview performs a SubjectAccessReview for the request identity.
func (kc *InternalKubernetesClient) subjectAccessReview(ctx context.Context, identity *RequestIdentity, verb, group, resource, namespace string) (bool, error) {
	sar := &authv1.SubjectAccessReview{
		Spec: authv1.SubjectAccessReviewSpec{
			User:   identity.UserID,
			Groups: identity.Groups,
			ResourceAttributes: &authv1.ResourceAttributes{
				Verb:      verb,
				Group:     group,
				Resource:  resource,
				Namespace: namespace,
			},
		},
	}

	response, err := kc.Client.AuthorizationV1().SubjectAccessReviews().Create(ctx, sar, metav1.CreateOptions{})
	if err != nil {
		return false, fmt.Errorf("failed to create SubjectAccessReview: %w", err)
	}
	return response.Status.Allowed, nil
}

// subjectAccessReviewNamed performs a name-aware SubjectAccessReview: the
// resource name makes the review match resourceNames-scoped grants (a user
// may get a specific resource without list access to the type).
func (kc *InternalKubernetesClient) subjectAccessReviewNamed(ctx context.Context, identity *RequestIdentity, verb, group, resource, namespace, name string) (bool, error) {
	sar := &authv1.SubjectAccessReview{
		Spec: authv1.SubjectAccessReviewSpec{
			User:   identity.UserID,
			Groups: identity.Groups,
			ResourceAttributes: &authv1.ResourceAttributes{
				Verb:      verb,
				Group:     group,
				Resource:  resource,
				Namespace: namespace,
				Name:      name,
			},
		},
	}

	response, err := kc.Client.AuthorizationV1().SubjectAccessReviews().Create(ctx, sar, metav1.CreateOptions{})
	if err != nil {
		return false, fmt.Errorf("failed to create SubjectAccessReview: %w", err)
	}
	return response.Status.Allowed, nil
}

// SelfSubjectAccessReview performs a generic access review for the
// request identity through a SubjectAccessReview: the standalone
// frontend's permission checks in the local-development internal mode
// (in that mode the review evaluates the identity the request carries,
// using the backend's credentials).
func (kc *InternalKubernetesClient) SelfSubjectAccessReview(ctx context.Context, identity *RequestIdentity, verb, group, resource, namespace, name string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.subjectAccessReviewNamed(ctx, identity, verb, group, resource, namespace, name)
}

// CanGetConfigMap reports whether the request identity may get the named
// ConfigMap — name-aware, so resourceNames-scoped grants pass.
func (kc *InternalKubernetesClient) CanGetConfigMap(ctx context.Context, identity *RequestIdentity, namespace, name string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.subjectAccessReviewNamed(ctx, identity, "get", "", "configmaps", namespace, name)
}

// CanGetNemoGuardrails reports whether the request identity may get the
// named NemoGuardrails resource — name-aware.
func (kc *InternalKubernetesClient) CanGetNemoGuardrails(ctx context.Context, identity *RequestIdentity, namespace, name string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.subjectAccessReviewNamed(ctx, identity, "get", constants.NemoGuardrailsAPIGroup, constants.NemoGuardrailsPlural, namespace, name)
}

// CanListNemoGuardrails performs a SubjectAccessReview for the request identity
// against the NemoGuardrails resource in the namespace.
func (kc *InternalKubernetesClient) CanListNemoGuardrails(ctx context.Context, identity *RequestIdentity, namespace string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.subjectAccessReview(ctx, identity, "list", constants.NemoGuardrailsAPIGroup, constants.NemoGuardrailsPlural, namespace)
}

// ValidateRequesterToken is a no-op in internal authentication mode: the
// identity comes from the kubeflow-userid header and carries no token to
// verify. Internal mode is a development configuration; the deployed
// user_token mode verifies the caller's token before BFF-credential reads.
func (kc *InternalKubernetesClient) ValidateRequesterToken(_ context.Context, _ *RequestIdentity) error {
	return nil
}

// CanListConfigMaps performs a SubjectAccessReview for the request identity
// against ConfigMaps in the namespace.
func (kc *InternalKubernetesClient) CanListConfigMaps(ctx context.Context, identity *RequestIdentity, namespace string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.subjectAccessReview(ctx, identity, "list", "", "configmaps", namespace)
}

// CanCreateConfigMaps performs a SubjectAccessReview for the request identity
// against ConfigMap creation in the namespace.
func (kc *InternalKubernetesClient) CanCreateConfigMaps(ctx context.Context, identity *RequestIdentity, namespace string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.subjectAccessReview(ctx, identity, "create", "", "configmaps", namespace)
}

// CanUpdateConfigMaps performs a SubjectAccessReview for the request identity
// against ConfigMap updates in the namespace.
func (kc *InternalKubernetesClient) CanUpdateConfigMaps(ctx context.Context, identity *RequestIdentity, namespace, name string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.subjectAccessReviewNamed(ctx, identity, "update", "", "configmaps", namespace, name)
}

// CanDeleteConfigMaps performs a SubjectAccessReview for the request identity
// against ConfigMap deletions in the namespace.
func (kc *InternalKubernetesClient) CanDeleteConfigMaps(ctx context.Context, identity *RequestIdentity, namespace, name string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.subjectAccessReviewNamed(ctx, identity, "delete", "", "configmaps", namespace, name)
}

// CanUpdateNemoGuardrails performs a SubjectAccessReview for the request
// identity against NemoGuardrails updates in the namespace.
func (kc *InternalKubernetesClient) CanUpdateNemoGuardrails(ctx context.Context, identity *RequestIdentity, namespace, name string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.subjectAccessReviewNamed(ctx, identity, "update", constants.NemoGuardrailsAPIGroup, constants.NemoGuardrailsPlural, namespace, name)
}

// CanListInferenceServices performs a SubjectAccessReview for the request
// identity against KServe InferenceServices in the namespace.
func (kc *InternalKubernetesClient) CanListInferenceServices(ctx context.Context, identity *RequestIdentity, namespace string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.subjectAccessReview(ctx, identity, "list", constants.KServeAPIGroup, constants.InferenceServicePlural, namespace)
}

// CanListLLMInferenceServices performs a SubjectAccessReview for the request
// identity against KServe LLMInferenceServices in the namespace.
func (kc *InternalKubernetesClient) CanListLLMInferenceServices(ctx context.Context, identity *RequestIdentity, namespace string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.subjectAccessReview(ctx, identity, "list", constants.KServeAPIGroup, constants.LLMInferenceServicePlural, namespace)
}

// CanDeleteNemoGuardrails performs a SubjectAccessReview for the request
// identity against NemoGuardrails deletion in the namespace.
func (kc *InternalKubernetesClient) CanDeleteNemoGuardrails(ctx context.Context, identity *RequestIdentity, namespace, name string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.subjectAccessReviewNamed(ctx, identity, "delete", constants.NemoGuardrailsAPIGroup, constants.NemoGuardrailsPlural, namespace, name)
}

// CanCreateNemoGuardrails performs a SubjectAccessReview for the request
// identity against NemoGuardrails creation in the namespace. Server
// creation attaches existing configurations and creates no ConfigMaps, so
// this is the only verb the creation path performs.
func (kc *InternalKubernetesClient) CanCreateNemoGuardrails(ctx context.Context, identity *RequestIdentity, namespace string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	return kc.subjectAccessReview(ctx, identity, "create", constants.NemoGuardrailsAPIGroup, constants.NemoGuardrailsPlural, namespace)
}

// Removed service discovery and service-level access checks for starter template.

func (kc *InternalKubernetesClient) GetNamespaces(ctx context.Context, identity *RequestIdentity) ([]corev1.Namespace, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	// Optimization 1: Early exit for cluster admins
	// Check if user is cluster-admin first to avoid individual SAR checks
	isAdmin, err := kc.IsClusterAdmin(identity)
	if err != nil {
		kc.Logger.Warn("failed to check cluster admin status", "user", identity.UserID, "error", err)
		// Continue with individual checks if cluster admin check fails
	} else if isAdmin {
		namespaceList, err := kc.Client.CoreV1().Namespaces().List(ctx, metav1.ListOptions{})
		if err != nil {
			return nil, fmt.Errorf("failed to list namespaces: %w", err)
		}
		return namespaceList.Items, nil
	}

	// List namespaces
	namespaceList, err := kc.Client.CoreV1().Namespaces().List(ctx, metav1.ListOptions{})
	if err != nil {
		return nil, fmt.Errorf("failed to list namespaces: %w", err)
	}

	// Optimization 2: Worker pool for parallel SAR processing
	// Use a fixed number of workers to process namespace checks, providing better resource control
	const numWorkers = 10 // Fixed number of workers to avoid resource overhead

	type sarJob struct {
		namespace corev1.Namespace
	}

	type sarResult struct {
		namespace corev1.Namespace
		allowed   bool
		err       error
	}

	// Create job and result channels
	jobs := make(chan sarJob, len(namespaceList.Items))
	results := make(chan sarResult, len(namespaceList.Items))

	// Start worker pool
	for w := 0; w < numWorkers; w++ {
		go func() {
			for {
				select {
				case <-ctx.Done():
					// Respect context cancellation
					return
				case job, ok := <-jobs:
					if !ok {
						// Jobs channel closed, exit worker
						return
					}

					// Perform SAR check
					sar := &authv1.SubjectAccessReview{
						Spec: authv1.SubjectAccessReviewSpec{
							User:   identity.UserID,
							Groups: identity.Groups,
							ResourceAttributes: &authv1.ResourceAttributes{
								Verb:      "get",
								Resource:  "namespaces",
								Namespace: job.namespace.Name,
							},
						},
					}

					response, err := kc.Client.AuthorizationV1().SubjectAccessReviews().Create(ctx, sar, metav1.CreateOptions{})

					select {
					case <-ctx.Done():
						// Context cancelled, exit worker
						return
					case results <- sarResult{
						namespace: job.namespace,
						allowed:   err == nil && response.Status.Allowed,
						err:       err,
					}:
						// Result sent successfully
					}
				}
			}
		}()
	}

	// Send jobs to workers
	go func() {
		defer close(jobs)
		for _, ns := range namespaceList.Items {
			select {
			case <-ctx.Done():
				// Context cancelled, stop sending jobs
				return
			case jobs <- sarJob{namespace: ns}:
				// Job sent successfully
			}
		}
	}()

	// Collect results
	var allowed []corev1.Namespace
	errorCount := 0
	processed := 0

	for processed < len(namespaceList.Items) {
		select {
		case <-ctx.Done():
			// Context cancelled, return what we have so far
			kc.Logger.Warn("context cancelled during namespace access checks",
				"user", identity.UserID,
				"processed", processed,
				"total", len(namespaceList.Items))
			return allowed, ctx.Err()
		case result := <-results:
			processed++
			if result.err != nil {
				kc.Logger.Error("failed SAR for namespace", "namespace", result.namespace.Name, "error", result.err)
				errorCount++
				continue
			}
			if result.allowed {
				allowed = append(allowed, result.namespace)
			}
		}
	}

	kc.Logger.Debug("namespace access check completed",
		"user", identity.UserID,
		"total_namespaces", len(namespaceList.Items),
		"accessible_namespaces", len(allowed),
		"errors", errorCount)

	return allowed, nil
}

func (kc *InternalKubernetesClient) IsClusterAdmin(identity *RequestIdentity) (bool, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	crbList, err := kc.Client.RbacV1().ClusterRoleBindings().List(ctx, metav1.ListOptions{})
	if err != nil {
		kc.Logger.Error("failed to list ClusterRoleBindings", "error", err)
		return false, fmt.Errorf("failed to list ClusterRoleBindings: %w", err)
	}

	for _, crb := range crbList.Items {
		if crb.RoleRef.Kind != "ClusterRole" || crb.RoleRef.Name != "cluster-admin" {
			continue
		}
		for _, subject := range crb.Subjects {
			if subject.Kind == "User" && subject.Name == identity.UserID {
				return true, nil
			}
		}
	}

	kc.Logger.Info("user is not cluster-admin", "user", identity.UserID)
	return false, nil
}

func (kc *InternalKubernetesClient) GetUser(identity *RequestIdentity) (string, error) {
	// On internal client, we can use the identity from request directly
	return identity.UserID, nil
}
