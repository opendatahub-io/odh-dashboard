package kubernetes

import (
	"context"

	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

const ComponentLabelValue = "mod-arch"

// KubernetesClientInterface exposes the surface needed by the ai-safety BFF.
type KubernetesClientInterface interface {
	GetNamespaces(ctx context.Context, identity *RequestIdentity) ([]corev1.Namespace, error)
	IsClusterAdmin(identity *RequestIdentity) (bool, error)
	GetUser(identity *RequestIdentity) (string, error)

	// ListConfigMapsByLabel lists ConfigMaps in the namespace matching the label selector.
	ListConfigMapsByLabel(ctx context.Context, namespace string, labelSelector string) ([]corev1.ConfigMap, error)
	// GetConfigMap returns a single ConfigMap.
	GetConfigMap(ctx context.Context, namespace string, name string) (*corev1.ConfigMap, error)
	// ListNemoGuardrails lists NemoGuardrails custom resources in the namespace.
	ListNemoGuardrails(ctx context.Context, namespace string) ([]unstructured.Unstructured, error)
	// GetNemoGuardrails returns a single NemoGuardrails custom resource.
	GetNemoGuardrails(ctx context.Context, namespace string, name string) (*unstructured.Unstructured, error)
	// CreateNemoGuardrails creates a NemoGuardrails custom resource in the namespace.
	CreateNemoGuardrails(ctx context.Context, namespace string, cr *unstructured.Unstructured) (*unstructured.Unstructured, error)
	// UpdateNemoGuardrails updates a NemoGuardrails custom resource in the namespace.
	UpdateNemoGuardrails(ctx context.Context, namespace string, cr *unstructured.Unstructured) (*unstructured.Unstructured, error)
	// CreateConfigMap creates a ConfigMap in the namespace.
	CreateConfigMap(ctx context.Context, namespace string, configMap *corev1.ConfigMap) (*corev1.ConfigMap, error)
	// UpdateConfigMap updates a ConfigMap in the namespace.
	UpdateConfigMap(ctx context.Context, namespace string, configMap *corev1.ConfigMap) (*corev1.ConfigMap, error)
	// DeleteNemoGuardrails deletes a NemoGuardrails custom resource in the
	// namespace. A non-empty uid or resourceVersion makes the delete
	// conditional: the apiserver rejects it when the resource changed in
	// between, so the caller re-reads and recomputes instead of deleting
	// a server another request modified. Empty strings delete
	// unconditionally.
	DeleteNemoGuardrails(ctx context.Context, namespace string, name, uid, resourceVersion string) error
	// DeleteConfigMap deletes a ConfigMap in the namespace.
	DeleteConfigMap(ctx context.Context, namespace string, name string) error
	// ListInferenceServices lists KServe InferenceServices in the namespace.
	ListInferenceServices(ctx context.Context, namespace string) ([]unstructured.Unstructured, error)
	// ListLLMInferenceServices lists KServe LLMInferenceServices in the namespace.
	ListLLMInferenceServices(ctx context.Context, namespace string) ([]unstructured.Unstructured, error)
	// BearerToken returns the raw bearer token this client authenticates with.
	BearerToken() (string, error)
	// CanListNemoGuardrails reports whether the request identity may list
	// NemoGuardrails custom resources in the namespace.
	CanListNemoGuardrails(ctx context.Context, identity *RequestIdentity, namespace string) (bool, error)
	// CanListInferenceServices reports whether the request identity may list
	// KServe InferenceServices in the namespace.
	CanListInferenceServices(ctx context.Context, identity *RequestIdentity, namespace string) (bool, error)
	// CanListLLMInferenceServices reports whether the request identity may list
	// KServe LLMInferenceServices in the namespace.
	CanListLLMInferenceServices(ctx context.Context, identity *RequestIdentity, namespace string) (bool, error)
	// CanListConfigMaps reports whether the request identity may list
	// ConfigMaps in the namespace.
	CanListConfigMaps(ctx context.Context, identity *RequestIdentity, namespace string) (bool, error)
	// SelfSubjectAccessReview performs a generic access review for the
	// requester: the token client reviews the caller's own identity, the
	// internal client reviews the request identity through a
	// SubjectAccessReview. This backs the standalone frontend's
	// permission checks (federated mode uses the host dashboard's
	// equivalent).
	SelfSubjectAccessReview(ctx context.Context, identity *RequestIdentity, verb, group, resource, namespace, name string) (bool, error)
	// GetRoute returns the OpenShift Route with the given name in the
	// namespace, when it exists. The guardrails test flow reaches
	// servers through their published route; reading the route object
	// needs no network access into the namespace.
	GetRoute(ctx context.Context, namespace, name string) (*unstructured.Unstructured, error)
	// CanGetConfigMap reports whether the request identity may get the
	// named ConfigMap — name-aware, so resourceNames-scoped grants pass.
	CanGetConfigMap(ctx context.Context, identity *RequestIdentity, namespace, name string) (bool, error)
	// CanGetNemoGuardrails reports whether the request identity may get
	// the named NemoGuardrails resource — name-aware.
	CanGetNemoGuardrails(ctx context.Context, identity *RequestIdentity, namespace, name string) (bool, error)
	// CanCreateConfigMaps reports whether the request identity may create
	// ConfigMaps in the namespace.
	CanCreateConfigMaps(ctx context.Context, identity *RequestIdentity, namespace string) (bool, error)
	// CanUpdateConfigMaps reports whether the request identity may update the
	// named ConfigMap — name-aware, so resourceNames-scoped grants pass.
	CanUpdateConfigMaps(ctx context.Context, identity *RequestIdentity, namespace, name string) (bool, error)
	// CanDeleteConfigMaps reports whether the request identity may delete the
	// named ConfigMap — name-aware, so resourceNames-scoped grants pass.
	CanDeleteConfigMaps(ctx context.Context, identity *RequestIdentity, namespace, name string) (bool, error)
	// CanCreateNemoGuardrails reports whether the request identity may
	// create NemoGuardrails custom resources in the namespace. Server
	// creation attaches existing configurations and creates no ConfigMaps.
	CanCreateNemoGuardrails(ctx context.Context, identity *RequestIdentity, namespace string) (bool, error)
	// CanDeleteNemoGuardrails reports whether the request identity may delete the named
	// NemoGuardrails custom resource — name-aware, so resourceNames-scoped
	// grants pass.
	CanDeleteNemoGuardrails(ctx context.Context, identity *RequestIdentity, namespace, name string) (bool, error)
	// CanUpdateNemoGuardrails reports whether the request identity may update the named
	// NemoGuardrails custom resource — name-aware, so resourceNames-scoped
	// grants pass.
	CanUpdateNemoGuardrails(ctx context.Context, identity *RequestIdentity, namespace, name string) (bool, error)
	// ValidateRequesterToken verifies the requesting user's credentials are
	// authentic. It is required before serving reads that use the BFF's own
	// credentials (the platform catalog), where Kubernetes cannot enforce
	// the caller's identity: a SelfSubjectAccessReview with the caller's
	// token authenticates it (the allow decision is irrelevant). It returns
	// nil when the identity is authentic, an error otherwise. Clients that
	// already act as the requester (or cannot verify, in internal
	// authentication mode) return nil.
	ValidateRequesterToken(ctx context.Context, identity *RequestIdentity) error
}
