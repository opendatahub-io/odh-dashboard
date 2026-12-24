package repositories

import (
	"context"

	k8s "github.com/opendatahub-io/data-registry/bff/internal/integrations/kubernetes"
	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// GlobalProjectRepository keeps Data Registry's Kubernetes access behind the repository layer.
type GlobalProjectRepository struct{}

func NewGlobalProjectRepository() *GlobalProjectRepository {
	return &GlobalProjectRepository{}
}

func (r *GlobalProjectRepository) ListProjects(client k8s.KubernetesClientInterface, ctx context.Context) ([]*unstructured.Unstructured, error) {
	return client.ListProjects(ctx)
}

func (r *GlobalProjectRepository) GetSelection(client k8s.KubernetesClientInterface, ctx context.Context, namespace string) (*corev1.ConfigMap, error) {
	return client.GetGlobalProjectSelection(ctx, namespace)
}

func (r *GlobalProjectRepository) UpdateSelection(client k8s.KubernetesClientInterface, ctx context.Context, namespace string, configMap *corev1.ConfigMap) (*corev1.ConfigMap, error) {
	return client.UpdateGlobalProjectSelection(ctx, namespace, configMap)
}

func (r *GlobalProjectRepository) GetCallerIdentity(client k8s.KubernetesClientInterface, identity *k8s.RequestIdentity) (string, error) {
	return client.GetUser(identity)
}
