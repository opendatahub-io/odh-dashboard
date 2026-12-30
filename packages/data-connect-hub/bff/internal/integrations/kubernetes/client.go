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

// ErrSecretVersionConflict indicates that a conditional secret update expected
// a different secret version than the one currently stored.
var ErrSecretVersionConflict = errors.New("secret version conflict")

// KubernetesClientInterface exposes only the minimal surface needed by the starter project.
type KubernetesClientInterface interface {
	GetNamespaces(ctx context.Context, identity *RequestIdentity) ([]corev1.Namespace, error)
	CanAccessResource(ctx context.Context, identity *RequestIdentity, namespace, verb, group, resource string) (bool, error)
	IsClusterAdmin(ctx context.Context, identity *RequestIdentity) (bool, error)
	GetUser(identity *RequestIdentity) (string, error)
	SecretExists(ctx context.Context, namespace, name string) (bool, error)
	// GetSecretData returns the values stored in a secret as strings.
	GetSecretData(ctx context.Context, namespace, name string) (map[string]string, error)
	// UpdateSecretData replaces the data of an existing secret with the provided
	// key/value pairs while preserving its labels and annotations. It returns the
	// resourceVersion of the written secret and the data that this write replaced.
	UpdateSecretData(ctx context.Context, namespace, name string, data map[string]string) (string, map[string]string, error)
	// RestoreSecretData replaces the data of an existing secret only when its
	// resourceVersion matches expectedVersion.
	RestoreSecretData(ctx context.Context, namespace, name, expectedVersion string, data map[string]string) error
}
