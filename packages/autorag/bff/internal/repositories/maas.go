package repositories

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"sort"
	"strings"
	"sync"

	maas "github.com/opendatahub-io/autorag-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/autorag-library/bff/internal/models"
	kubernetes "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
	v1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
)

var (
	ErrMaaSCredentialValidation    = errors.New("MaaS credential validation failed")
	ErrMaaSSubscriptionUnavailable = errors.New("MaaS subscription automation is unavailable")
	ErrMaaSSubscriptionNotFound    = errors.New("MaaS subscription not found")
	ErrMaaSSecretCollision         = errors.New("generated MaaS Secret name is already in use")
)

const (
	// The user explicitly approved lifecycle cleanup for this phase: rotate
	// regular 24-hour keys, revoke the previous key after successful
	// submission, and retain failed revocations for retry.
	maasGeneratedAnnotation          = "autorag.opendatahub.io/maas-generated"
	maasSubscriptionAnnotation       = "autorag.opendatahub.io/maas-subscription"
	maasKeyIDAnnotation              = "autorag.opendatahub.io/maas-key-id"
	maasPendingRevocationsAnnotation = "autorag.opendatahub.io/maas-pending-revocations"
	maasRevokedKeysAnnotation        = "autorag.opendatahub.io/maas-revoked-key-ids"
	maasRollbackPendingAnnotation    = "autorag.opendatahub.io/maas-rollback-pending"
	maasGeneratedValue               = "true"
	maasSecretPrefix                 = "autorag-maas-"
	maasKeyPrefix                    = "autorag-maas-key-"
	maasKeyExpiration                = "24h"
	// Bound lifecycle metadata so repeated rotations cannot grow annotations
	// without limit; the current 24-hour key lifetime keeps this window useful.
	maxTrackedKeyIDs = 32
)

var nonDNSCharacters = regexp.MustCompile(`[^a-z0-9-]+`)

var secretGVR = schema.GroupVersionResource{Version: "v1", Resource: "secrets"}

type SubscriptionSecretRotation struct {
	Namespace        string
	SecretName       string
	SubscriptionName string
	NewKeyID         string
	PreviousKeyID    string
	PreviousSecret   *v1.Secret
	CreatedSecret    bool
	unlock           func()
}

type MaaSConnectionService interface {
	ListSubscriptions(context.Context, string) ([]models.MaaSSubscription, error)
	GetMaaSModelsForSubscription(context.Context, string, string) (*models.MaaSModelsData, error)
	PrepareSubscriptionSecret(context.Context, string, string) (*SubscriptionSecretRotation, error)
	FinalizeSubscriptionSecret(context.Context, *SubscriptionSecretRotation)
	RollbackSubscriptionSecret(context.Context, *SubscriptionSecretRotation)
}

type MaaSRepository struct {
	maasClient      maas.MaaSClientInterface
	maasBFFClient   maas.MaaSBFFClientInterface
	k8sService      kubernetes.Service
	logger          *slog.Logger
	gatewayResolver maas.GatewayHostResolver
	rotationMu      sync.Mutex
	rotationLocks   map[string]*rotationLock
}

type rotationLock struct {
	mutex sync.Mutex
	refs  int
}

var _ MaaSConnectionService = (*MaaSRepository)(nil)

func NewMaaSRepository(logger *slog.Logger, maasClient maas.MaaSClientInterface, k8sService kubernetes.Service, resolvers ...maas.GatewayHostResolver) *MaaSRepository {
	return newMaaSRepository(logger, maasClient, k8sService, firstGatewayResolver(resolvers), nil)
}

func NewMaaSRepositoryWithBFF(
	logger *slog.Logger,
	maasClient maas.MaaSClientInterface,
	k8sService kubernetes.Service,
	gatewayResolver maas.GatewayHostResolver,
	maasBFFClient maas.MaaSBFFClientInterface,
) *MaaSRepository {
	return newMaaSRepository(logger, maasClient, k8sService, gatewayResolver, maasBFFClient)
}

