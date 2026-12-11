package repositories

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	maas "github.com/opendatahub-io/autorag-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/autorag-library/bff/internal/models"
	kubernetes "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
	v1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

var (
	ErrMaaSCredentialValidation     = errors.New("MaaS credential validation failed")
	ErrMaaSSubscriptionUnavailable  = errors.New("MaaS subscription automation is unavailable")
	ErrMaaSSubscriptionNotFound     = errors.New("MaaS subscription not found")
	ErrMaaSSecretCollision          = errors.New("generated MaaS Secret name is already in use")
	ErrMaaSGeneratedSecretManual    = errors.New("generated MaaS Secret requires a subscription selector")
	ErrMaaSLifecycleRecoveryPending = errors.New("MaaS subscription lifecycle recovery is pending")
	ErrMaaSKeySearchBudgetExceeded  = errors.New("MaaS API-key search exceeded its safety budget")
	ErrMaaSKeySearchInvalidPage     = errors.New("MaaS API-key search returned invalid pagination")
	errMaaSKeyNotFound              = errors.New("no matching MaaS key found")
)

const (
	maasGeneratedAnnotation    = "autorag.opendatahub.io/maas-generated"
	maasSubscriptionAnnotation = "autorag.opendatahub.io/maas-subscription"
	maasKeyIDAnnotation        = "autorag.opendatahub.io/maas-key-id"
	// These legacy markers remain readable so old snapshot Secrets stay hidden
	// from connection lists during the fresh-resource migration.
	maasRollbackSnapshotAnnotation = "autorag.opendatahub.io/maas-rollback-snapshot"
	maasRollbackSnapshotValue      = "true"
	maasGeneratedValue             = "true"
	maasSecretPrefix               = "autorag-maas-"
	maasKeyPrefix                  = "autorag-maas-key-"
)

var nonDNSCharacters = regexp.MustCompile(`[^a-z0-9-]+`)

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

func NewMaaSRepository(
	logger *slog.Logger,
	maasClient maas.MaaSClientInterface,
	k8sService kubernetes.Service,
	resolvers ...maas.GatewayHostResolver,
) *MaaSRepository {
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
		keySearchSlots:  make(chan struct{}, maxConcurrentKeySearches),
	}
	repository.connection.listSubscriptions = repository.ListSubscriptions
	return repository
}

func firstGatewayResolver(resolvers []maas.GatewayHostResolver) maas.GatewayHostResolver {
	if len(resolvers) > 0 {
		return resolvers[0]
	}
	return nil
}

// GetMaaSModels reads manually configured credentials. Subscription-generated
// credentials must use the subscription path so its access checks remain applied.
func (r *MaaSRepository) GetMaaSModels(
	ctx context.Context,
	namespace,
	secretName string,
) (*models.MaaSModelsData, error) {
	secret, err := r.k8sService.GetSecret(ctx, namespace, secretName)
	if err != nil {
		return nil, fmt.Errorf("failed to get secret %q: %w", secretName, err)
	}
	if secret == nil {
		return nil, fmt.Errorf("secret %q not found in namespace %q", secretName, namespace)
	}
	if err := validateManualMaaSSecret(secret); err != nil {
		return nil, err
	}

	baseURL := strings.TrimSpace(string(secret.Data["MAAS_BASE_URL"]))
	apiKey := strings.TrimSpace(string(secret.Data["MAAS_API_KEY"]))
	if baseURL == "" || apiKey == "" {
		return nil, fmt.Errorf(
			"secret %q must contain non-empty MAAS_BASE_URL and MAAS_API_KEY: %w",
			secretName,
			ErrMaaSCredentialValidation,
		)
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
		model := models.MaaSModel{ID: native.ID, OwnedBy: native.OwnedBy, Ready: native.Ready}
		if native.ModelDetails != nil {
			model.DisplayName = native.ModelDetails.DisplayName
			model.Description = native.ModelDetails.Description
		}
		result = append(result, model)
	}
	return &models.MaaSModelsData{Models: result}, nil
}

func (r *MaaSRepository) PrepareSubscriptionSecret(
	ctx context.Context,
	namespace,
	subscriptionName string,
) (*SubscriptionSecretRotation, error) {
	return r.connection.PrepareSubscriptionSecret(ctx, namespace, subscriptionName)
}

