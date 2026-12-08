package kubernetes

import (
	"context"
	"errors"

	corev1 "k8s.io/api/core/v1"
)

const ComponentLabelValue = "mod-arch"

// ErrSecretNotFound indicates that a referenced Kubernetes secret does not exist.
var ErrSecretNotFound = errors.New("secret not found")

// ErrSecretBinaryData indicates that a secret contains values that cannot be
// represented losslessly as JSON strings.
var ErrSecretBinaryData = errors.New("secret contains non-UTF-8 data")

// KubernetesClientInterface exposes only the minimal surface needed by the starter project.
type KubernetesClientInterface interface {
	GetNamespaces(ctx context.Context, identity *RequestIdentity) ([]corev1.Namespace, error)
	CanAccessResource(ctx context.Context, identity *RequestIdentity, namespace, verb, group, resource string) (bool, error)
	IsClusterAdmin(identity *RequestIdentity) (bool, error)
	GetUser(identity *RequestIdentity) (string, error)
	SecretExists(ctx context.Context, namespace, name string) (bool, error)
	// GetSecretData returns the values stored in a secret as strings.
	GetSecretData(ctx context.Context, namespace, name string) (map[string]string, error)
	// UpdateSecretData replaces the data of an existing secret with the provided
	// key/value pairs while preserving its labels and annotations.
	UpdateSecretData(ctx context.Context, namespace, name string, data map[string]string) error
}
