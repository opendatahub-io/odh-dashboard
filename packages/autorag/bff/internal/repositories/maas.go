package repositories

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	maas "github.com/opendatahub-io/autorag-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/autorag-library/bff/internal/models"
	kubernetes "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
	v1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
)

var (
	ErrMaaSCredentialValidation     = errors.New("MaaS credential validation failed")
	ErrMaaSSubscriptionUnavailable  = errors.New("MaaS subscription automation is unavailable")
	ErrMaaSSubscriptionNotFound     = errors.New("MaaS subscription not found")
	ErrMaaSSecretCollision          = errors.New("generated MaaS Secret name is already in use")
	ErrMaaSLifecycleRecoveryPending = errors.New("MaaS subscription lifecycle recovery is pending")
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
	maasLeaseHolderAnnotation        = "autorag.opendatahub.io/maas-lease-holder"
	maasLifecycleAnnotation          = "autorag.opendatahub.io/maas-lifecycle"
	maasRollbackSnapshotAnnotation   = "autorag.opendatahub.io/maas-rollback-snapshot"
	maasGeneratedValue               = "true"
	maasLifecycleValue               = "true"
	maasRollbackSnapshotValue        = "true"
	maasSecretPrefix                 = "autorag-maas-"
	maasKeyPrefix                    = "autorag-maas-key-"
	maasKeyExpiration                = "24h"
	maasCleanupTimeout               = 15 * time.Second
	// Bound only the historical revoked-key annotation. Pending revocations
	// are never truncated; they are retained in the durable journal until
	// MaaS confirms revocation.
	maxTrackedKeyIDs = 32
)

var nonDNSCharacters = regexp.MustCompile(`[^a-z0-9-]+`)

var secretGVR = schema.GroupVersionResource{Version: "v1", Resource: "secrets"}
var configMapGVR = schema.GroupVersionResource{Version: "v1", Resource: "configmaps"}

type MaaSRepository struct {
	maasClient      maas.MaaSClientInterface
	maasBFFClient   maas.MaaSBFFClientInterface
	k8sService      kubernetes.Service
	logger          *slog.Logger
	gatewayResolver maas.GatewayHostResolver
	connection      *SubscriptionMaaSService
}

var _ MaaSConnectionService = (*MaaSRepository)(nil)
var _ MaaSConnectionService = (*SubscriptionMaaSService)(nil)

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
	repository := &MaaSRepository{
		maasClient:      maasClient,
		maasBFFClient:   maasBFFClient,
		k8sService:      k8sService,
		logger:          logger,
		gatewayResolver: gatewayResolver,
	}
	repository.connection = &SubscriptionMaaSService{
		maasBFFClient:   maasBFFClient,
		k8sService:      k8sService,
		logger:          logger,
		gatewayResolver: gatewayResolver,
		rotationLocks:   make(map[string]*rotationLock),
		holderIdentity:  newMaaSLeaseHolder(),
	}
	repository.connection.listSubscriptions = repository.ListSubscriptions
	return repository
}

func newMaaSLeaseHolder() string {
	hostname, err := os.Hostname()
	if err != nil || strings.TrimSpace(hostname) == "" {
		hostname = "autorag"
	}
	return hostname + "/autorag"
}

func maasCleanupContext(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.WithoutCancel(ctx), maasCleanupTimeout)
}

func firstGatewayResolver(resolvers []maas.GatewayHostResolver) maas.GatewayHostResolver {
	var gatewayResolver maas.GatewayHostResolver
	if len(resolvers) > 0 {
		gatewayResolver = resolvers[0]
	}
	return gatewayResolver
}

func (r *SubscriptionMaaSService) acquireRotationLock(
	ctx context.Context,
	namespace,
	subscriptionName string,
) (func(), func() bool, error) {
	key := namespace + "\x00" + subscriptionName
	r.rotationMu.Lock()
	lock, ok := r.rotationLocks[key]
	if !ok {
		lock = &rotationLock{semaphore: make(chan struct{}, 1)}
		r.rotationLocks[key] = lock
	}
	lock.refs++
	r.rotationMu.Unlock()
	select {
	case lock.semaphore <- struct{}{}:
	case <-ctx.Done():
		r.rotationMu.Lock()
		lock.refs--
		if lock.refs == 0 && r.rotationLocks[key] == lock {
			delete(r.rotationLocks, key)
		}
		r.rotationMu.Unlock()
		return nil, nil, ctx.Err()
	}
	var once sync.Once
	localUnlock := func() {
		once.Do(func() {
			<-lock.semaphore
			r.rotationMu.Lock()
			lock.refs--
			if lock.refs == 0 && r.rotationLocks[key] == lock {
				delete(r.rotationLocks, key)
			}
			r.rotationMu.Unlock()
		})
	}
	coordinator, ok := r.k8sService.(kubernetes.LeaseCoordinator)
	if !ok {
		return localUnlock, func() bool { return true }, nil
	}
	lease, err := coordinator.AcquireLease(
		ctx,
		namespace,
		subscriptionLeaseName(subscriptionName),
		r.holderIdentity,
		maasLeaseDuration,
	)
	if err != nil {
		localUnlock()
		return nil, nil, err
	}
	return func() {
		_ = lease.Release(ctx)
		localUnlock()
	}, lease.Healthy, nil
}

// These compatibility methods keep the repository's historical constructor
// usable for focused tests and downstream package wiring. Production pipeline
// wiring can depend directly on MaaSConnectionService.
func (r *MaaSRepository) PrepareSubscriptionSecret(
	ctx context.Context,
	namespace,
	subscriptionName string,
) (*SubscriptionSecretRotation, error) {
	return r.connection.PrepareSubscriptionSecret(ctx, namespace, subscriptionName)
}

func (r *MaaSRepository) FinalizeSubscriptionSecret(
	ctx context.Context,
	rotation *SubscriptionSecretRotation,
) {
	r.connection.FinalizeSubscriptionSecret(ctx, rotation)
}

func (r *MaaSRepository) RollbackSubscriptionSecret(
	ctx context.Context,
	rotation *SubscriptionSecretRotation,
) {
	r.connection.RollbackSubscriptionSecret(ctx, rotation)
}

func (r *MaaSRepository) MaaSConnectionService() MaaSConnectionService {
	return r.connection
}

func (r *MaaSRepository) retryPendingRevocations(
	ctx context.Context,
	secret *v1.Secret,
) *v1.Secret {
	return r.connection.retryPendingRevocations(ctx, secret)
}

func releaseRotation(rotation *SubscriptionSecretRotation) {
	if rotation != nil && rotation.unlock != nil {
		rotation.unlock()
		rotation.unlock = nil
	}
}

func rotationLeaseHealthy(rotation *SubscriptionSecretRotation) bool {
	return rotation == nil || rotation.leaseHealthy == nil || rotation.leaseHealthy()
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
	return slugWithHash(subscriptionName)
}

func subscriptionKeyName(subscriptionName string) string {
	return slugWithPrefix(subscriptionName, maasKeyPrefix)
}

func subscriptionLeaseName(subscriptionName string) string {
	return slugWithPrefix(subscriptionName, "autorag-lease-")
}

func SubscriptionRollbackSnapshotName(subscriptionName string) string {
	return slugWithPrefix(subscriptionName, "autorag-maas-rollback-")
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
	return prefix + slug + "-" + suffix
}