func newMaaSRepository(
	logger *slog.Logger,
	maasClient maas.MaaSClientInterface,
	k8sService kubernetes.Service,
	gatewayResolver maas.GatewayHostResolver,
	maasBFFClient maas.MaaSBFFClientInterface,
) *MaaSRepository {
	return &MaaSRepository{
		maasClient:      maasClient,
		maasBFFClient:   maasBFFClient,
		k8sService:      k8sService,
		logger:          logger,
		gatewayResolver: gatewayResolver,
		rotationLocks:   make(map[string]*rotationLock),
	}
}

func firstGatewayResolver(resolvers []maas.GatewayHostResolver) maas.GatewayHostResolver {
	var gatewayResolver maas.GatewayHostResolver
	if len(resolvers) > 0 {
		gatewayResolver = resolvers[0]
	}
	return gatewayResolver
}

func (r *MaaSRepository) acquireRotationLock(namespace, subscriptionName string) func() {
	key := namespace + "\x00" + subscriptionName
	r.rotationMu.Lock()
	lock, ok := r.rotationLocks[key]
	if !ok {
		lock = &rotationLock{}
		r.rotationLocks[key] = lock
	}
	lock.refs++
	r.rotationMu.Unlock()
	lock.mutex.Lock()
	var once sync.Once
	return func() {
		once.Do(func() {
			lock.mutex.Unlock()
			r.rotationMu.Lock()
			lock.refs--
			if lock.refs == 0 && r.rotationLocks[key] == lock {
				delete(r.rotationLocks, key)
			}
			r.rotationMu.Unlock()
		})
	}
}

func releaseRotation(rotation *SubscriptionSecretRotation) {
	if rotation != nil && rotation.unlock != nil {
		rotation.unlock()
		rotation.unlock = nil
	}
}

func (r *MaaSRepository) GetMaaSModels(ctx context.Context, namespace, secretName string) (*models.MaaSModelsData, error) {
	secret, err := r.k8sService.GetSecret(ctx, namespace, secretName)
	if err != nil {
		return nil, fmt.Errorf("failed to get secret %q: %w", secretName, err)
	}
	if secret == nil {
		return nil, fmt.Errorf("secret %q not found in namespace %q", secretName, namespace)
	}

	baseURL := strings.TrimSpace(string(secret.Data["MAAS_BASE_URL"]))
	apiKey := strings.TrimSpace(string(secret.Data["MAAS_API_KEY"]))
	if baseURL == "" || apiKey == "" {
		return nil, fmt.Errorf("secret %q must contain non-empty MAAS_BASE_URL and MAAS_API_KEY: %w", secretName, ErrMaaSCredentialValidation)
	}
	validatedURL, err := maas.ValidateBaseURL(baseURL)
	if err != nil {
		return nil, fmt.Errorf("invalid MaaS base URL: %w", err)
	}

	ctx = trustedMaaSContext(ctx, validatedURL, r.gatewayResolver, r.logger)
	nativeModels, err := r.maasClient.ListModels(ctx, validatedURL.String(), apiKey)
	if err != nil {
		return nil, fmt.Errorf("failed to list MaaS models: %w", err)
	}

	result := make([]models.MaaSModel, 0, len(nativeModels))
	for _, native := range nativeModels {
		if native.ID == "" {
			r.logger.Warn("skipping MaaS model with empty ID")
			continue
		}

		model := models.MaaSModel{
			ID:      native.ID,
			OwnedBy: native.OwnedBy,
			Ready:   native.Ready,
		}
		if native.ModelDetails != nil {
			model.DisplayName = native.ModelDetails.DisplayName
			model.Description = native.ModelDetails.Description
		}
		result = append(result, model)
	}

	return &models.MaaSModelsData{Models: result}, nil
}

