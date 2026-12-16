package kubernetes

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"time"
	"unicode/utf8"

	authv1 "k8s.io/api/authorization/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/util/retry"
)

type SharedClientLogic struct {
	Client kubernetes.Interface
	Logger *slog.Logger
	Token  BearerToken
}

// Service discovery helpers removed for minimal starter footprint.

func (kc *SharedClientLogic) BearerToken() (string, error) { return kc.Token.Raw(), nil }

// subjectAccessReviewResult converts an access-review status into a decision. A conclusive
// Allowed or Denied decision wins even when EvaluationError is set, since the API server can still
// determine the outcome despite a partial failure. Only an inconclusive status (neither allowed
// nor denied) with an EvaluationError becomes an error, so callers report the check as incomplete
// instead of silently omitting the namespace.
func subjectAccessReviewResult(status authv1.SubjectAccessReviewStatus) (bool, error) {
	if status.Allowed {
		return true, nil
	}
	if status.Denied {
		return false, nil
	}
	if status.EvaluationError != "" {
		return false, fmt.Errorf("access review evaluation failed: %s", status.EvaluationError)
	}
	return false, nil
}

func (kc *SharedClientLogic) GetGroups(ctx context.Context) ([]string, error) { return []string{}, nil }

func (kc *SharedClientLogic) SecretExists(ctx context.Context, namespace, name string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	_, err := kc.Client.CoreV1().Secrets(namespace).Get(ctx, name, metav1.GetOptions{})
	if err == nil {
		return true, nil
	}
	if k8serrors.IsNotFound(err) {
		return false, nil
	}
	return false, fmt.Errorf("failed to get secret: %w", err)
}

// GetSecretData returns the string data stored in the named secret.
func (kc *SharedClientLogic) GetSecretData(ctx context.Context, namespace, name string) (map[string]string, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	secret, err := kc.Client.CoreV1().Secrets(namespace).Get(ctx, name, metav1.GetOptions{})
	if err != nil {
		if k8serrors.IsNotFound(err) {
			return nil, ErrSecretNotFound
		}
		return nil, fmt.Errorf("failed to get secret: %w", err)
	}
	return secretDataToStrings(secret.Data)
}

func secretDataToStrings(data map[string][]byte) (map[string]string, error) {
	result := make(map[string]string, len(data))
	for key, value := range data {
		if !utf8.Valid(value) {
			return nil, fmt.Errorf("%w: key %q", ErrSecretBinaryData, key)
		}
		result[key] = string(value)
	}
	return result, nil
}

// UpdateSecretData replaces the data of an existing secret. The secret's
// metadata is preserved so that ownership references and labels stay intact.
// It returns the written resourceVersion and the data this write replaced. When
// the write is only reconciled after a lost response, the replaced-data snapshot
// is nil because data equality cannot prove this request owned the write, so the
// reconciled result must not be used for rollback.
func (kc *SharedClientLogic) UpdateSecretData(ctx context.Context, namespace, name string, data map[string]string) (string, map[string]string, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	var (
		resourceVersion string
		previous        map[string]string
		updateAttempted bool
	)
	err := retry.RetryOnConflict(retry.DefaultRetry, func() error {
		secret, err := kc.Client.CoreV1().Secrets(namespace).Get(ctx, name, metav1.GetOptions{})
		if err != nil {
			if k8serrors.IsNotFound(err) {
				return ErrSecretNotFound
			}
			return fmt.Errorf("failed to get secret: %w", err)
		}
		previous, err = secretDataToStrings(secret.Data)
		if err != nil {
			return err
		}
		secret.Data = make(map[string][]byte, len(data))
		for key, value := range data {
			secret.Data[key] = []byte(value)
		}
		updateAttempted = true
		updated, err := kc.Client.CoreV1().Secrets(namespace).Update(ctx, secret, metav1.UpdateOptions{})
		if err != nil {
			return fmt.Errorf("failed to update secret: %w", err)
		}
		resourceVersion = updated.ResourceVersion
		return nil
	})
	if err == nil || errors.Is(err, ErrSecretNotFound) || errors.Is(err, ErrSecretBinaryData) {
		return resourceVersion, previous, err
	}
	// Only reconcile an ambiguous write when an Update was actually attempted.
	// If the snapshot read failed, no write was sent, so there is no committed
	// write to adopt and no previous-data snapshot the caller could roll back.
	// Reconciling here would let a later rollback erase valid credentials.
	if updateAttempted {
		if reconciledVersion, ok := kc.reconcileSecretWrite(ctx, namespace, name, data); ok {
			// Data equality only proves the secret now holds the requested values;
			// it does not prove this request wrote them. A concurrent request may
			// have stored the same data and own reconciledVersion. Return success so
			// the caller proceeds, but expose no replaced-data snapshot: a later
			// rollback would otherwise overwrite that other request's write. Only a
			// confirmed Update response returns a rollback-capable snapshot.
			return reconciledVersion, nil, nil
		}
	}
	return "", previous, err
}

// reconcileSecretWrite handles the ambiguous case where the API server may have
// committed the update but the response was lost or could not be decoded.
func (kc *SharedClientLogic) reconcileSecretWrite(
	ctx context.Context,
	namespace string,
	name string,
	desired map[string]string,
) (string, bool) {
	recoveryCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	secret, err := kc.Client.CoreV1().Secrets(namespace).Get(recoveryCtx, name, metav1.GetOptions{})
	if err != nil {
		return "", false
	}
	current, err := secretDataToStrings(secret.Data)
	if err != nil || !maps.Equal(current, desired) {
		return "", false
	}
	return secret.ResourceVersion, true
}

func (kc *SharedClientLogic) RestoreSecretData(ctx context.Context, namespace, name, expectedVersion string, data map[string]string) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	secret, err := kc.Client.CoreV1().Secrets(namespace).Get(ctx, name, metav1.GetOptions{})
	if err != nil {
		if k8serrors.IsNotFound(err) {
			return ErrSecretNotFound
		}
		return fmt.Errorf("failed to get secret: %w", err)
	}
	if secret.ResourceVersion != expectedVersion {
		return fmt.Errorf("%w: expected %q, found %q", ErrSecretVersionConflict, expectedVersion, secret.ResourceVersion)
	}
	secret.Data = make(map[string][]byte, len(data))
	for key, value := range data {
		secret.Data[key] = []byte(value)
	}
	if _, err := kc.Client.CoreV1().Secrets(namespace).Update(ctx, secret, metav1.UpdateOptions{}); err != nil {
		if k8serrors.IsConflict(err) {
			return ErrSecretVersionConflict
		}
		return fmt.Errorf("failed to restore secret: %w", err)
	}
	return nil
}