func (r *MaaSRepository) PrepareSecretForRetry(
	ctx context.Context,
	namespace,
	secretName string,
) error {
	return r.connection.PrepareSecretForRetry(ctx, namespace, secretName)
}

func (r *MaaSRepository) ValidateManualSecret(
	ctx context.Context,
	namespace,
	secretName string,
) error {
	return r.connection.ValidateManualSecret(ctx, namespace, secretName)
}

func (r *MaaSRepository) MaaSConnectionService() MaaSConnectionService {
	return r.connection
}

func (r *MaaSRepository) ListSubscriptions(
	ctx context.Context,
	namespace string,
) ([]models.MaaSSubscription, error) {
	if r.maasBFFClient == nil {
		return nil, ErrMaaSSubscriptionUnavailable
	}
	principal, err := principalFromContext(ctx, r.k8sService)
	if err != nil {
		return nil, err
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
		subscription.Name = strings.TrimSpace(subscription.Name)
		if strings.TrimSpace(subscription.DisplayName) == "" {
			subscription.DisplayName = subscription.Name
		}
		subscription.SecretName = SubscriptionSecretNameForPrincipal(subscription.Name, namespace, principal)
		normalized = append(normalized, subscription)
	}
	sort.SliceStable(normalized, func(i, j int) bool {
		if normalized[i].Priority != normalized[j].Priority {
			return normalized[i].Priority > normalized[j].Priority
		}
		if normalized[i].DisplayName != normalized[j].DisplayName {
			return normalized[i].DisplayName < normalized[j].DisplayName
		}
		return normalized[i].Name < normalized[j].Name
	})
	return normalized, nil
}

func (r *MaaSRepository) GetMaaSModelsForSubscription(
	ctx context.Context,
	namespace,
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
		model := models.MaaSModel{ID: native.ID, OwnedBy: native.OwnedBy, Ready: native.Ready}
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
		if strings.TrimSpace(subscription.Name) == subscriptionName {
			return true
		}
	}
	return false
}

func SubscriptionSecretNameForPrincipal(subscriptionName, namespace, principal string) string {
	return slugWithPrefixAndHash(
		strings.Join([]string{subscriptionName, namespace, principal}, "-"),
		principalScopedIdentity(subscriptionName, namespace, principal),
		maasSecretPrefix,
	)
}

func subscriptionKeyNameForPrincipal(subscriptionName, namespace, principal string) string {
	return slugWithPrefixAndHash(
		strings.Join([]string{subscriptionName, namespace, principal}, "-"),
		principalScopedIdentity(subscriptionName, namespace, principal),
		maasKeyPrefix,
	)
}

func slugWithPrefixAndHash(value, hashValue, prefix string) string {
	normalized := strings.ToLower(strings.TrimSpace(value))
	slug := nonDNSCharacters.ReplaceAllString(normalized, "-")
	slug = strings.Trim(slug, "-")
	if slug == "" {
		slug = "subscription"
	}
	sum := sha256.Sum256([]byte(hashValue))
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

func principalScopedIdentity(parts ...string) string {
	var builder strings.Builder
	for _, part := range parts {
		fmt.Fprintf(&builder, "%d:", len(part))
		builder.WriteString(part)
	}
	return builder.String()
}

func principalFromContext(ctx context.Context, service kubernetes.Service) (string, error) {
	identity, err := kubernetes.IdentityFromContext(ctx)
	if err == nil && identity != nil && strings.TrimSpace(identity.UserID) != "" {
		return strings.TrimSpace(identity.UserID), nil
	}
	if service != nil {
		if userID, userErr := service.GetUser(ctx); userErr == nil && strings.TrimSpace(userID) != "" {
			return strings.TrimSpace(userID), nil
		}
	}
	return "", maas.ErrMaaSBFFTokenUnavailable
}

func (r *SubscriptionMaaSService) acquireRotationLock(
	ctx context.Context,
	namespace,
	subscriptionName,
	principal string,
) (func(), error) {
	key := strings.Join([]string{namespace, subscriptionName, principal}, "\x00")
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
		return nil, ctx.Err()
	}

	var once sync.Once
	return func() {
		once.Do(func() {
			<-lock.semaphore
			r.rotationMu.Lock()
			lock.refs--
			if lock.refs == 0 && r.rotationLocks[key] == lock {
				delete(r.rotationLocks, key)
			}
			r.rotationMu.Unlock()
		})
	}, nil
}