func (r *MaaSRepository) ListSubscriptions(ctx context.Context, _ string) ([]models.MaaSSubscription, error) {
	if r.maasBFFClient == nil {
		return nil, ErrMaaSSubscriptionUnavailable
	}
	subscriptions, err := r.maasBFFClient.ListSubscriptions(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to list MaaS subscriptions: %w", err)
	}
	normalized := make([]models.MaaSSubscription, 0, len(subscriptions))
	for _, subscription := range subscriptions {
		if strings.TrimSpace(subscription.Name) == "" {
			continue
		}
		normalized = append(normalized, subscription)
	}
	subscriptions = normalized
	for i := range subscriptions {
		if strings.TrimSpace(subscriptions[i].DisplayName) == "" {
			subscriptions[i].DisplayName = subscriptions[i].Name
		}
		subscriptions[i].SecretName = SubscriptionSecretName(subscriptions[i].Name)
	}
	sort.SliceStable(subscriptions, func(i, j int) bool {
		if subscriptions[i].Priority != subscriptions[j].Priority {
			return subscriptions[i].Priority > subscriptions[j].Priority
		}
		if subscriptions[i].DisplayName != subscriptions[j].DisplayName {
			return subscriptions[i].DisplayName < subscriptions[j].DisplayName
		}
		return subscriptions[i].Name < subscriptions[j].Name
	})
	return subscriptions, nil
}

func (r *MaaSRepository) GetMaaSModelsForSubscription(
	ctx context.Context,
	namespace string,
	subscriptionName string,
) (*models.MaaSModelsData, error) {
	if r.maasBFFClient == nil {
		return nil, ErrMaaSSubscriptionUnavailable
	}
	subscriptionName = strings.TrimSpace(subscriptionName)
	if subscriptionName == "" {
		return nil, ErrMaaSSubscriptionNotFound
	}
	subscriptions, err := r.ListSubscriptions(ctx, namespace)
	if err != nil {
		return nil, err
	}
	found := false
	for _, subscription := range subscriptions {
		if subscription.Name == subscriptionName {
			found = true
			break
		}
	}
	if !found {
		return nil, fmt.Errorf("%w: %s", ErrMaaSSubscriptionNotFound, subscriptionName)
	}

	enrichedModels, err := r.maasBFFClient.ListModels(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to list subscription-backed MaaS models: %w", err)
	}
	result := make([]models.MaaSModel, 0, len(enrichedModels))
	for _, native := range enrichedModels {
		if native.ID == "" || !modelBelongsToSubscription(native, subscriptionName) {
			continue
		}
		model := models.MaaSModel{
			ID:      native.ID,
			OwnedBy: native.OwnedBy,
			Ready:   native.Ready,
		}
		if native.ModelDetails != nil {
			model.DisplayName = native.ModelDetails.DisplayName
			model.Description = native.ModelDetails.Description
		}
		result = append(result, model)
	}
	return &models.MaaSModelsData{Models: result}, nil
}

func modelBelongsToSubscription(model models.MaaSNativeModel, subscriptionName string) bool {
	for _, subscription := range model.Subscriptions {
		if subscription.Name == subscriptionName {
			return true
		}
	}
	return false
}

// SubscriptionSecretName is deliberately deterministic so reconfigure can map
// a historical generated Secret back to its subscription. The hash preserves
// uniqueness for subscription identifiers that normalize to the same slug.
func SubscriptionSecretName(subscriptionName string) string {
	return maasSecretPrefix + slugWithHash(subscriptionName)
}

func subscriptionKeyName(subscriptionName string) string {
	return maasKeyPrefix + slugWithPrefix(subscriptionName, maasKeyPrefix)
}

func slugWithHash(value string) string {
	return slugWithPrefix(value, maasSecretPrefix)
}

func slugWithPrefix(value, prefix string) string {
	normalized := strings.ToLower(strings.TrimSpace(value))
	slug := nonDNSCharacters.ReplaceAllString(normalized, "-")
	slug = strings.Trim(slug, "-")
	if slug == "" {
		slug = "subscription"
	}
	sum := sha256.Sum256([]byte(strings.TrimSpace(value)))
	suffix := hex.EncodeToString(sum[:])[:8]
	maxSlugLength := 63 - len(prefix) - len(suffix) - 1
	if maxSlugLength < 1 {
		maxSlugLength = 1
	}
	if len(slug) > maxSlugLength {
		slug = strings.TrimRight(slug[:maxSlugLength], "-")
	}
	return slug + "-" + suffix
}