func (r *SubscriptionMaaSService) PrepareSubscriptionSecret(
	ctx context.Context,
	namespace string,
	subscriptionName string,
) (*SubscriptionSecretRotation, error) {
	if r.maasBFFClient == nil {
		return nil, ErrMaaSSubscriptionUnavailable
	}
	if err := r.ensureSubscriptionSecretAccess(ctx, namespace, subscriptionName); err != nil {
		return nil, err
	}
	subscriptionName = strings.TrimSpace(subscriptionName)
	unlock, leaseHealthy, err := r.acquireRotationLock(ctx, namespace, subscriptionName)
	if err != nil {
		return nil, fmt.Errorf("failed to coordinate MaaS subscription rotation: %w", err)
	}
	handedOffLock := false
	defer func() {
		if !handedOffLock {
			unlock()
		}
	}()

	if err := r.recoverLifecycle(ctx, namespace, subscriptionName); err != nil {
		return nil, err
	}

	if r.listSubscriptions == nil {
		return nil, ErrMaaSSubscriptionUnavailable
	}
	subscriptions, err := r.listSubscriptions(ctx, namespace)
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
	lifecycleJournal, err := r.ensureLifecycleJournal(ctx, namespace)
	if err != nil {
		return nil, fmt.Errorf("failed to prepare MaaS lifecycle journal: %w", err)
	}

	secretName := SubscriptionSecretName(subscriptionName)
	previousSecret, getErr := r.k8sService.GetSecret(ctx, namespace, secretName)
	if getErr != nil && !errors.Is(getErr, kubernetes.ErrNotFound) {
		return nil, fmt.Errorf("failed to inspect generated MaaS Secret: %w", getErr)
	}
	if previousSecret != nil {
		annotations := previousSecret.GetAnnotations()
		if !generatedSecretOwnedBy(previousSecret, subscriptionName) {
			return nil, fmt.Errorf("%w: %s", ErrMaaSSecretCollision, secretName)
		}
		if annotations[maasRollbackPendingAnnotation] != "" {
			recovered, recoveryErr := r.recoverRollbackRecord(ctx, maasLifecycleRecord{
				Namespace:        namespace,
				SubscriptionName: subscriptionName,
				SecretName:       secretName,
				NewKeyID:         annotations[maasRollbackPendingAnnotation],
				SnapshotName:     SubscriptionRollbackSnapshotName(subscriptionName),
				State:            maasLifecycleStateRollback,
			})
			if recoveryErr != nil {
				return nil, recoveryErr
			}
			if recovered {
				previousSecret, getErr = r.k8sService.GetSecret(ctx, namespace, secretName)
				if getErr != nil && !errors.Is(getErr, kubernetes.ErrNotFound) {
					return nil, fmt.Errorf("failed to inspect restored MaaS Secret: %w", getErr)
				}
				if previousSecret != nil && !generatedSecretOwnedBy(previousSecret, subscriptionName) {
					return nil, fmt.Errorf("%w: %s", ErrMaaSSecretCollision, secretName)
				}
			} else {
				latest, latestErr := r.k8sService.GetSecret(ctx, namespace, secretName)
				if latestErr == nil &&
					latest != nil &&
					latest.Annotations[maasRollbackPendingAnnotation] == annotations[maasRollbackPendingAnnotation] {
					return nil, fmt.Errorf("%w: generated MaaS Secret rollback is still pending", ErrMaaSLifecycleRecoveryPending)
				}
			}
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
		lifecycleJournalUID: func() string {
			if lifecycleJournal == nil {
				return ""
			}
			return string(lifecycleJournal.GetUID())
		}(),
		leaseHealthy: leaseHealthy,
		leaseHolder:  r.holderIdentity,
		unlock:       unlock,
	}
	if previousSecret != nil {
		rotation.PreviousKeyID = previousSecret.Annotations[maasKeyIDAnnotation]
		rotation.SnapshotName = SubscriptionRollbackSnapshotName(subscriptionName)
		if err := r.storeRollbackSnapshot(ctx, rotation, previousSecret); err != nil {
			r.revokePreparedKeyAfterFailure(ctx, rotation, key.ID)
			return nil, fmt.Errorf("failed to store MaaS Secret rollback snapshot: %w", err)
		}
	}

	if r.gatewayResolver == nil {
		r.revokePreparedKeyAfterFailure(ctx, rotation, key.ID)
		return nil, ErrMaaSSubscriptionUnavailable
	}
	if !rotation.leaseHealthy() {
		r.revokePreparedKeyAfterFailure(ctx, rotation, key.ID)
		return nil, fmt.Errorf("%w: MaaS rotation Lease was lost", ErrMaaSSubscriptionUnavailable)
	}
	origin, err := r.gatewayResolver.Resolve(ctx)
	if err != nil {
		r.revokePreparedKeyAfterFailure(ctx, rotation, key.ID)
		return nil, fmt.Errorf("failed to discover MaaS gateway for generated Secret: %w", err)
	}
	// The generated Secret is injected into AutoRAG pipeline components. Those
	// components use this value as the OpenAI-compatible inference origin. The
	// /maas-api path is reserved for MaaS model-discovery/control-plane routes;
	// inference requests use the gateway origin's /v1 endpoints.
	baseURL := "https://" + origin.String()
	secret := generatedSecret(
		secretName,
		namespace,
		subscriptionName,
		key.ID,
		baseURL,
		key.Key,
		previousSecret,
	)
	secret.Annotations[maasLeaseHolderAnnotation] = rotation.leaseHolder
	expectedResourceVersion := ""
	if previousSecret != nil {
		expectedResourceVersion = previousSecret.ResourceVersion
	}
	if !rotation.leaseHealthy() {
		r.revokePreparedKeyAfterFailure(ctx, rotation, key.ID)
		return nil, fmt.Errorf("%w: MaaS rotation Lease was lost", ErrMaaSSubscriptionUnavailable)
	}
	_, err = kubernetes.UpsertSecret(
		ctx,
		r.k8sService,
		namespace,
		secret,
		&expectedResourceVersion,
	)
	if err != nil {
		if applied, verifyErr := r.preparedSecretWriteApplied(ctx, rotation); applied {
			// Kubernetes may have accepted the write before the response was
			// lost. Never revoke a key that the generated Secret now references.
			handedOffLock = true
			return rotation, nil
		} else if verifyErr != nil {
			r.logger.Warn(
				"unable to reconcile ambiguous generated MaaS Secret write",
				"secret_name", rotation.SecretName,
				"error", verifyErr,
			)
			// The write may have succeeded even though both the write response
			// and verification read were inconclusive. Preserve the key and
			// snapshot so the next request can reconcile the Secret before
			// revoking anything.
			r.markRollbackPendingWithFreshContext(ctx, rotation)
			return nil, fmt.Errorf(
				"%w: generated MaaS Secret write outcome is unknown: %v",
				ErrMaaSLifecycleRecoveryPending,
				err,
			)
		}
		r.revokePreparedKeyAfterFailure(ctx, rotation, key.ID)
		return nil, fmt.Errorf("failed to store generated MaaS Secret: %w", err)
	}
	handedOffLock = true
	return rotation, nil
}

func (r *SubscriptionMaaSService) ensureLifecycleJournal(
	ctx context.Context,
	namespace string,
) (*unstructured.Unstructured, error) {
	current, err := r.k8sService.GetResource(
		ctx,
		configMapGVR,
		namespace,
		maasLifecycleConfigMapName,
	)
	if err != nil && !errors.Is(err, kubernetes.ErrNotFound) {
		return nil, err
	}
	if current != nil {
		_, err := r.readLifecycleJournal(ctx, namespace)
		return current, err
	}
	payload, err := json.Marshal(maasLifecycleJournal{})
	if err != nil {
		return nil, err
	}
	created, err := r.k8sService.CreateResource(ctx, configMapGVR, namespace, &unstructured.Unstructured{
		Object: map[string]interface{}{
			"apiVersion": "v1",
			"kind":       "ConfigMap",
			"metadata": map[string]interface{}{
				"name":      maasLifecycleConfigMapName,
				"namespace": namespace,
				"annotations": map[string]interface{}{
					maasLifecycleAnnotation: maasLifecycleValue,
				},
			},
			"data": map[string]interface{}{
				maasLifecycleConfigMapDataKey: string(payload),
			},
		},
	})
	if errors.Is(err, kubernetes.ErrConflict) || apierrors.IsAlreadyExists(err) {
		_, readErr := r.readLifecycleJournal(ctx, namespace)
		if readErr != nil {
			return nil, readErr
		}
		return r.k8sService.GetResource(ctx, configMapGVR, namespace, maasLifecycleConfigMapName)
	}
	return created, err
}

func (r *SubscriptionMaaSService) preparedSecretWriteApplied(
	ctx context.Context,
	rotation *SubscriptionSecretRotation,
) (bool, error) {
	verifyCtx, cancel := maasCleanupContext(ctx)
	defer cancel()
	current, err := r.k8sService.GetSecret(verifyCtx, rotation.Namespace, rotation.SecretName)
	if errors.Is(err, kubernetes.ErrNotFound) || (err == nil && current == nil) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return rotationOwnsGeneratedSecret(current, rotation) &&
		current.Annotations[maasKeyIDAnnotation] == rotation.NewKeyID, nil
}

func (r *SubscriptionMaaSService) revokePreparedKeyAfterFailure(
	ctx context.Context,
	rotation *SubscriptionSecretRotation,
	keyID string,
) {
	cleanupCtx, cancel := maasCleanupContext(ctx)
	defer cancel()
	if err := r.maasBFFClient.RevokeAPIKey(cleanupCtx, keyID); err == nil {
		if rotation != nil && rotation.SnapshotName != "" {
			if snapshotErr := r.deleteRollbackSnapshot(
				cleanupCtx,
				rotation.Namespace,
				rotation.SubscriptionName,
				rotation.SnapshotName,
			); snapshotErr != nil {
				_ = r.appendLifecycleRecord(cleanupCtx, maasLifecycleRecord{
					Namespace:        rotation.Namespace,
					SubscriptionName: rotation.SubscriptionName,
					SecretName:       rotation.SecretName,
					NewKeyID:         keyID,
					SnapshotName:     rotation.SnapshotName,
					State:            maasLifecycleStateSnapshotCleanup,
				})
			}
		}
		return
	} else {
		secretName := ""
		if rotation != nil {
			secretName = rotation.SecretName
		}
		r.logger.Warn(
			"failed to revoke MaaS key after Secret preparation failure",
			"secret_name", secretName,
		)
	}
	journalCtx, journalCancel := maasCleanupContext(ctx)
	defer journalCancel()
	// Keep a durable, credential-free record even when there is no generated
	// Secret to carry an annotation. The journal is retried before the next
	// rotation and is bounded by a size check rather than silently dropping IDs.
	if rotation != nil {
		r.appendPendingLifecycleRecord(journalCtx, rotation, keyID)
		if rotation.PreviousSecret != nil {
			r.updateKeyLifecycleAnnotation(journalCtx, rotation, keyID, false)
		}
	}
}

func (r *SubscriptionMaaSService) ensureSubscriptionSecretAccess(
	ctx context.Context,
	namespace,
	subscriptionName string,
) error {
	for _, verb := range []string{"get", "create", "patch", "delete"} {
		allowed, err := r.k8sService.CanAccessResource(ctx, namespace, verb, "", "secrets", "")
		if err != nil {
			return fmt.Errorf("failed to verify Secret %s permission: %w", verb, err)
		}
		if !allowed {
			return kubernetes.ErrForbidden
		}
	}
	for _, capability := range []struct {
		group    string
		resource string
	}{
		{group: "", resource: "configmaps"},
		{group: "coordination.k8s.io", resource: "leases"},
	} {
		verbs := []string{"get", "create", "patch"}
		if capability.resource == "configmaps" {
			verbs = append(verbs, "delete")
		}
		for _, verb := range verbs {
			resourceName := ""
			if capability.resource == "configmaps" && verb != "create" {
				resourceName = maasLifecycleConfigMapName
			}
			if capability.resource == "leases" {
				resourceName = subscriptionLeaseName(subscriptionName)
			}
			allowed, err := r.k8sService.CanAccessResource(
				ctx,
				namespace,
				verb,
				capability.group,
				capability.resource,
				resourceName,
			)
			if err != nil {
				return fmt.Errorf(
					"failed to verify MaaS lifecycle %s permission: %w",
					capability.resource,
					err,
				)
			}
			if !allowed {
				return kubernetes.ErrForbidden
			}
		}
	}
	return nil
}

func (r *SubscriptionMaaSService) recoverLifecycle(
	ctx context.Context,
	namespace,
	subscriptionName string,
) error {
	journal, err := r.readLifecycleJournal(ctx, namespace)
	if err != nil {
		return fmt.Errorf("failed to read MaaS lifecycle journal: %w", err)
	}
	for _, record := range journal.Records {
		if record.SubscriptionName != subscriptionName {
			continue
		}
		switch record.State {
		case maasLifecycleStatePendingRevocation:
			if err := r.maasBFFClient.RevokeAPIKey(ctx, record.NewKeyID); err == nil {
				if record.SnapshotName != "" {
					if snapshotErr := r.deleteRollbackSnapshot(
						ctx,
						record.Namespace,
						record.SubscriptionName,
						record.SnapshotName,
					); snapshotErr != nil {
						_ = r.appendLifecycleRecord(ctx, maasLifecycleRecord{
							Namespace:        record.Namespace,
							SubscriptionName: record.SubscriptionName,
							SecretName:       record.SecretName,
							NewKeyID:         record.NewKeyID,
							SnapshotName:     record.SnapshotName,
							State:            maasLifecycleStateSnapshotCleanup,
						})
						continue
					}
				}
				_ = r.removeLifecycleRecord(ctx, namespace, record.NewKeyID)
			}
		case maasLifecycleStateRollback:
			recovered, recoveryErr := r.recoverRollbackRecord(ctx, record)
			if recoveryErr != nil {
				return recoveryErr
			}
			if recovered {
				_ = r.removeLifecycleRecord(ctx, namespace, record.NewKeyID)
			}
		case maasLifecycleStateSnapshotCleanup:
			if r.deleteRollbackSnapshot(
				ctx,
				record.Namespace,
				record.SubscriptionName,
				record.SnapshotName,
			) == nil {
				_ = r.removeLifecycleRecord(ctx, namespace, record.NewKeyID)
			}
		}
	}
	return nil
}

func (r *SubscriptionMaaSService) readLifecycleJournal(
	ctx context.Context,
	namespace string,
) (*maasLifecycleJournal, error) {
	configMap, err := r.k8sService.GetResource(ctx, configMapGVR, namespace, maasLifecycleConfigMapName)
	if errors.Is(err, kubernetes.ErrNotFound) || (err == nil && configMap == nil) {
		return &maasLifecycleJournal{}, nil
	}
	if err != nil {
		return nil, err
	}
	if configMap.GetAnnotations()[maasLifecycleAnnotation] != maasLifecycleValue {
		return nil, fmt.Errorf("%w: lifecycle ConfigMap %q is not owned by AutoRAG", ErrMaaSSecretCollision, maasLifecycleConfigMapName)
	}
	rawJournal, found, err := unstructured.NestedString(
		configMap.Object,
		"data",
		maasLifecycleConfigMapDataKey,
	)
	if err != nil {
		return nil, err
	}
	if !found || strings.TrimSpace(rawJournal) == "" {
		return &maasLifecycleJournal{}, nil
	}
	if len(rawJournal) > maxLifecycleJournalBytes-lifecycleJournalReserveBytes {
		return nil, fmt.Errorf("%w: MaaS lifecycle journal is full", ErrMaaSLifecycleRecoveryPending)
	}
	var journal maasLifecycleJournal
	if err := json.Unmarshal([]byte(rawJournal), &journal); err != nil {
		return nil, fmt.Errorf("invalid MaaS lifecycle journal: %w", err)
	}
	if err := validateLifecycleJournal(journal, namespace); err != nil {
		return nil, err
	}
	return &journal, nil
}

func (r *SubscriptionMaaSService) updateLifecycleJournal(
	ctx context.Context,
	namespace string,
	mutate func(*maasLifecycleJournal),
) error {
	var lastErr error
	for attempt := 0; attempt < 5; attempt++ {
		current, err := r.k8sService.GetResource(ctx, configMapGVR, namespace, maasLifecycleConfigMapName)
		if err != nil && !errors.Is(err, kubernetes.ErrNotFound) {
			return err
		}
		if errors.Is(err, kubernetes.ErrNotFound) {
			current = nil
		}
		journal := &maasLifecycleJournal{}
		if current != nil {
			if current.GetAnnotations()[maasLifecycleAnnotation] != maasLifecycleValue {
				return fmt.Errorf(
					"%w: lifecycle ConfigMap %q is not owned by AutoRAG",
					ErrMaaSSecretCollision,
					maasLifecycleConfigMapName,
				)
			}
			if raw, found, nestedErr := unstructured.NestedString(
				current.Object,
				"data",
				maasLifecycleConfigMapDataKey,
			); nestedErr != nil {
				return nestedErr
			} else if found && raw != "" {
				if unmarshalErr := json.Unmarshal([]byte(raw), journal); unmarshalErr != nil {
					return fmt.Errorf("invalid MaaS lifecycle journal: %w", unmarshalErr)
				}
			}
		}
		mutate(journal)
		if err := validateLifecycleJournal(*journal, namespace); err != nil {
			return err
		}
		payload, err := json.Marshal(journal)
		if err != nil {
			return err
		}
		if len(payload) > maxLifecycleJournalBytes-lifecycleJournalReserveBytes {
			return fmt.Errorf("%w: MaaS lifecycle journal is full", ErrMaaSLifecycleRecoveryPending)
		}
		if len(journal.Records) == 0 {
			if current == nil {
				return nil
			}
			lastErr = kubernetes.DeleteResourceWithResourceVersion(
				ctx,
				r.k8sService,
				configMapGVR,
				namespace,
				maasLifecycleConfigMapName,
				current.GetResourceVersion(),
			)
			if lastErr == nil || errors.Is(lastErr, kubernetes.ErrNotFound) || apierrors.IsNotFound(lastErr) {
				return nil
			}
			if !isLifecycleJournalWriteRetryable(lastErr) {
				return lastErr
			}
			continue
		}

		if current == nil {
			object := &unstructured.Unstructured{Object: map[string]interface{}{
				"apiVersion": "v1",
				"kind":       "ConfigMap",
				"metadata": map[string]interface{}{
					"name":      maasLifecycleConfigMapName,
					"namespace": namespace,
					"annotations": map[string]interface{}{
						maasLifecycleAnnotation: maasLifecycleValue,
					},
				},
				"data": map[string]interface{}{
					maasLifecycleConfigMapDataKey: string(payload),
				},
			}}
			lastErr = func() error {
				_, createErr := r.k8sService.CreateResource(ctx, configMapGVR, namespace, object)
				return createErr
			}()
		} else {
			patch, marshalErr := json.Marshal(map[string]interface{}{
				"metadata": map[string]interface{}{
					"resourceVersion": current.GetResourceVersion(),
					"annotations": map[string]string{
						maasLifecycleAnnotation: maasLifecycleValue,
					},
				},
				"data": map[string]string{
					maasLifecycleConfigMapDataKey: string(payload),
				},
			})
			if marshalErr != nil {
				return marshalErr
			}
			_, lastErr = r.k8sService.PatchResource(
				ctx,
				configMapGVR,
				namespace,
				maasLifecycleConfigMapName,
				types.MergePatchType,
				patch,
			)
		}
		if lastErr == nil {
			return nil
		}
		if !isLifecycleJournalWriteRetryable(lastErr) {
			return lastErr
		}
	}
	return lastErr
}

// validateLifecycleJournal provides defense in depth for the user-writable
// coordination record. It binds replay targets to the request namespace and
// AutoRAG's deterministic resource names before any lifecycle mutation. Key
// provenance still requires the protected journal design tracked separately.
func validateLifecycleJournal(journal maasLifecycleJournal, namespace string) error {
	for _, record := range journal.Records {
		if record.Namespace != namespace || strings.TrimSpace(record.Namespace) == "" {
			return fmt.Errorf(
				"%w: lifecycle record namespace %q does not match %q",
				ErrMaaSLifecycleRecoveryPending,
				record.Namespace,
				namespace,
			)
		}
		if strings.TrimSpace(record.SubscriptionName) == "" {
			return fmt.Errorf("%w: lifecycle record subscription is empty", ErrMaaSLifecycleRecoveryPending)
		}
		if record.SubscriptionName != strings.TrimSpace(record.SubscriptionName) {
			return fmt.Errorf(
				"%w: lifecycle record subscription has surrounding whitespace",
				ErrMaaSLifecycleRecoveryPending,
			)
		}
		if record.SecretName != SubscriptionSecretName(record.SubscriptionName) {
			return fmt.Errorf(
				"%w: lifecycle record Secret %q is not the generated Secret for subscription %q",
				ErrMaaSLifecycleRecoveryPending,
				record.SecretName,
				record.SubscriptionName,
			)
		}
		if strings.TrimSpace(record.NewKeyID) == "" {
			return fmt.Errorf("%w: lifecycle record key ID is empty", ErrMaaSLifecycleRecoveryPending)
		}
		switch record.State {
		case maasLifecycleStatePendingRevocation, maasLifecycleStateRollback:
		case maasLifecycleStateSnapshotCleanup:
			if record.SnapshotName == "" {
				return fmt.Errorf(
					"%w: snapshot-cleanup record has no snapshot",
					ErrMaaSLifecycleRecoveryPending,
				)
			}
		default:
			return fmt.Errorf(
				"%w: lifecycle record state %q is unknown",
				ErrMaaSLifecycleRecoveryPending,
				record.State,
			)
		}
		if record.SnapshotName != "" &&
			record.SnapshotName != SubscriptionRollbackSnapshotName(record.SubscriptionName) {
			return fmt.Errorf(
				"%w: lifecycle record snapshot %q is not the generated snapshot for subscription %q",
				ErrMaaSLifecycleRecoveryPending,
				record.SnapshotName,
				record.SubscriptionName,
			)
		}
	}
	return nil
}

func isLifecycleJournalWriteRetryable(err error) bool {
	return errors.Is(err, kubernetes.ErrConflict) ||
		errors.Is(err, kubernetes.ErrNotFound) ||
		apierrors.IsAlreadyExists(err) ||
		apierrors.IsNotFound(err)
}

func (r *SubscriptionMaaSService) appendLifecycleRecord(
	ctx context.Context,
	record maasLifecycleRecord,
) error {
	return r.updateLifecycleJournal(ctx, record.Namespace, func(journal *maasLifecycleJournal) {
		for index := range journal.Records {
			existing := &journal.Records[index]
			if existing.NewKeyID == record.NewKeyID && existing.State == record.State {
				*existing = record
				return
			}
		}
		journal.Records = append(journal.Records, record)
	})
}

func lifecycleRecordForKey(
	rotation *SubscriptionSecretRotation,
	keyID,
	state string,
) maasLifecycleRecord {
	if rotation == nil {
		return maasLifecycleRecord{NewKeyID: keyID, State: state}
	}
	return maasLifecycleRecord{
		Namespace:        rotation.Namespace,
		SubscriptionName: rotation.SubscriptionName,
		SecretName:       rotation.SecretName,
		NewKeyID:         keyID,
		SnapshotName:     rotation.SnapshotName,
		State:            state,
	}
}

func (r *SubscriptionMaaSService) appendPendingLifecycleRecord(
	ctx context.Context,
	rotation *SubscriptionSecretRotation,
	keyID string,
) {
	if rotation == nil || keyID == "" {
		return
	}
	if err := r.appendLifecycleRecord(
		ctx,
		lifecycleRecordForKey(rotation, keyID, maasLifecycleStatePendingRevocation),
	); err != nil {
		r.logger.Error(
			"failed to persist pending MaaS key revocation",
			"secret_name", rotation.SecretName,
			"error", err,
		)
	}
}

func (r *SubscriptionMaaSService) removeLifecycleRecord(
	ctx context.Context,
	namespace,
	keyID string,
) error {
	return r.updateLifecycleJournal(ctx, namespace, func(journal *maasLifecycleJournal) {
		remaining := journal.Records[:0]
		for _, record := range journal.Records {
			if record.NewKeyID != keyID {
				remaining = append(remaining, record)
			}
		}
		journal.Records = remaining
	})
}

func (r *SubscriptionMaaSService) storeRollbackSnapshot(
	ctx context.Context,
	rotation *SubscriptionSecretRotation,
	previous *v1.Secret,
) error {
	if rotation == nil || previous == nil {
		return nil
	}
	snapshotName := rotation.SnapshotName
	if snapshotName == "" {
		snapshotName = SubscriptionRollbackSnapshotName(rotation.SubscriptionName)
		rotation.SnapshotName = snapshotName
	}
	current, err := r.k8sService.GetSecret(ctx, rotation.Namespace, snapshotName)
	if err != nil && !errors.Is(err, kubernetes.ErrNotFound) {
		return err
	}
	if current != nil &&
		(current.Annotations[maasRollbackSnapshotAnnotation] != maasRollbackSnapshotValue ||
			current.Annotations[maasSubscriptionAnnotation] != rotation.SubscriptionName) {
		return fmt.Errorf("%w: rollback snapshot %q is not owned by AutoRAG", ErrMaaSSecretCollision, snapshotName)
	}
	snapshot := previous.DeepCopy()
	snapshot.Name = snapshotName
	snapshot.Namespace = rotation.Namespace
	snapshot.ResourceVersion = ""
	snapshot.UID = ""
	snapshot.CreationTimestamp = metav1.Time{}
	snapshot.ManagedFields = nil
	snapshot.OwnerReferences = nil
	if rotation.lifecycleJournalUID != "" {
		snapshot.OwnerReferences = []metav1.OwnerReference{{
			APIVersion: "v1",
			Kind:       "ConfigMap",
			Name:       maasLifecycleConfigMapName,
			UID:        types.UID(rotation.lifecycleJournalUID),
		}}
	}
	snapshot.Labels = nil
	snapshot.Annotations = map[string]string{
		maasRollbackSnapshotAnnotation: maasRollbackSnapshotValue,
		maasGeneratedAnnotation:        maasGeneratedValue,
		maasSubscriptionAnnotation:     rotation.SubscriptionName,
		maasKeyIDAnnotation:            rotation.PreviousKeyID,
	}
	for _, annotation := range []string{
		maasPendingRevocationsAnnotation,
		maasRevokedKeysAnnotation,
	} {
		if value := previous.Annotations[annotation]; value != "" {
			snapshot.Annotations[annotation] = value
		}
	}
	snapshot.Data = map[string][]byte{
		"MAAS_BASE_URL": append([]byte(nil), previous.Data["MAAS_BASE_URL"]...),
		"MAAS_API_KEY":  append([]byte(nil), previous.Data["MAAS_API_KEY"]...),
	}
	snapshot.StringData = nil
	snapshot.Type = v1.SecretTypeOpaque
	snapshot.Annotations[maasKeyIDAnnotation] = rotation.PreviousKeyID
	expectedResourceVersion := ""
	if current != nil {
		expectedResourceVersion = current.ResourceVersion
	}
	_, err = kubernetes.UpsertSecret(ctx, r.k8sService, rotation.Namespace, snapshot, &expectedResourceVersion)
	return err
}

func (r *SubscriptionMaaSService) deleteRollbackSnapshot(
	ctx context.Context,
	namespace,
	subscriptionName,
	snapshotName string,
) error {
	if snapshotName == "" {
		return nil
	}
	snapshot, err := r.k8sService.GetSecret(ctx, namespace, snapshotName)
	if errors.Is(err, kubernetes.ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if snapshot == nil {
		return nil
	}
	if snapshot.Annotations[maasRollbackSnapshotAnnotation] != maasRollbackSnapshotValue ||
		snapshot.Annotations[maasSubscriptionAnnotation] != subscriptionName {
		return fmt.Errorf("%w: rollback snapshot %q is not owned by AutoRAG", ErrMaaSSecretCollision, snapshotName)
	}
	return kubernetes.DeleteResourceWithResourceVersion(
		ctx,
		r.k8sService,
		secretGVR,
		snapshot.Namespace,
		snapshot.Name,
		snapshot.ResourceVersion,
	)
}

func (r *SubscriptionMaaSService) recoverRollbackRecord(
	ctx context.Context,
	record maasLifecycleRecord,
) (bool, error) {
	current, err := r.k8sService.GetSecret(ctx, record.Namespace, record.SecretName)
	if err != nil && !errors.Is(err, kubernetes.ErrNotFound) {
		return false, fmt.Errorf("%w: unable to inspect generated MaaS Secret", ErrMaaSLifecycleRecoveryPending)
	}
	if errors.Is(err, kubernetes.ErrNotFound) {
		current = nil
	}
	if current != nil && !generatedSecretOwnedBy(current, record.SubscriptionName) {
		return false, fmt.Errorf(
			"%w: generated MaaS Secret %q ownership could not be verified",
			ErrMaaSSecretCollision,
			record.SecretName,
		)
	}

	if current != nil && current.Annotations[maasKeyIDAnnotation] != record.NewKeyID {
		if revokeErr := r.maasBFFClient.RevokeAPIKey(ctx, record.NewKeyID); revokeErr != nil {
			return false, nil
		}
		if snapshotErr := r.deleteRollbackSnapshot(
			ctx,
			record.Namespace,
			record.SubscriptionName,
			record.SnapshotName,
		); snapshotErr != nil {
			_ = r.appendLifecycleRecord(ctx, maasLifecycleRecord{
				Namespace:        record.Namespace,
				SubscriptionName: record.SubscriptionName,
				SecretName:       record.SecretName,
				NewKeyID:         record.NewKeyID,
				SnapshotName:     record.SnapshotName,
				State:            maasLifecycleStateSnapshotCleanup,
			})
			return false, nil
		}
		return true, nil
	}

	if record.SnapshotName == "" {
		if current != nil {
			if err := kubernetes.DeleteResourceWithResourceVersion(
				ctx,
				r.k8sService,
				secretGVR,
				record.Namespace,
				record.SecretName,
				current.GetResourceVersion(),
			); err != nil {
				return false, fmt.Errorf("%w: unable to delete generated MaaS Secret", ErrMaaSLifecycleRecoveryPending)
			}
		}
		if err := r.maasBFFClient.RevokeAPIKey(ctx, record.NewKeyID); err != nil {
			return false, nil
		}
		return true, nil
	}

	snapshot, snapshotErr := r.k8sService.GetSecret(ctx, record.Namespace, record.SnapshotName)
	if errors.Is(snapshotErr, kubernetes.ErrNotFound) {
		if current == nil {
			if revokeErr := r.maasBFFClient.RevokeAPIKey(ctx, record.NewKeyID); revokeErr == nil {
				return true, nil
			}
		}
		return false, fmt.Errorf(
			"%w: rollback snapshot %q is unavailable",
			ErrMaaSLifecycleRecoveryPending,
			record.SnapshotName,
		)
	}
	if snapshotErr != nil {
		return false, fmt.Errorf("%w: unable to read rollback snapshot", ErrMaaSLifecycleRecoveryPending)
	}
	if snapshot == nil ||
		snapshot.Annotations[maasRollbackSnapshotAnnotation] != maasRollbackSnapshotValue ||
		snapshot.Annotations[maasSubscriptionAnnotation] != record.SubscriptionName {
		return false, fmt.Errorf(
			"%w: rollback snapshot %q ownership could not be verified",
			ErrMaaSLifecycleRecoveryPending,
			record.SnapshotName,
		)
	}

	snapshotKeyID := snapshot.Annotations[maasKeyIDAnnotation]
	previousKeyRevoked := containsKeyID(
		snapshot.Annotations,
		maasRevokedKeysAnnotation,
		snapshotKeyID,
	)
	if current != nil {
		previousKeyRevoked =
			previousKeyRevoked ||
				containsKeyID(current.Annotations, maasRevokedKeysAnnotation, snapshotKeyID)
	}
	if previousKeyRevoked {
		if current == nil {
			return false, fmt.Errorf(
				"%w: rollback snapshot %q contains a revoked key",
				ErrMaaSLifecycleRecoveryPending,
				record.SnapshotName,
			)
		}
		if snapshotErr := r.deleteRollbackSnapshot(
			ctx,
			record.Namespace,
			record.SubscriptionName,
			record.SnapshotName,
		); snapshotErr != nil {
			_ = r.appendLifecycleRecord(ctx, maasLifecycleRecord{
				Namespace:        record.Namespace,
				SubscriptionName: record.SubscriptionName,
				SecretName:       record.SecretName,
				NewKeyID:         record.NewKeyID,
				SnapshotName:     record.SnapshotName,
				State:            maasLifecycleStateSnapshotCleanup,
			})
			return false, nil
		}
		// The live generated Secret already has the only known usable key. Do not
		// restore a snapshot whose previous credential is known to be revoked.
		return true, nil
	}

	if current == nil {
		restored := snapshot.DeepCopy()
		restored.Name = record.SecretName
		restored.Namespace = record.Namespace
		restored.ResourceVersion = ""
		restored.UID = ""
		restored.CreationTimestamp = metav1.Time{}
		restored.ManagedFields = nil
		restored.OwnerReferences = nil
		restored.Annotations = cloneAnnotations(snapshot.Annotations)
		delete(restored.Annotations, maasRollbackSnapshotAnnotation)
		delete(restored.Annotations, maasRollbackPendingAnnotation)
		expectedResourceVersion := ""
		if _, err := kubernetes.UpsertSecret(
			ctx,
			r.k8sService,
			record.Namespace,
			restored,
			&expectedResourceVersion,
		); err != nil {
			return false, fmt.Errorf("%w: unable to restore generated MaaS Secret", ErrMaaSLifecycleRecoveryPending)
		}
	} else {
		patch, patchErr := restoreSecretPatch(
			snapshot,
			current.Annotations,
			current.GetResourceVersion(),
		)
		if patchErr != nil {
			return false, fmt.Errorf("%w: unable to encode generated MaaS Secret rollback", ErrMaaSLifecycleRecoveryPending)
		}
		if _, patchErr = r.k8sService.PatchResource(
			ctx,
			secretGVR,
			record.Namespace,
			record.SecretName,
			types.MergePatchType,
			patch,
		); patchErr != nil {
			return false, fmt.Errorf("%w: unable to restore generated MaaS Secret", ErrMaaSLifecycleRecoveryPending)
		}
	}

	if revokeErr := r.maasBFFClient.RevokeAPIKey(ctx, record.NewKeyID); revokeErr != nil {
		_ = r.appendLifecycleRecord(ctx, maasLifecycleRecord{
			Namespace:        record.Namespace,
			SubscriptionName: record.SubscriptionName,
			SecretName:       record.SecretName,
			NewKeyID:         record.NewKeyID,
			SnapshotName:     record.SnapshotName,
			State:            maasLifecycleStatePendingRevocation,
		})
		return false, fmt.Errorf("%w: unable to revoke rolled-back MaaS key", ErrMaaSLifecycleRecoveryPending)
	}
	if snapshotErr := r.deleteRollbackSnapshot(
		ctx,
		record.Namespace,
		record.SubscriptionName,
		record.SnapshotName,
	); snapshotErr != nil {
		_ = r.appendLifecycleRecord(ctx, maasLifecycleRecord{
			Namespace:        record.Namespace,
			SubscriptionName: record.SubscriptionName,
			SecretName:       record.SecretName,
			NewKeyID:         record.NewKeyID,
			SnapshotName:     record.SnapshotName,
			State:            maasLifecycleStateSnapshotCleanup,
		})
		return false, nil
	}
	return true, nil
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

func generatedSecretOwnedBy(secret *v1.Secret, subscriptionName string) bool {
	if secret == nil {
		return false
	}
	return secret.Annotations[maasGeneratedAnnotation] == maasGeneratedValue &&
		secret.Annotations[maasSubscriptionAnnotation] == subscriptionName &&
		strings.TrimSpace(secret.Annotations[maasKeyIDAnnotation]) != ""
}

func rotationOwnsGeneratedSecret(
	secret *v1.Secret,
	rotation *SubscriptionSecretRotation,
) bool {
	if rotation == nil || !generatedSecretOwnedBy(secret, rotation.SubscriptionName) {
		return false
	}
	return rotation.leaseHolder == "" ||
		secret.Annotations[maasLeaseHolderAnnotation] == rotation.leaseHolder
}

func (r *SubscriptionMaaSService) FinalizeSubscriptionSecret(ctx context.Context, rotation *SubscriptionSecretRotation) {
	if rotation == nil {
		return
	}
	cleanupCtx, cancel := maasCleanupContext(ctx)
	defer cancel()
	ctx = cleanupCtx
	defer releaseRotation(rotation)
	if !rotationLeaseHealthy(rotation) {
		r.appendPendingLifecycleRecord(ctx, rotation, rotation.PreviousKeyID)
		return
	}
	if rotation.PreviousKeyID == "" || r.maasBFFClient == nil {
		return
	}

	current, err := r.k8sService.GetSecret(ctx, rotation.Namespace, rotation.SecretName)
	if err != nil && !errors.Is(err, kubernetes.ErrNotFound) {
		// Do not revoke a key while Kubernetes cannot confirm which
		// credential the shared Secret references.
		r.logger.Warn("unable to verify generated MaaS Secret before previous-key revocation", "secret_name", rotation.SecretName)
		retryCtx, retryCancel := maasCleanupContext(ctx)
		r.appendPendingLifecycleRecord(retryCtx, rotation, rotation.PreviousKeyID)
		retryCancel()
		return
	}
	if current != nil && !rotationOwnsGeneratedSecret(current, rotation) {
		r.logger.Warn(
			"refusing to finalize a generated MaaS Secret with mismatched ownership",
			"secret_name", rotation.SecretName,
		)
		return
	}
	if current != nil && current.Annotations[maasKeyIDAnnotation] != rotation.NewKeyID {
		// A newer rotation owns the Secret. Its finalize/rollback path owns
		// revoking the previous key; this request must not revoke a credential
		// that the newer request may still need.
		return
	}
	if current != nil && containsKeyID(current.Annotations, maasRevokedKeysAnnotation, rotation.PreviousKeyID) {
		return
	}
	if err := r.maasBFFClient.RevokeAPIKey(ctx, rotation.PreviousKeyID); err != nil {
		// The pipeline already references the new Secret. A cleanup failure must
		// not turn a successful run into a user-visible failure. The pending
		// annotation and credential-free journal make the failure retryable on
		// the next rotation.
		r.logger.Warn("failed to revoke previous MaaS subscription key", "secret_name", rotation.SecretName)
		retryCtx, retryCancel := maasCleanupContext(ctx)
		r.appendPendingLifecycleRecord(retryCtx, rotation, rotation.PreviousKeyID)
		r.updateKeyLifecycleAnnotation(retryCtx, rotation, rotation.PreviousKeyID, false)
		retryCancel()
		return
	}
	r.updateKeyLifecycleAnnotation(ctx, rotation, rotation.PreviousKeyID, true)
	_ = r.removeLifecycleRecord(ctx, rotation.Namespace, rotation.PreviousKeyID)
	if rotation.SnapshotName != "" {
		if err := r.deleteRollbackSnapshot(
			ctx,
			rotation.Namespace,
			rotation.SubscriptionName,
			rotation.SnapshotName,
		); err != nil {
			_ = r.appendLifecycleRecord(ctx, maasLifecycleRecord{
				Namespace:        rotation.Namespace,
				SubscriptionName: rotation.SubscriptionName,
				SecretName:       rotation.SecretName,
				NewKeyID:         rotation.PreviousKeyID,
				SnapshotName:     rotation.SnapshotName,
				State:            maasLifecycleStateSnapshotCleanup,
			})
		}
	}
}

func (r *SubscriptionMaaSService) RollbackSubscriptionSecret(ctx context.Context, rotation *SubscriptionSecretRotation) {
	if rotation == nil {
		return
	}
	cleanupCtx, cancel := maasCleanupContext(ctx)
	defer cancel()
	ctx = cleanupCtx
	defer releaseRotation(rotation)
	if !rotationLeaseHealthy(rotation) {
		r.markRollbackPendingWithFreshContext(ctx, rotation)
		return
	}

	current, err := r.k8sService.GetSecret(ctx, rotation.Namespace, rotation.SecretName)
	if err != nil && !errors.Is(err, kubernetes.ErrNotFound) {
		r.logger.Warn(
			"unable to verify generated MaaS Secret during rollback; retaining new key",
			"secret_name", rotation.SecretName,
		)
		r.markRollbackPendingWithFreshContext(ctx, rotation)
		return
	}
	if errors.Is(err, kubernetes.ErrNotFound) || current == nil {
		// If a prior Secret existed, the durable snapshot is the only safe
		// source for restoring it after a process or pod restart.
		if rotation.PreviousSecret != nil {
			r.markRollbackPendingWithFreshContext(ctx, rotation)
			return
		}
		r.revokeRolledBackKey(ctx, rotation)
		return
	}
	if !rotationOwnsGeneratedSecret(current, rotation) {
		r.logger.Warn(
			"refusing to roll back a generated MaaS Secret with mismatched ownership",
			"secret_name", rotation.SecretName,
		)
		r.markRollbackPendingWithFreshContext(ctx, rotation)
		return
	}
	if current.Annotations[maasKeyIDAnnotation] != rotation.NewKeyID {
		// A newer rotation owns the Secret. Do not revoke this key here: it
		// may be the newer rotation's previous credential. Record it for a
		// later retry instead, preserving availability across replicas.
		r.appendPendingLifecycleRecord(ctx, rotation, rotation.NewKeyID)
		return
	}

	// Another BFF replica may have revoked the previous key while this
	// rotation was in flight. Restoring it would leave the shared Secret
	// pointing at a known-invalid credential, so preserve the current key.
	if rotation.PreviousKeyID != "" &&
		containsKeyID(current.Annotations, maasRevokedKeysAnnotation, rotation.PreviousKeyID) {
		r.logger.Warn(
			"skipping MaaS Secret rollback because the previous key was already revoked",
			"secret_name", rotation.SecretName,
		)
		_ = r.deleteRollbackSnapshot(
			ctx,
			rotation.Namespace,
			rotation.SubscriptionName,
			rotation.SnapshotName,
		)
		return
	}

	if rotation.PreviousSecret == nil {
		if err := kubernetes.DeleteResourceWithResourceVersion(
			ctx,
			r.k8sService,
			secretGVR,
			rotation.Namespace,
			rotation.SecretName,
			current.GetResourceVersion(),
		); err != nil {
			r.logger.Warn("failed to delete generated MaaS Secret during rollback", "secret_name", rotation.SecretName)
			r.markRollbackPendingWithFreshContext(ctx, rotation)
			return
		}
		r.revokeRolledBackKey(ctx, rotation)
		return
	}

	patch, patchErr := restoreSecretPatch(
		rotation.PreviousSecret,
		current.Annotations,
		current.GetResourceVersion(),
	)
	if patchErr != nil {
		r.logger.Warn("failed to encode generated MaaS Secret rollback", "secret_name", rotation.SecretName)
		r.markRollbackPendingWithFreshContext(ctx, rotation)
		return
	}
	if _, patchErr := r.k8sService.PatchResource(
		ctx,
		secretGVR,
		rotation.Namespace,
		rotation.SecretName,
		types.MergePatchType,
		patch,
	); patchErr != nil {
		r.logger.Warn("failed to restore generated MaaS Secret during rollback", "secret_name", rotation.SecretName)
		r.markRollbackPendingWithFreshContext(ctx, rotation)
		return
	}
	r.revokeRolledBackKey(ctx, rotation)
}

func (r *SubscriptionMaaSService) revokeRolledBackKey(
	ctx context.Context,
	rotation *SubscriptionSecretRotation,
) {
	if rotation == nil || r.maasBFFClient == nil {
		return
	}
	if err := r.maasBFFClient.RevokeAPIKey(ctx, rotation.NewKeyID); err != nil {
		r.logger.Warn("failed to revoke new MaaS subscription key during rollback", "secret_name", rotation.SecretName)
		recoveryCtx, cancel := maasCleanupContext(ctx)
		defer cancel()
		r.appendPendingLifecycleRecord(recoveryCtx, rotation, rotation.NewKeyID)
		return
	}
	r.updateKeyLifecycleAnnotation(ctx, rotation, rotation.NewKeyID, true)
	_ = r.removeLifecycleRecord(ctx, rotation.Namespace, rotation.NewKeyID)
	if rotation.SnapshotName != "" {
		if err := r.deleteRollbackSnapshot(
			ctx,
			rotation.Namespace,
			rotation.SubscriptionName,
			rotation.SnapshotName,
		); err != nil {
			_ = r.appendLifecycleRecord(ctx, maasLifecycleRecord{
				Namespace:        rotation.Namespace,
				SubscriptionName: rotation.SubscriptionName,
				SecretName:       rotation.SecretName,
				NewKeyID:         rotation.NewKeyID,
				SnapshotName:     rotation.SnapshotName,
				State:            maasLifecycleStateSnapshotCleanup,
			})
		}
	}
}

func (r *SubscriptionMaaSService) markRollbackPending(ctx context.Context, rotation *SubscriptionSecretRotation) {
	if rotation == nil {
		return
	}
	if err := r.appendLifecycleRecord(
		ctx,
		lifecycleRecordForKey(rotation, rotation.NewKeyID, maasLifecycleStateRollback),
	); err != nil {
		r.logger.Error(
			"failed to persist MaaS rollback recovery state",
			"secret_name", rotation.SecretName,
			"error", err,
		)
	}
	current, err := r.k8sService.GetSecret(ctx, rotation.Namespace, rotation.SecretName)
	if err != nil ||
		current == nil ||
		!rotationOwnsGeneratedSecret(current, rotation) ||
		current.Annotations[maasKeyIDAnnotation] != rotation.NewKeyID {
		return
	}
	annotations := cloneAnnotations(current.Annotations)
	annotations[maasRollbackPendingAnnotation] = rotation.NewKeyID
	expectedUID := current.UID
	if _, err := r.patchSecretAnnotationsWithRetry(
		ctx,
		current,
		annotations,
		func(refreshed *v1.Secret) bool {
			return refreshed.UID == expectedUID &&
				rotationOwnsGeneratedSecret(refreshed, rotation) &&
				refreshed.Annotations[maasKeyIDAnnotation] == rotation.NewKeyID
		},
	); err != nil {
		r.logger.Warn("failed to persist MaaS rollback recovery state", "secret_name", rotation.SecretName)
	}
}

// markRollbackPendingWithFreshContext keeps recovery persistence independent of
// the bounded Secret mutation that may have consumed the original cleanup
// deadline. maasCleanupContext intentionally removes cancellation from its
// parent before applying a new bounded deadline.
func (r *SubscriptionMaaSService) markRollbackPendingWithFreshContext(
	ctx context.Context,
	rotation *SubscriptionSecretRotation,
) {
	recoveryCtx, cancel := maasCleanupContext(ctx)
	defer cancel()
	r.markRollbackPending(recoveryCtx, rotation)
}

func (r *SubscriptionMaaSService) retryPendingRevocations(ctx context.Context, secret *v1.Secret) *v1.Secret {
	if secret == nil || r.maasBFFClient == nil {
		return secret
	}
	pending := keyIDsFromAnnotation(secret.Annotations, maasPendingRevocationsAnnotation)
	if len(pending) == 0 {
		return secret
	}
	revokedByThisAttempt := make([]string, 0, len(pending))
	changed := false
	for _, keyID := range pending {
		if err := r.maasBFFClient.RevokeAPIKey(ctx, keyID); err != nil {
			continue
		}
		revokedByThisAttempt = appendKeyID(revokedByThisAttempt, keyID)
		_ = r.removeLifecycleRecord(ctx, secret.Namespace, keyID)
		changed = true
	}
	if !changed {
		return secret
	}
	expectedUID := secret.UID
	expectedSubscription := secret.Annotations[maasSubscriptionAnnotation]
	expectedKeyID := secret.Annotations[maasKeyIDAnnotation]
	updated, err := r.patchPendingRevocationAnnotationsWithRetry(
		ctx,
		secret,
		revokedByThisAttempt,
		func(refreshed *v1.Secret) bool {
			return refreshed.UID == expectedUID &&
				refreshed.Annotations[maasGeneratedAnnotation] == maasGeneratedValue &&
				refreshed.Annotations[maasSubscriptionAnnotation] == expectedSubscription &&
				refreshed.Annotations[maasKeyIDAnnotation] == expectedKeyID
		},
	)
	if err != nil {
		r.logger.Warn("failed to persist MaaS key revocation retry state", "secret_name", secret.Name)
		return secret
	}
	return updated
}

func (r *SubscriptionMaaSService) patchPendingRevocationAnnotationsWithRetry(
	ctx context.Context,
	secret *v1.Secret,
	revokedKeyIDs []string,
	validate func(*v1.Secret) bool,
) (*v1.Secret, error) {
	current := secret
	for attempt := 0; attempt < 3; attempt++ {
		annotations := cloneAnnotations(current.Annotations)
		pending := keyIDsFromAnnotation(annotations, maasPendingRevocationsAnnotation)
		revoked := keyIDsFromAnnotation(annotations, maasRevokedKeysAnnotation)
		for _, keyID := range revokedKeyIDs {
			pending = removeKeyID(pending, keyID)
			revoked = appendKeyID(revoked, keyID)
		}
		setKeyIDsAnnotation(annotations, maasPendingRevocationsAnnotation, pending)
		setKeyIDsAnnotation(annotations, maasRevokedKeysAnnotation, revoked)

		updated, err := r.patchSecretAnnotations(ctx, current, annotations)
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
		if validate != nil && !validate(refreshed) {
			return nil, fmt.Errorf("%w: generated MaaS Secret identity changed during annotation update", ErrMaaSSecretCollision)
		}
		current = refreshed
	}
	return nil, fmt.Errorf("failed to patch pending MaaS revocations after resource conflicts")
}

func (r *SubscriptionMaaSService) updateKeyLifecycleAnnotation(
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
			pending = appendPendingKeyID(pending, keyID)
		}
		setKeyIDsAnnotation(annotations, maasPendingRevocationsAnnotation, pending)
		setKeyIDsAnnotation(annotations, maasRevokedKeysAnnotation, revokedIDs)
		if _, err := r.patchSecretAnnotations(ctx, current, annotations); err == nil {
			if revoked {
				_ = r.removeLifecycleRecord(ctx, rotation.Namespace, keyID)
			} else {
				r.appendPendingLifecycleRecord(ctx, rotation, keyID)
			}
			return
		} else if !errors.Is(err, kubernetes.ErrConflict) {
			break
		}
	}
	r.logger.Warn("failed to persist MaaS key lifecycle state", "secret_name", rotation.SecretName)
}

func (r *SubscriptionMaaSService) patchSecretAnnotations(
	ctx context.Context,
	secret *v1.Secret,
	annotations map[string]string,
) (*v1.Secret, error) {
	annotationPatch := annotationMergePatch(secret.Annotations, annotations)
	patch, err := json.Marshal(map[string]interface{}{
		"metadata": map[string]interface{}{
			"annotations":     annotationPatch,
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

func (r *SubscriptionMaaSService) patchSecretAnnotationsWithRetry(
	ctx context.Context,
	secret *v1.Secret,
	annotations map[string]string,
	validate func(*v1.Secret) bool,
) (*v1.Secret, error) {
	current := secret
	desired := annotations
	changedKeys := make(map[string]struct{})
	for key, value := range annotations {
		if secret.Annotations[key] != value {
			changedKeys[key] = struct{}{}
		}
	}
	for key := range secret.Annotations {
		if _, ok := annotations[key]; !ok {
			changedKeys[key] = struct{}{}
		}
	}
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
		if validate != nil && !validate(refreshed) {
			return nil, fmt.Errorf("%w: generated MaaS Secret identity changed during annotation update", ErrMaaSSecretCollision)
		}
		merged := cloneAnnotations(refreshed.Annotations)
		for key := range changedKeys {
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
		result = appendPendingKeyID(result, id)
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

func appendPendingKeyID(ids []string, keyID string) []string {
	if keyID == "" || containsString(ids, keyID) {
		return ids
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
	snapshot *v1.Secret,
	liveAnnotations map[string]string,
	resourceVersion string,
) ([]byte, error) {
	converted, err := runtime.DefaultUnstructuredConverter.ToUnstructured(snapshot)
	if err != nil {
		return nil, err
	}
	delete(converted, "metadata")
	annotations := cloneAnnotations(snapshot.Annotations)
	delete(annotations, maasRollbackSnapshotAnnotation)
	delete(annotations, maasRollbackPendingAnnotation)
	for _, key := range []string{maasPendingRevocationsAnnotation, maasRevokedKeysAnnotation} {
		if value := liveAnnotations[key]; value != "" {
			annotations[key] = value
		} else {
			delete(annotations, key)
		}
	}
	annotationPatch := annotationMergePatch(liveAnnotations, annotations)
	return json.Marshal(map[string]interface{}{
		"data":       converted["data"],
		"stringData": nil,
		"metadata": map[string]interface{}{
			"annotations":     annotationPatch,
			"resourceVersion": resourceVersion,
		},
		"type":      snapshot.Type,
		"immutable": snapshot.Immutable,
	})
}

func annotationMergePatch(current, desired map[string]string) map[string]interface{} {
	patch := make(map[string]interface{}, len(desired))
	for key, value := range desired {
		patch[key] = value
	}
	for key := range current {
		if _, ok := desired[key]; !ok {
			patch[key] = nil
		}
	}
	return patch
}
