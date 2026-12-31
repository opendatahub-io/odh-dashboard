package repositories

import (
	"context"
	"errors"
	"fmt"
	"sync"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/client-go/dynamic"

	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
)

// AITenantsRepository reads AITenants with the BFF's service account, because callers may not read them.
type AITenantsRepository struct {
	namespace     string
	clientMu      sync.Mutex
	client        dynamic.Interface
	clientFactory func() (dynamic.Interface, error)
}

// NewAITenantsRepository creates a repository for the AITenants in the given namespace.
func NewAITenantsRepository(namespace string, clientFactory func() (dynamic.Interface, error)) *AITenantsRepository {
	return &AITenantsRepository{namespace: namespace, clientFactory: clientFactory}
}

// TenantNamespace returns the namespace that holds the tenant's subscriptions and policies: the one that
// tenant discovery sent, else the one in the status of the AITenant. After an error the caller must not use
// another namespace, because that one belongs to a different tenant.
func (r *AITenantsRepository) TenantNamespace(ctx context.Context, tenant models.TenantInfo) (string, error) {
	if tenant.TenantNamespace != "" {
		return tenant.TenantNamespace, nil
	}

	client, err := r.getClient()
	if err != nil {
		return "", err
	}
	aiTenant, err := client.Resource(constants.AITenantGvr).Namespace(r.namespace).Get(ctx, tenant.Name, metav1.GetOptions{})
	if apierrors.IsNotFound(err) {
		return "", fmt.Errorf("%w: %w", ErrTenantNotFound, err)
	}
	if err != nil {
		return "", fmt.Errorf("failed to get AITenant: %w", err)
	}

	namespace, _, err := unstructured.NestedString(aiTenant.Object, "status", "tenantNamespace")
	if err != nil {
		return "", fmt.Errorf("failed to read the namespace of AITenant %q: %w", tenant.Name, err)
	}
	// With an empty namespace, a namespaced Kubernetes call becomes a cluster-wide one.
	if namespace == "" {
		return "", errors.New("AITenant has no status.tenantNamespace yet")
	}
	return namespace, nil
}

// getClient shares one service-account client across tenant lookups. Failed initialization is retried so a
// temporary credential issue does not persist.
func (r *AITenantsRepository) getClient() (dynamic.Interface, error) {
	r.clientMu.Lock()
	defer r.clientMu.Unlock()
	if r.client != nil {
		return r.client, nil
	}
	client, err := r.clientFactory()
	if err != nil {
		return nil, err
	}
	r.client = client
	return client, nil
}