func (r *MaaSRepository) PrepareSubscriptionSecret(
	ctx context.Context,
	namespace string,
	subscriptionName string,
) (*SubscriptionSecretRotation, error) {
	if r.maasBFFClient == nil {
		return nil, ErrMaaSSubscriptionUnavailable
	}
	if err := r.ensureSubscriptionSecretAccess(ctx, namespace); err != nil {
		return nil, err
	}
	subscriptionName = strings.TrimSpace(subscriptionName)
	unlock := r.acquireRotationLock(namespace, subscriptionName)
	handedOffLock := false
	defer func() {
		if !handedOffLock {
			unlock()
		}
	}()

	subscriptions, err := r.ListSubscriptions(ctx, namespace)
	if err != nil {
		return nil, err
	}
	found := false
	for _, subscription := range subscriptions {
		if subscription.Name == subscriptionName {
			found = true
			break
		}
	}
	if !found {
		return nil, fmt.Errorf("%w: %s", ErrMaaSSubscriptionNotFound, subscriptionName)
	}

	secretName := SubscriptionSecretName(subscriptionName)
	previousSecret, getErr := r.k8sService.GetSecret(ctx, namespace, secretName)
	if getErr != nil && !errors.Is(getErr, kubernetes.ErrNotFound) {
		return nil, fmt.Errorf("failed to inspect generated MaaS Secret: %w", getErr)
	}
	if previousSecret != nil {
		annotations := previousSecret.GetAnnotations()
		if annotations[maasGeneratedAnnotation] != maasGeneratedValue ||
			annotations[maasSubscriptionAnnotation] != subscriptionName ||
			strings.TrimSpace(annotations[maasKeyIDAnnotation]) == "" {
			return nil, fmt.Errorf("%w: %s", ErrMaaSSecretCollision, secretName)
		}
		if annotations[maasRollbackPendingAnnotation] != "" {
			r.logger.Info("retrying previously pending MaaS Secret rollback during rotation", "secret_name", secretName)
		}
		previousSecret = r.retryPendingRevocations(ctx, previousSecret)
	}

	key, err := r.maasBFFClient.CreateAPIKey(ctx, models.MaaSAPIKeyCreateRequest{
		Name:         subscriptionKeyName(subscriptionName),
		Description:  "AutoRAG subscription access",
		ExpiresIn:    maasKeyExpiration,
		Subscription: subscriptionName,
	})
	if err != nil {
		return nil, fmt.Errorf("failed to create MaaS subscription key: %w", err)
	}

	rotation := &SubscriptionSecretRotation{
		Namespace:        namespace,
		SecretName:       secretName,
		SubscriptionName: subscriptionName,
		NewKeyID:         key.ID,
		PreviousSecret:   previousSecret,
		CreatedSecret:    previousSecret == nil,
		unlock:           unlock,
	}
	if previousSecret != nil {
		rotation.PreviousKeyID = previousSecret.Annotations[maasKeyIDAnnotation]
	}

	if r.gatewayResolver == nil {
		_ = r.maasBFFClient.RevokeAPIKey(ctx, key.ID)
		return nil, ErrMaaSSubscriptionUnavailable
	}
	origin, err := r.gatewayResolver.Resolve(ctx)
	if err != nil {
		_ = r.maasBFFClient.RevokeAPIKey(ctx, key.ID)
		return nil, fmt.Errorf("failed to discover MaaS gateway for generated Secret: %w", err)
	}
	baseURL := "https://" + origin.String() + "/maas-api"
	secret := generatedSecret(
		secretName,
		namespace,
		subscriptionName,
		key.ID,
		baseURL,
		key.Key,
		previousSecret,
	)
	expectedResourceVersion := ""
	if previousSecret != nil {
		expectedResourceVersion = previousSecret.ResourceVersion
	}
	_, err = kubernetes.UpsertSecret(
		ctx,
		r.k8sService,
		namespace,
		secret,
		&expectedResourceVersion,
	)
	if err != nil {
		_ = r.maasBFFClient.RevokeAPIKey(ctx, key.ID)
		return nil, fmt.Errorf("failed to store generated MaaS Secret: %w", err)
	}
	handedOffLock = true
	return rotation, nil
}