func (r *SubscriptionMaaSService) canReuseGeneratedSecret(
	ctx context.Context,
	secret *v1.Secret,
	subscriptionName,
	namespace,
	principal string,
) (bool, error) {
	if !generatedSecretOwnedBy(secret, subscriptionName, namespace, principal) {
		return false, nil
	}
	expiresAt, ok := secretExpiry(secret)
	if !ok ||
		!hasMaaSKeyRunway(expiresAt, time.Now()) ||
		strings.TrimSpace(string(secret.Data["MAAS_BASE_URL"])) == "" ||
		strings.TrimSpace(string(secret.Data["MAAS_API_KEY"])) == "" {
		return false, nil
	}
	active, err := r.generatedKeyIsActive(ctx, principal, subscriptionName, secret)
	if err != nil {
		return false, fmt.Errorf("failed to verify generated MaaS key status: %w", err)
	}
	return active && hasMaaSKeyRunway(expiresAt, time.Now()), nil
}

func (r *SubscriptionMaaSService) PrepareSubscriptionSecret(
	ctx context.Context,
	namespace,
	subscriptionName string,
) (*SubscriptionSecretRotation, error) {
	if r.maasBFFClient == nil || r.gatewayResolver == nil {
		return nil, ErrMaaSSubscriptionUnavailable
	}
	subscriptionName = strings.TrimSpace(subscriptionName)
	if subscriptionName == "" {
		return nil, ErrMaaSSubscriptionNotFound
	}
	principal, err := principalFromContext(ctx, r.k8sService)
	if err != nil {
		return nil, err
	}
	secretName := SubscriptionSecretNameForPrincipal(subscriptionName, namespace, principal)
	if err := r.ensureSubscriptionSecretAccess(ctx, namespace, secretName); err != nil {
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

	unlock, err := r.acquireRotationLock(ctx, namespace, subscriptionName, principal)
	if err != nil {
		return nil, fmt.Errorf("failed to coordinate MaaS subscription preparation: %w", err)
	}
	defer unlock()

	current, err := r.k8sService.GetSecret(ctx, namespace, secretName)
	if err != nil && !errors.Is(err, kubernetes.ErrNotFound) {
		return nil, fmt.Errorf("failed to inspect generated MaaS Secret: %w", err)
	}
	if errors.Is(err, kubernetes.ErrNotFound) {
		current = nil
	}
	if current != nil {
		if !generatedSecretOwnedBy(current, subscriptionName, namespace, principal) {
			return nil, fmt.Errorf("%w: %s", ErrMaaSSecretCollision, secretName)
		}
		reusable, statusErr := r.canReuseGeneratedSecret(
			ctx,
			current,
			subscriptionName,
			namespace,
			principal,
		)
		if statusErr != nil {
			return nil, statusErr
		}
		if reusable {
			return &SubscriptionSecretRotation{
				Namespace:        namespace,
				SecretName:       secretName,
				SubscriptionName: subscriptionName,
				Principal:        principal,
				KeyID:            current.Annotations[maasKeyIDAnnotation],
				Reused:           true,
			}, nil
		}
	}

	origin, err := r.gatewayResolver.Resolve(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to discover MaaS gateway for generated Secret: %w", err)
	}
	keyName := subscriptionKeyNameForPrincipal(subscriptionName, namespace, principal)
	key, err := r.maasBFFClient.CreateAPIKey(ctx, models.MaaSAPIKeyCreateRequest{
		Name:         keyName,
		Description:  "AutoRAG subscription access",
		ExpiresIn:    maasKeyExpiration,
		Subscription: subscriptionName,
	})
	if err != nil {
		// Only errors that prove the MaaS BFF rejected the request are definitive.
		// Transport failures and incomplete successful responses may follow a committed
		// key creation, so those outcomes still require metadata reconciliation.
		if isAmbiguousMaaSKeyCreationError(err) {
			if searchErr := r.reconcileCreatedKey(ctx, principal, subscriptionName, keyName); searchErr != nil {
				return nil, fmt.Errorf("%w: key creation outcome is unresolved: %v", ErrMaaSLifecycleRecoveryPending, searchErr)
			}
			return nil, fmt.Errorf(
				"%w: key creation outcome is unresolved after metadata reconciliation",
				ErrMaaSLifecycleRecoveryPending,
			)
		}
		return nil, fmt.Errorf("failed to create MaaS subscription key: %w", err)
	}
	if key.ExpiresAt == nil {
		return nil, fmt.Errorf(
			"%w: MaaS key response did not include an expiration timestamp",
			ErrMaaSLifecycleRecoveryPending,
		)
	}
	expiresAt := key.ExpiresAt.UTC()
	if !expiresAt.After(time.Now().Add(maasKeyRunway)) {
		return nil, fmt.Errorf(
			"%w: MaaS key lifetime does not provide the required run runway",
			ErrMaaSSubscriptionUnavailable,
		)
	}

	secret := generatedSecret(
		secretName,
		namespace,
		subscriptionName,
		principal,
		key.ID,
		"https://"+origin.String(),
		key.Key,
		expiresAt,
	)
	expectedResourceVersion := ""
	if current != nil {
		expectedResourceVersion = current.ResourceVersion
	}
	stored, err := kubernetes.UpsertSecret(
		ctx,
		r.k8sService,
		namespace,
		secret,
		&expectedResourceVersion,
	)
	if err != nil {
		// Admission can reject a write after the SSAR preflight. Preserve that
		// definitive authorization failure instead of treating it as an ambiguous
		// write that needs lifecycle recovery.
		if errors.Is(err, kubernetes.ErrForbidden) {
			return nil, fmt.Errorf("failed to persist generated MaaS Secret: %w", err)
		}
		latest, readErr := r.k8sService.GetSecret(ctx, namespace, secretName)
		if readErr == nil && generatedSecretMatches(
			latest,
			secret,
			subscriptionName,
			namespace,
			principal,
			key.ID,
		) && generatedSecretHasMaaSKeyRunway(latest) {
			return &SubscriptionSecretRotation{
				Namespace:        namespace,
				SecretName:       secretName,
				SubscriptionName: subscriptionName,
				Principal:        principal,
				KeyID:            latest.Annotations[maasKeyIDAnnotation],
				Reused:           true,
			}, nil
		}
		if readErr == nil {
			reusable, reuseErr := r.canReuseGeneratedSecret(
				ctx,
				latest,
				subscriptionName,
				namespace,
				principal,
			)
			if reuseErr != nil {
				return nil, fmt.Errorf(
					"%w: unable to verify the installed generated MaaS Secret after an inconclusive write: %v",
					ErrMaaSLifecycleRecoveryPending,
					reuseErr,
				)
			}
			if reusable {
				return &SubscriptionSecretRotation{
					Namespace:        namespace,
					SecretName:       secretName,
					SubscriptionName: subscriptionName,
					Principal:        principal,
					KeyID:            latest.Annotations[maasKeyIDAnnotation],
					Reused:           true,
				}, nil
			}
		}
		return nil, fmt.Errorf(
			"%w: generated MaaS Secret write outcome could not be verified; the installed credential state is unknown: %v",
			ErrMaaSLifecycleRecoveryPending,
			err,
		)
	}
	if !generatedSecretMatches(
		stored,
		secret,
		subscriptionName,
		namespace,
		principal,
		key.ID,
	) {
		return nil, fmt.Errorf(
			"%w: generated MaaS Secret write response did not preserve the requested credential fields",
			ErrMaaSLifecycleRecoveryPending,
		)
	}
	if !generatedSecretHasMaaSKeyRunway(stored) {
		return nil, fmt.Errorf(
			"%w: generated MaaS Secret no longer provides the required key runway",
			ErrMaaSSubscriptionUnavailable,
		)
	}
	return &SubscriptionSecretRotation{
		Namespace:        namespace,
		SecretName:       secretName,
		SubscriptionName: subscriptionName,
		Principal:        principal,
		KeyID:            key.ID,
	}, nil
}

// PrepareSecretForRetry refreshes an AutoRAG-generated Secret before a KFP
// retry when its remaining lifetime is below the normal runway. Manual MaaS
// Secrets are intentionally left untouched so retry behavior for existing
// manual connections remains unchanged.
func (r *SubscriptionMaaSService) PrepareSecretForRetry(
	ctx context.Context,
	namespace,
	secretName string,
) error {
	secretName = strings.TrimSpace(secretName)
	if secretName == "" || !strings.HasPrefix(secretName, maasSecretPrefix) {
		return nil
	}
	secret, err := r.k8sService.GetSecret(ctx, namespace, secretName)
	if errors.Is(err, kubernetes.ErrNotFound) {
		return fmt.Errorf(
			"%w: generated MaaS Secret %q no longer exists",
			ErrMaaSLifecycleRecoveryPending,
			secretName,
		)
	}
	if err != nil {
		return fmt.Errorf("failed to inspect generated MaaS Secret for retry: %w", err)
	}
	if secret == nil || secret.Annotations[maasGeneratedAnnotation] != maasGeneratedValue {
		return nil
	}

	principal, err := principalFromContext(ctx, r.k8sService)
	if err != nil {
		return err
	}
	subscriptionName := strings.TrimSpace(secret.Annotations[maasSubscriptionAnnotation])
	if subscriptionName == "" || !generatedSecretOwnedBy(secret, subscriptionName, namespace, principal) {
		return fmt.Errorf(
			"%w: generated MaaS Secret %q is not owned by the authenticated principal",
			ErrMaaSLifecycleRecoveryPending,
			secretName,
		)
	}
	expectedSecretName := SubscriptionSecretNameForPrincipal(subscriptionName, namespace, principal)
	if secretName != expectedSecretName {
		return fmt.Errorf(
			"%w: generated MaaS Secret %q does not match the expected principal-scoped name %q",
			ErrMaaSLifecycleRecoveryPending,
			secretName,
			expectedSecretName,
		)
	}

	rotation, err := r.PrepareSubscriptionSecret(ctx, namespace, subscriptionName)
	if err != nil {
		return err
	}
	if rotation == nil || rotation.SecretName != secretName {
		return fmt.Errorf(
			"%w: retry credential resolved to an unexpected generated Secret",
			ErrMaaSLifecycleRecoveryPending,
		)
	}
	return nil
}

func (r *SubscriptionMaaSService) generatedKeyIsActive(
	ctx context.Context,
	principal,
	subscriptionName string,
	secret *v1.Secret,
) (bool, error) {
	keyID := strings.TrimSpace(secret.Annotations[maasKeyIDAnnotation])
	active := false
	err := r.visitMaaSAPIKeyPages(ctx, models.MaaSAPIKeySearchRequest{
		Filters: &models.MaaSAPIKeySearchFilters{
			Username:     principal,
			Subscription: subscriptionName,
			Status:       []string{"active"},
		},
		Pagination: &models.MaaSAPIKeySearchPagination{Limit: maasKeySearchPageSize},
	}, func(keys []models.MaaSAPIKeyMetadata) bool {
		for _, key := range keys {
			if strings.TrimSpace(key.ID) == keyID &&
				strings.EqualFold(strings.TrimSpace(key.Status), "active") {
				if key.ExpirationDate != nil &&
					!hasMaaSKeyRunway(key.ExpirationDate.UTC(), time.Now()) {
					return true
				}
				active = true
				return true
			}
		}
		return false
	})
	if err != nil {
		return false, err
	}
	return active, nil
}

type maaSAPIKeyPageVisitor func([]models.MaaSAPIKeyMetadata) bool

// visitMaaSAPIKeyPages bounds both the number and duration of upstream search
// requests. The visitor lets callers stop once they have enough information,
// so a found key or an ambiguous reconciliation result never scans the rest
// of the catalog or accumulates every page in memory.
func (r *SubscriptionMaaSService) visitMaaSAPIKeyPages(
	ctx context.Context,
	request models.MaaSAPIKeySearchRequest,
	visitor maaSAPIKeyPageVisitor,
) error {
	searchCtx, cancel := context.WithTimeout(ctx, maasKeySearchTimeout)
	defer cancel()

	if err := searchCtx.Err(); err != nil {
		return err
	}
	if r.keySearchSlots == nil {
		return fmt.Errorf("%w: search limiter is not configured", ErrMaaSKeySearchBudgetExceeded)
	}
	select {
	case r.keySearchSlots <- struct{}{}:
		defer func() { <-r.keySearchSlots }()
	case <-searchCtx.Done():
		return fmt.Errorf("%w: waiting for a search slot: %v", ErrMaaSKeySearchBudgetExceeded, searchCtx.Err())
	}

	pagination := models.MaaSAPIKeySearchPagination{Limit: maasKeySearchPageSize}
	if request.Pagination != nil {
		pagination = *request.Pagination
		if pagination.Limit <= 0 || pagination.Limit > maasKeySearchPageSize {
			pagination.Limit = maasKeySearchPageSize
		}
	}
	if pagination.Offset < 0 {
		pagination.Offset = 0
	}

	for page := 0; page < maxMaaSKeySearchPages; page++ {
		pageRequest := request
		pagePagination := pagination
		pagePagination.Offset = pagination.Offset
		pageRequest.Pagination = &pagePagination

		result, err := r.maasBFFClient.SearchAPIKeys(searchCtx, pageRequest)
		if err != nil {
			return err
		}
		if result.HasMore && len(result.Keys) == 0 {
			return fmt.Errorf(
				"%w: page at offset %d was empty but reported more results",
				ErrMaaSKeySearchInvalidPage,
				pagePagination.Offset,
			)
		}
		if len(result.Keys) > pagePagination.Limit {
			return fmt.Errorf(
				"%w: page at offset %d returned %d keys, exceeding requested limit %d",
				ErrMaaSKeySearchInvalidPage,
				pagePagination.Offset,
				len(result.Keys),
				pagePagination.Limit,
			)
		}
		if visitor(result.Keys) {
			return nil
		}
		if !result.HasMore {
			return nil
		}
		pagination.Offset += len(result.Keys)
	}
	return fmt.Errorf(
		"%w: maximum pagination pages (%d)",
		ErrMaaSKeySearchBudgetExceeded,
		maxMaaSKeySearchPages,
	)
}

// ValidateManualSecret prevents the manual selector from bypassing the
// subscription authorization boundary by naming an AutoRAG-generated Secret
// directly. Ordinary manually configured MaaS Secrets remain valid.
func (r *SubscriptionMaaSService) ValidateManualSecret(
	ctx context.Context,
	namespace,
	secretName string,
) error {
	secret, err := r.k8sService.GetSecret(ctx, namespace, strings.TrimSpace(secretName))
	if err != nil {
		return err
	}
	return validateManualMaaSSecret(secret)
}

func (r *SubscriptionMaaSService) ensureSubscriptionSecretAccess(
	ctx context.Context,
	namespace string,
	secretName string,
) error {
	for _, verb := range []string{"get", "create", "patch"} {
		resourceName := ""
		if verb == "get" || verb == "patch" {
			resourceName = secretName
		}
		allowed, err := r.k8sService.CanAccessResource(
			ctx,
			namespace,
			verb,
			"",
			"secrets",
			resourceName,
		)
		if err != nil {
			return fmt.Errorf("failed to verify Secret %s permission: %w", verb, err)
		}
		if !allowed {
			return kubernetes.ErrForbidden
		}
	}
	return nil
}

func validateManualMaaSSecret(secret *v1.Secret) error {
	if secret != nil && secret.Annotations[maasGeneratedAnnotation] == maasGeneratedValue {
		return fmt.Errorf("%w: select the subscription instead", ErrMaaSGeneratedSecretManual)
	}
	return nil
}

func isAmbiguousMaaSKeyCreationError(err error) bool {
	if err == nil || errors.Is(err, maas.ErrMaaSBFFTokenUnavailable) {
		return false
	}
	var bffErr *maas.MaaSBFFError
	if !errors.As(err, &bffErr) {
		return true
	}
	return bffErr.StatusCode == 0 ||
		bffErr.StatusCode == 408 ||
		bffErr.StatusCode == 429 ||
		bffErr.StatusCode >= 500
}

func (r *SubscriptionMaaSService) reconcileCreatedKey(
	ctx context.Context,
	principal,
	subscriptionName,
	keyName string,
) error {
	matches := 0
	err := r.visitMaaSAPIKeyPages(ctx, models.MaaSAPIKeySearchRequest{
		Filters: &models.MaaSAPIKeySearchFilters{
			Username:     principal,
			Subscription: subscriptionName,
			Status:       []string{"active"},
		},
		Pagination: &models.MaaSAPIKeySearchPagination{Limit: maasKeySearchPageSize},
	}, func(keys []models.MaaSAPIKeyMetadata) bool {
		for _, key := range keys {
			if key.Name == keyName {
				matches++
				if matches > 1 {
					return true
				}
			}
		}
		return false
	})
	if err != nil {
		return err
	}
	if matches > 1 {
		return fmt.Errorf("multiple active keys found for deterministic name %q", keyName)
	}
	if matches == 1 {
		return fmt.Errorf("key %q exists but its plaintext was not returned", keyName)
	}
	return errMaaSKeyNotFound
}

func generatedSecret(
	name,
	namespace,
	subscriptionName,
	principal,
	keyID,
	baseURL,
	key string,
	expiresAt time.Time,
) *v1.Secret {
	return &v1.Secret{
		TypeMeta: metav1.TypeMeta{APIVersion: "v1", Kind: "Secret"},
		ObjectMeta: metav1.ObjectMeta{
			Name:      name,
			Namespace: namespace,
			Annotations: map[string]string{
				maasGeneratedAnnotation:    maasGeneratedValue,
				maasSubscriptionAnnotation: subscriptionName,
				maasPrincipalAnnotation:    principal,
				maasKeyIDAnnotation:        keyID,
				maasExpiresAtAnnotation:    expiresAt.Format(time.RFC3339),
			},
		},
		Type: v1.SecretTypeOpaque,
		StringData: map[string]string{
			"MAAS_BASE_URL": baseURL,
			"MAAS_API_KEY":  key,
		},
	}
}

func generatedSecretOwnedBy(
	secret *v1.Secret,
	subscriptionName,
	namespace,
	principal string,
) bool {
	if secret == nil {
		return false
	}
	return secret.Namespace == namespace &&
		secret.Annotations[maasGeneratedAnnotation] == maasGeneratedValue &&
		secret.Annotations[maasSubscriptionAnnotation] == subscriptionName &&
		secret.Annotations[maasPrincipalAnnotation] == principal &&
		strings.TrimSpace(secret.Annotations[maasKeyIDAnnotation]) != ""
}

func generatedSecretMatches(
	secret,
	expected *v1.Secret,
	subscriptionName,
	namespace,
	principal,
	keyID string,
) bool {
	if !generatedSecretOwnedBy(secret, subscriptionName, namespace, principal) ||
		secret.Annotations[maasKeyIDAnnotation] != keyID ||
		expected == nil {
		return false
	}
	return strings.TrimSpace(string(secret.Data["MAAS_BASE_URL"])) ==
		strings.TrimSpace(secretStringData(expected, "MAAS_BASE_URL")) &&
		strings.TrimSpace(string(secret.Data["MAAS_API_KEY"])) ==
			strings.TrimSpace(secretStringData(expected, "MAAS_API_KEY")) &&
		secret.Annotations[maasExpiresAtAnnotation] ==
			expected.Annotations[maasExpiresAtAnnotation]
}

func generatedSecretHasMaaSKeyRunway(secret *v1.Secret) bool {
	expiresAt, ok := secretExpiry(secret)
	return ok && hasMaaSKeyRunway(expiresAt, time.Now())
}

func secretStringData(secret *v1.Secret, key string) string {
	if secret == nil {
		return ""
	}
	if value := secret.Data[key]; len(value) > 0 {
		return string(value)
	}
	return secret.StringData[key]
}

func secretExpiry(secret *v1.Secret) (time.Time, bool) {
	if secret == nil {
		return time.Time{}, false
	}
	value := strings.TrimSpace(secret.Annotations[maasExpiresAtAnnotation])
	if value == "" {
		return time.Time{}, false
	}
	expiresAt, err := time.Parse(time.RFC3339, value)
	return expiresAt, err == nil
}

func hasMaaSKeyRunway(expiresAt, now time.Time) bool {
	return expiresAt.After(now.Add(maasKeyRunway))
}
