package repositories

import (
	"context"

	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
)

// ConnectionCredentialsRepository isolates connection credential Secret access
// from HTTP handlers.
type ConnectionCredentialsRepository struct{}

func NewConnectionCredentialsRepository() *ConnectionCredentialsRepository {
	return &ConnectionCredentialsRepository{}
}

func (r *ConnectionCredentialsRepository) GetCredentials(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	namespace string,
	secretName string,
) (map[string]string, error) {
	return client.GetSecretData(ctx, namespace, secretName)
}

func (r *ConnectionCredentialsRepository) UpdateCredentials(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	namespace string,
	secretName string,
	credentials map[string]string,
) (string, map[string]string, error) {
	return client.UpdateSecretData(ctx, namespace, secretName, credentials)
}

func (r *ConnectionCredentialsRepository) RestoreCredentials(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	namespace string,
	secretName string,
	expectedVersion string,
	credentials map[string]string,
) error {
	return client.RestoreSecretData(ctx, namespace, secretName, expectedVersion, credentials)
}