func (r *MaaSRepository) ensureSubscriptionSecretAccess(ctx context.Context, namespace string) error {
	for _, verb := range []string{"get", "create", "patch", "delete"} {
		allowed, err := r.k8sService.CanAccessResource(ctx, namespace, verb, "", "secrets", "")
		if err != nil {
			return fmt.Errorf("failed to verify Secret %s permission: %w", verb, err)
		}
		if !allowed {
			return kubernetes.ErrForbidden
		}
	}
	return nil
}

func generatedSecret(
	name,
	namespace,
	subscriptionName,
	keyID,
	baseURL,
	key string,
	previousSecret *v1.Secret,
) *v1.Secret {
	annotations := map[string]string{}
	if previousSecret != nil {
		for annotation, value := range previousSecret.Annotations {
			annotations[annotation] = value
		}
	}
	annotations[maasGeneratedAnnotation] = maasGeneratedValue
	annotations[maasSubscriptionAnnotation] = subscriptionName
	annotations[maasKeyIDAnnotation] = keyID
	delete(annotations, maasRollbackPendingAnnotation)
	return &v1.Secret{
		TypeMeta: metav1.TypeMeta{APIVersion: "v1", Kind: "Secret"},
		ObjectMeta: metav1.ObjectMeta{
			Name:        name,
			Namespace:   namespace,
			Annotations: annotations,
		},
		Type: v1.SecretTypeOpaque,
		StringData: map[string]string{
			"MAAS_BASE_URL": baseURL,
			"MAAS_API_KEY":  key,
		},
	}
}

func (r *MaaSRepository) FinalizeSubscriptionSecret(ctx context.Context, rotation *SubscriptionSecretRotation) {
	if rotation == nil {
		return
	}
	defer releaseRotation(rotation)
	if rotation.PreviousKeyID == "" || r.maasBFFClient == nil {
		return
	}

	current, err := r.k8sService.GetSecret(ctx, rotation.Namespace, rotation.SecretName)
	if err != nil && !errors.Is(err, kubernetes.ErrNotFound) {
		// Do not revoke a key while Kubernetes cannot confirm which
		// credential the shared Secret references.
		r.logger.Warn("unable to verify generated MaaS Secret before previous-key revocation", "secret_name", rotation.SecretName)
		return
	}
	if current != nil && containsKeyID(current.Annotations, maasRevokedKeysAnnotation, rotation.PreviousKeyID) {
		return
	}
	if err := r.maasBFFClient.RevokeAPIKey(ctx, rotation.PreviousKeyID); err != nil {
		// The pipeline already references the new Secret. A cleanup failure must
		// not turn a successful run into a user-visible failure. The pending
		// annotation makes the failure retryable on the next rotation.
		r.logger.Warn("failed to revoke previous MaaS subscription key", "secret_name", rotation.SecretName)
		r.updateKeyLifecycleAnnotation(ctx, rotation, rotation.PreviousKeyID, false)
		return
	}
	r.updateKeyLifecycleAnnotation(ctx, rotation, rotation.PreviousKeyID, true)
}

