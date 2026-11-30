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

	maas "github.com/opendatahub-io/autorag-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/autorag-library/bff/internal/models"
	kubernetes "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
	v1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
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
	maasGeneratedAnnotation    = "autorag.opendatahub.io/maas-generated"
	maasSubscriptionAnnotation = "autorag.opendatahub.io/maas-subscription"
	maasKeyIDAnnotation        = "autorag.opendatahub.io/maas-key-id"
	maasGeneratedValue         = "true"
	maasSecretPrefix           = "autorag-maas-"
	maasKeyPrefix              = "autorag-maas-key-"
	maasKeyExpiration          = "24h"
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
	}
}

func firstGatewayResolver(resolvers []maas.GatewayHostResolver) maas.GatewayHostResolver {
	var gatewayResolver maas.GatewayHostResolver
	if len(resolvers) > 0 {
		gatewayResolver = resolvers[0]
	}
	return gatewayResolver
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
	return maasKeyPrefix + slugWithHash(subscriptionName)
}

func slugWithHash(value string) string {
	normalized := strings.ToLower(strings.TrimSpace(value))
	slug := nonDNSCharacters.ReplaceAllString(normalized, "-")
	slug = strings.Trim(slug, "-")
	if slug == "" {
		slug = "subscription"
	}
	sum := sha256.Sum256([]byte(strings.TrimSpace(value)))
	suffix := hex.EncodeToString(sum[:])[:8]
	maxSlugLength := 63 - len(maasSecretPrefix) - len(suffix) - 1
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
	subscriptionName = strings.TrimSpace(subscriptionName)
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
	createdSecret := false
	if getErr != nil && !errors.Is(getErr, kubernetes.ErrNotFound) {
		return nil, fmt.Errorf("failed to inspect generated MaaS Secret: %w", getErr)
	}
	if previousSecret != nil {
		if previousSecret.Annotations[maasGeneratedAnnotation] != maasGeneratedValue ||
			(previousSecret.Annotations[maasSubscriptionAnnotation] != "" &&
				previousSecret.Annotations[maasSubscriptionAnnotation] != subscriptionName) {
			return nil, fmt.Errorf("%w: %s", ErrMaaSSecretCollision, secretName)
		}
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
	secret := generatedSecret(secretName, namespace, subscriptionName, key.ID, baseURL, key.Key)
	if previousSecret == nil {
		_, err = r.k8sService.CreateResource(ctx, secretGVR, namespace, secret)
		createdSecret = true
	} else {
		patch, patchErr := generatedSecretPatch(secret)
		if patchErr == nil {
			_, err = r.k8sService.PatchResource(ctx, secretGVR, namespace, secretName, types.MergePatchType, patch)
		} else {
			err = patchErr
		}
	}
	if err != nil {
		_ = r.maasBFFClient.RevokeAPIKey(ctx, key.ID)
		return nil, fmt.Errorf("failed to store generated MaaS Secret: %w", err)
	}
	rotation.CreatedSecret = createdSecret
	return rotation, nil
}

func generatedSecret(name, namespace, subscriptionName, keyID, baseURL, key string) *unstructured.Unstructured {
	return &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": "v1",
		"kind":       "Secret",
		"metadata": map[string]interface{}{
			"name":      name,
			"namespace": namespace,
			"annotations": map[string]interface{}{
				maasGeneratedAnnotation:    maasGeneratedValue,
				maasSubscriptionAnnotation: subscriptionName,
				maasKeyIDAnnotation:        keyID,
			},
		},
		"stringData": map[string]interface{}{
			"MAAS_BASE_URL": baseURL,
			"MAAS_API_KEY":  key,
		},
	}}
}

func generatedSecretPatch(secret *unstructured.Unstructured) ([]byte, error) {
	metadata := secret.Object["metadata"].(map[string]interface{})
	return json.Marshal(map[string]interface{}{
		"metadata":   map[string]interface{}{"annotations": metadata["annotations"]},
		"stringData": secret.Object["stringData"],
	})
}

func (r *MaaSRepository) FinalizeSubscriptionSecret(ctx context.Context, rotation *SubscriptionSecretRotation) {
	if rotation == nil || rotation.PreviousKeyID == "" || r.maasBFFClient == nil {
		return
	}
	if err := r.maasBFFClient.RevokeAPIKey(ctx, rotation.PreviousKeyID); err != nil {
		// The pipeline already references the new Secret. A cleanup failure must
		// not turn a successful run into a user-visible failure.
		r.logger.Warn("failed to revoke previous MaaS subscription key", "secret_name", rotation.SecretName)
	}
}

func (r *MaaSRepository) RollbackSubscriptionSecret(ctx context.Context, rotation *SubscriptionSecretRotation) {
	if rotation == nil {
		return
	}
	if current, err := r.k8sService.GetSecret(ctx, rotation.Namespace, rotation.SecretName); err == nil &&
		current.Annotations[maasKeyIDAnnotation] == rotation.NewKeyID {
		if rotation.PreviousSecret == nil {
			if err := r.k8sService.DeleteResource(ctx, secretGVR, rotation.Namespace, rotation.SecretName); err != nil {
				r.logger.Warn("failed to delete generated MaaS Secret during rollback", "secret_name", rotation.SecretName)
			}
		} else if patch, err := restoreSecretPatch(rotation.PreviousSecret, current.GetResourceVersion()); err == nil {
			if _, err := r.k8sService.PatchResource(ctx, secretGVR, rotation.Namespace, rotation.SecretName, types.MergePatchType, patch); err != nil {
				r.logger.Warn("failed to restore generated MaaS Secret during rollback", "secret_name", rotation.SecretName)
			}
		}
	}
	if r.maasBFFClient != nil {
		if err := r.maasBFFClient.RevokeAPIKey(ctx, rotation.NewKeyID); err != nil {
			r.logger.Warn("failed to revoke new MaaS subscription key during rollback", "secret_name", rotation.SecretName)
		}
	}
}

func restoreSecretPatch(secret *v1.Secret, resourceVersion string) ([]byte, error) {
	converted, err := runtime.DefaultUnstructuredConverter.ToUnstructured(secret)
	if err != nil {
		return nil, err
	}
	delete(converted, "metadata")
	return json.Marshal(map[string]interface{}{
		"data":       converted["data"],
		"stringData": nil,
		"metadata": map[string]interface{}{
			"annotations":     secret.Annotations,
			"resourceVersion": resourceVersion,
		},
		"type":      secret.Type,
		"immutable": secret.Immutable,
	})
}
