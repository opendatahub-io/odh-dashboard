package kubernetes

import (
	"context"

	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

const ComponentLabelValue = "mod-arch"

// RegistryAccess is the caller's SelfSubjectAccessReview result for Data Registry writes.
// A false verb is an authorization denial. A failed review is returned as an error instead.
type RegistryAccess struct {
	Create bool `json:"create"`
	Patch  bool `json:"patch"`
	Delete bool `json:"delete"`
}

// KubernetesClientInterface exposes only the minimal surface needed by the starter project.
type KubernetesClientInterface interface {
	GetNamespaces(ctx context.Context, identity *RequestIdentity) ([]corev1.Namespace, error)
	ListProjects(ctx context.Context) ([]*unstructured.Unstructured, error)
	GetGlobalProjectSelection(ctx context.Context, namespace string) (*corev1.ConfigMap, error)
	UpdateGlobalProjectSelection(ctx context.Context, namespace string, configMap *corev1.ConfigMap) (*corev1.ConfigMap, error)
	GetConnections(ctx context.Context, namespace string) ([]corev1.Secret, error)
	GetRegistryAccess(ctx context.Context, namespace string) (RegistryAccess, error)
	IsClusterAdmin(identity *RequestIdentity) (bool, error)
	GetUser(identity *RequestIdentity) (string, error)
}