func (r *MaaSRepository) RollbackSubscriptionSecret(ctx context.Context, rotation *SubscriptionSecretRotation) {
	if rotation == nil {
		return
	}
	defer releaseRotation(rotation)

	shouldRevokeNewKey := false
	var deletedSecret *v1.Secret
	current, err := r.k8sService.GetSecret(ctx, rotation.Namespace, rotation.SecretName)
	switch {
	case errors.Is(err, kubernetes.ErrNotFound) || (err == nil && current == nil):
		// The Secret no longer exists, so the new key cannot be referenced by
		// the data-plane credential.
		shouldRevokeNewKey = true
	case err != nil:
		r.logger.Warn(
			"unable to verify generated MaaS Secret during rollback; retaining new key",
			"secret_name", rotation.SecretName,
		)
	case current != nil && current.Annotations[maasKeyIDAnnotation] != rotation.NewKeyID:
		// A newer rotation owns the Secret. Do not revoke this key here: it
		// may be the newer rotation's previous credential. Record it for a
		// later retry instead, preserving availability across replicas.
		r.updateKeyLifecycleAnnotation(ctx, rotation, rotation.NewKeyID, false)
	case current != nil:
		// Another BFF replica may have revoked the previous key while this
		// rotation was in flight. Restoring it would leave the shared Secret
		// pointing at a known-invalid credential, so preserve the current key
		// and leave it active rather than creating a worse outage.
		if rotation.PreviousKeyID != "" &&
			containsKeyID(current.Annotations, maasRevokedKeysAnnotation, rotation.PreviousKeyID) {
			r.logger.Warn(
				"skipping MaaS Secret rollback because the previous key was already revoked",
				"secret_name", rotation.SecretName,
			)
			shouldRevokeNewKey = false
		} else if rotation.PreviousSecret == nil {
			if err := kubernetes.DeleteResourceWithResourceVersion(
				ctx,
				r.k8sService,
				secretGVR,
				rotation.Namespace,
				rotation.SecretName,
				current.GetResourceVersion(),
			); err != nil {
				r.logger.Warn("failed to delete generated MaaS Secret during rollback", "secret_name", rotation.SecretName)
				r.markRollbackPending(ctx, rotation)
			} else {
				deletedSecret = current.DeepCopy()
				shouldRevokeNewKey = true
			}
		} else if patch, patchErr := restoreSecretPatch(
			rotation.PreviousSecret,
			current.GetResourceVersion(),
			current.Annotations,
		); patchErr != nil {
			r.logger.Warn("failed to encode generated MaaS Secret rollback", "secret_name", rotation.SecretName)
			r.markRollbackPending(ctx, rotation)
		} else if _, patchErr := r.k8sService.PatchResource(ctx, secretGVR, rotation.Namespace, rotation.SecretName, types.MergePatchType, patch); patchErr != nil {
			r.logger.Warn("failed to restore generated MaaS Secret during rollback", "secret_name", rotation.SecretName)
			r.markRollbackPending(ctx, rotation)
		} else {
			shouldRevokeNewKey = true
		}
	}

	if shouldRevokeNewKey && r.maasBFFClient != nil {
		if err := r.maasBFFClient.RevokeAPIKey(ctx, rotation.NewKeyID); err != nil {
			r.logger.Warn("failed to revoke new MaaS subscription key during rollback", "secret_name", rotation.SecretName)
			if deletedSecret != nil {
				r.restoreDeletedSecretForRevocationRetry(ctx, deletedSecret, rotation.NewKeyID)
			} else {
				r.updateKeyLifecycleAnnotation(ctx, rotation, rotation.NewKeyID, false)
			}
		} else {
			r.updateKeyLifecycleAnnotation(ctx, rotation, rotation.NewKeyID, true)
		}
	}
}

func (r *MaaSRepository) restoreDeletedSecretForRevocationRetry(
	ctx context.Context,
	secret *v1.Secret,
	keyID string,
) {
	restored := secret.DeepCopy()
	restored.ResourceVersion = ""
	restored.UID = ""
	restored.CreationTimestamp = metav1.Time{}
	restored.ManagedFields = nil
	annotations := cloneAnnotations(restored.Annotations)
	setKeyIDsAnnotation(
		annotations,
		maasPendingRevocationsAnnotation,
		appendKeyID(keyIDsFromAnnotation(annotations, maasPendingRevocationsAnnotation), keyID),
	)
	restored.Annotations = annotations
	expectedResourceVersion := ""
	if _, err := kubernetes.UpsertSecret(ctx, r.k8sService, restored.Namespace, restored, &expectedResourceVersion); err != nil {
		r.logger.Warn("failed to restore deleted MaaS Secret for revocation retry", "secret_name", secret.Name)
	}
}

func (r *MaaSRepository) markRollbackPending(ctx context.Context, rotation *SubscriptionSecretRotation) {
	if rotation == nil {
		return
	}
	current, err := r.k8sService.GetSecret(ctx, rotation.Namespace, rotation.SecretName)
	if err != nil || current == nil || current.Annotations[maasKeyIDAnnotation] != rotation.NewKeyID {
		return
	}
	annotations := cloneAnnotations(current.Annotations)
	annotations[maasRollbackPendingAnnotation] = rotation.NewKeyID
	if _, err := r.patchSecretAnnotationsWithRetry(ctx, current, annotations); err != nil {
		r.logger.Warn("failed to persist MaaS rollback recovery state", "secret_name", rotation.SecretName)
	}
}

func (r *MaaSRepository) retryPendingRevocations(ctx context.Context, secret *v1.Secret) *v1.Secret {
	if secret == nil || r.maasBFFClient == nil {
		return secret
	}
	pending := keyIDsFromAnnotation(secret.Annotations, maasPendingRevocationsAnnotation)
	if len(pending) == 0 {
		return secret
	}
	remaining := make([]string, 0, len(pending))
	revoked := keyIDsFromAnnotation(secret.Annotations, maasRevokedKeysAnnotation)
	changed := false
	for _, keyID := range pending {
		if err := r.maasBFFClient.RevokeAPIKey(ctx, keyID); err != nil {
			remaining = append(remaining, keyID)
			continue
		}
		revoked = appendKeyID(revoked, keyID)
		changed = true
	}
	if !changed {
		return secret
	}
	annotations := cloneAnnotations(secret.Annotations)
	setKeyIDsAnnotation(annotations, maasPendingRevocationsAnnotation, remaining)
	setKeyIDsAnnotation(annotations, maasRevokedKeysAnnotation, revoked)
	updated, err := r.patchSecretAnnotationsWithRetry(ctx, secret, annotations)
	if err != nil {
		r.logger.Warn("failed to persist MaaS key revocation retry state", "secret_name", secret.Name)
		return secret
	}
	return updated
}

func (r *MaaSRepository) updateKeyLifecycleAnnotation(
	ctx context.Context,
	rotation *SubscriptionSecretRotation,
	keyID string,
	revoked bool,
) {
	if rotation == nil || keyID == "" {
		return
	}
	for attempt := 0; attempt < 3; attempt++ {
		current, err := r.k8sService.GetSecret(ctx, rotation.Namespace, rotation.SecretName)
		if err != nil || current == nil {
			return
		}
		if current.Annotations[maasGeneratedAnnotation] != maasGeneratedValue ||
			current.Annotations[maasSubscriptionAnnotation] != rotation.SubscriptionName {
			return
		}
		annotations := cloneAnnotations(current.Annotations)
		pending := keyIDsFromAnnotation(annotations, maasPendingRevocationsAnnotation)
		revokedIDs := keyIDsFromAnnotation(annotations, maasRevokedKeysAnnotation)
		if revoked {
			pending = removeKeyID(pending, keyID)
			revokedIDs = appendKeyID(revokedIDs, keyID)
		} else {
			pending = appendKeyID(pending, keyID)
		}
		setKeyIDsAnnotation(annotations, maasPendingRevocationsAnnotation, pending)
		setKeyIDsAnnotation(annotations, maasRevokedKeysAnnotation, revokedIDs)
		if _, err := r.patchSecretAnnotations(ctx, current, annotations); err == nil {
			return
		} else if !errors.Is(err, kubernetes.ErrConflict) {
			break
		}
	}
	r.logger.Warn("failed to persist MaaS key lifecycle state", "secret_name", rotation.SecretName)
}

func (r *MaaSRepository) patchSecretAnnotations(
	ctx context.Context,
	secret *v1.Secret,
	annotations map[string]string,
) (*v1.Secret, error) {
	patch, err := json.Marshal(map[string]interface{}{
		"metadata": map[string]interface{}{
			"annotations":     annotations,
			"resourceVersion": secret.ResourceVersion,
		},
	})
	if err != nil {
		return nil, err
	}
	patched, err := r.k8sService.PatchResource(
		ctx,
		secretGVR,
		secret.Namespace,
		secret.Name,
		types.MergePatchType,
		patch,
	)
	if err != nil {
		return nil, err
	}
	updated := secret.DeepCopy()
	updated.Annotations = annotations
	if patched != nil && patched.GetResourceVersion() != "" {
		updated.ResourceVersion = patched.GetResourceVersion()
	}
	return updated, nil
}

func (r *MaaSRepository) patchSecretAnnotationsWithRetry(
	ctx context.Context,
	secret *v1.Secret,
	annotations map[string]string,
) (*v1.Secret, error) {
	current := secret
	desired := annotations
	for attempt := 0; attempt < 3; attempt++ {
		updated, err := r.patchSecretAnnotations(ctx, current, desired)
		if err == nil {
			return updated, nil
		}
		if !errors.Is(err, kubernetes.ErrConflict) {
			return nil, err
		}
		refreshed, getErr := r.k8sService.GetSecret(ctx, current.Namespace, current.Name)
		if getErr != nil || refreshed == nil {
			return nil, err
		}
		merged := cloneAnnotations(refreshed.Annotations)
		for _, key := range []string{
			maasPendingRevocationsAnnotation,
			maasRevokedKeysAnnotation,
			maasRollbackPendingAnnotation,
		} {
			if value, ok := annotations[key]; ok {
				merged[key] = value
			} else {
				delete(merged, key)
			}
		}
		current = refreshed
		desired = merged
	}
	return nil, fmt.Errorf("failed to patch Secret annotations after resource conflicts")
}

func cloneAnnotations(annotations map[string]string) map[string]string {
	cloned := make(map[string]string, len(annotations))
	for key, value := range annotations {
		cloned[key] = value
	}
	return cloned
}

func keyIDsFromAnnotation(annotations map[string]string, key string) []string {
	var ids []string
	if err := json.Unmarshal([]byte(annotations[key]), &ids); err != nil {
		return nil
	}
	result := make([]string, 0, len(ids))
	for _, id := range ids {
		result = appendKeyID(result, id)
	}
	return result
}

func setKeyIDsAnnotation(annotations map[string]string, key string, ids []string) {
	if len(ids) == 0 {
		delete(annotations, key)
		return
	}
	payload, _ := json.Marshal(ids)
	annotations[key] = string(payload)
}

func containsKeyID(ids map[string]string, annotation, keyID string) bool {
	return containsString(keyIDsFromAnnotation(ids, annotation), keyID)
}

func appendKeyID(ids []string, keyID string) []string {
	if keyID == "" || containsString(ids, keyID) {
		return ids
	}
	if len(ids) >= maxTrackedKeyIDs {
		ids = ids[len(ids)-maxTrackedKeyIDs+1:]
	}
	return append(ids, keyID)
}

func removeKeyID(ids []string, keyID string) []string {
	result := ids[:0]
	for _, id := range ids {
		if id != keyID {
			result = append(result, id)
		}
	}
	return result
}

func containsString(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}

func restoreSecretPatch(
	secret *v1.Secret,
	resourceVersion string,
	lifecycleAnnotations ...map[string]string,
) ([]byte, error) {
	converted, err := runtime.DefaultUnstructuredConverter.ToUnstructured(secret)
	if err != nil {
		return nil, err
	}
	delete(converted, "metadata")
	annotations := cloneAnnotations(secret.Annotations)
	for _, candidate := range lifecycleAnnotations {
		for _, key := range []string{maasPendingRevocationsAnnotation, maasRevokedKeysAnnotation} {
			if value := candidate[key]; value != "" {
				annotations[key] = value
			}
		}
	}
	return json.Marshal(map[string]interface{}{
		"data":       converted["data"],
		"stringData": nil,
		"metadata": map[string]interface{}{
			"annotations":     annotations,
			"resourceVersion": resourceVersion,
		},
		"type":      secret.Type,
		"immutable": secret.Immutable,
	})
}
