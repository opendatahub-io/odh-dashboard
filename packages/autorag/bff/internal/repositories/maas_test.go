package repositories

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"

	maas "github.com/opendatahub-io/autorag-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/autorag-library/bff/internal/models"
	kubernetes "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	v1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
)

type mockMaaSClient struct {
	listModelsFn func(context.Context, string, string) ([]models.MaaSNativeModel, error)
}

func (m *mockMaaSClient) ListModels(ctx context.Context, baseURL, apiKey string) ([]models.MaaSNativeModel, error) {
	if m.listModelsFn != nil {
		return m.listModelsFn(ctx, baseURL, apiKey)
	}
	return nil, nil
}

var _ maas.MaaSClientInterface = (*mockMaaSClient)(nil)

type mockMaaSBFFClient struct {
	subscriptions []models.MaaSSubscription
	models        []models.MaaSNativeModel
	createKeyFn   func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error)
	searchKeysFn  func(models.MaaSAPIKeySearchRequest) ([]models.MaaSAPIKeyMetadata, error)
}

func (m *mockMaaSBFFClient) ListSubscriptions(context.Context) ([]models.MaaSSubscription, error) {
	return m.subscriptions, nil
}

func (m *mockMaaSBFFClient) ListModels(context.Context) ([]models.MaaSNativeModel, error) {
	return m.models, nil
}

func (m *mockMaaSBFFClient) CreateAPIKey(
	_ context.Context,
	request models.MaaSAPIKeyCreateRequest,
) (models.MaaSAPIKeyCreateResponse, error) {
	if m.createKeyFn != nil {
		return m.createKeyFn(request)
	}
	expiresAt := time.Now().Add(24 * time.Hour)
	return models.MaaSAPIKeyCreateResponse{
		ID:        "key-id",
		Key:       "key",
		Name:      request.Name,
		ExpiresAt: &expiresAt,
	}, nil
}

func (m *mockMaaSBFFClient) SearchAPIKeys(
	_ context.Context,
	request models.MaaSAPIKeySearchRequest,
) ([]models.MaaSAPIKeyMetadata, error) {
	if m.searchKeysFn != nil {
		return m.searchKeysFn(request)
	}
	return nil, nil
}

func (m *mockMaaSBFFClient) RevokeAPIKey(context.Context, string) error {
	return nil
}

var _ maas.MaaSBFFClientInterface = (*mockMaaSBFFClient)(nil)

func subscriptionContext() context.Context {
	return kubernetes.ContextWithIdentity(
		context.Background(),
		&kubernetes.RequestIdentity{UserID: "alice@example.com", Token: "user-token"},
	)
}

func testGatewayResolver() maas.GatewayHostResolver {
	return &testGatewayResolverImpl{}
}

type testGatewayResolverImpl struct{}

func (*testGatewayResolverImpl) Resolve(context.Context) (maas.MaaSOrigin, error) {
	return maas.MaaSOrigin{Host: "maas.example.com", Port: "443"}, nil
}

func newSubscriptionRepository(
	t *testing.T,
	k8s *mockK8sService,
	bff *mockMaaSBFFClient,
) *MaaSRepository {
	t.Helper()
	return NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		k8s,
		testGatewayResolver(),
		bff,
	)
}

func TestSubscriptionSecretNameForPrincipalIsDeterministicAndIsolated(t *testing.T) {
	alice := SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com")
	again := SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com")
	bob := SubscriptionSecretNameForPrincipal("enterprise", "ns", "bob@example.com")
	otherNamespace := SubscriptionSecretNameForPrincipal("enterprise", "other", "alice@example.com")

	assert.Equal(t, alice, again)
	assert.NotEqual(t, alice, bob)
	assert.NotEqual(t, alice, otherNamespace)
	assert.LessOrEqual(t, len(alice), 63)
	assert.Equal(t, "", strings.Trim(alice, "abcdefghijklmnopqrstuvwxyz0123456789-"))
}

func TestPrepareSubscriptionSecretReusesValidPrincipalScopedSecret(t *testing.T) {
	expiresAt := time.Now().Add(18 * time.Hour).UTC()
	name := SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com")
	current := &v1.Secret{
		ObjectMeta: metav1.ObjectMeta{
			Name:      name,
			Namespace: "ns",
			Annotations: map[string]string{
				maasGeneratedAnnotation:    maasGeneratedValue,
				maasSubscriptionAnnotation: "enterprise",
				maasPrincipalAnnotation:    "alice@example.com",
				maasKeyIDAnnotation:        "existing-key",
				maasExpiresAtAnnotation:    expiresAt.Format(time.RFC3339),
			},
		},
		Data: map[string][]byte{
			"MAAS_BASE_URL": []byte("https://maas.example.com"),
			"MAAS_API_KEY":  []byte("existing-key-value"),
		},
	}
	createCalls := 0
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return current.DeepCopy(), nil
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			createCalls++
			return models.MaaSAPIKeyCreateResponse{}, errors.New("should not create")
		},
	})

	rotation, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.NoError(t, err)
	require.NotNil(t, rotation)
	assert.True(t, rotation.Reused)
	assert.Equal(t, "existing-key", rotation.KeyID)
	assert.Equal(t, 0, createCalls)
}

func TestPrepareSubscriptionSecretRotatesNearExpiryWithoutRevokingPreviousKey(t *testing.T) {
	expiresAt := time.Now().Add(1 * time.Hour).UTC()
	name := SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com")
	current := &v1.Secret{
		ObjectMeta: metav1.ObjectMeta{
			Name:            name,
			Namespace:       "ns",
			ResourceVersion: "7",
			Annotations: map[string]string{
				maasGeneratedAnnotation:    maasGeneratedValue,
				maasSubscriptionAnnotation: "enterprise",
				maasPrincipalAnnotation:    "alice@example.com",
				maasKeyIDAnnotation:        "old-key",
				maasExpiresAtAnnotation:    expiresAt.Format(time.RFC3339),
			},
		},
		Data: map[string][]byte{
			"MAAS_BASE_URL": []byte("https://maas.example.com"),
			"MAAS_API_KEY":  []byte("old-key-value"),
		},
	}
	var patch []byte
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return current.DeepCopy(), nil
		},
		canAccessResourceFn: func(context.Context, string, string, string, string, string) (bool, error) {
			return true, nil
		},
		patchResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_,
			_ string,
			_ types.PatchType,
			data []byte,
		) (*unstructured.Unstructured, error) {
			patch = append([]byte(nil), data...)
			return &unstructured.Unstructured{Object: map[string]interface{}{
				"metadata": map[string]interface{}{"resourceVersion": "8"},
			}}, nil
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		createKeyFn: func(request models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			assert.Equal(t, subscriptionKeyNameForPrincipal("enterprise", "ns", "alice@example.com"), request.Name)
			expires := time.Now().Add(24 * time.Hour)
			return models.MaaSAPIKeyCreateResponse{
				ID:        "new-key",
				Key:       "new-key-value",
				Name:      request.Name,
				ExpiresAt: &expires,
			}, nil
		},
	})

	rotation, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.NoError(t, err)
	require.NotNil(t, rotation)
	assert.False(t, rotation.Reused)
	assert.Equal(t, "new-key", rotation.KeyID)
	assert.Contains(t, string(patch), "new-key")
}

func TestPrepareSubscriptionSecretRejectsLegacySharedSecret(t *testing.T) {
	legacy := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:      SubscriptionSecretName("enterprise"),
		Namespace: "ns",
		Annotations: map[string]string{
			maasGeneratedAnnotation:    maasGeneratedValue,
			maasSubscriptionAnnotation: "enterprise",
			maasKeyIDAnnotation:        "legacy-key",
		},
	}}
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(_ context.Context, _, name string) (*v1.Secret, error) {
			if name == SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com") {
				return nil, nil
			}
			return legacy.DeepCopy(), nil
		},
		createResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_ string,
			object *unstructured.Unstructured,
		) (*unstructured.Unstructured, error) {
			return object, nil
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
	})

	rotation, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.NoError(t, err)
	assert.NotNil(t, rotation)
	assert.NotEqual(t, legacy.Name, rotation.SecretName)
}

func TestPrepareSubscriptionSecretPreservesOldSecretOnWriteFailure(t *testing.T) {
	expiresAt := time.Now().Add(1 * time.Hour).UTC()
	name := SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com")
	current := &v1.Secret{
		ObjectMeta: metav1.ObjectMeta{
			Name:            name,
			Namespace:       "ns",
			ResourceVersion: "7",
			Annotations: map[string]string{
				maasGeneratedAnnotation:    maasGeneratedValue,
				maasSubscriptionAnnotation: "enterprise",
				maasPrincipalAnnotation:    "alice@example.com",
				maasKeyIDAnnotation:        "old-key",
				maasExpiresAtAnnotation:    expiresAt.Format(time.RFC3339),
			},
		},
		Data: map[string][]byte{
			"MAAS_API_KEY": []byte("old-key-value"),
		},
	}
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return current.DeepCopy(), nil
		},
		patchResourceFn: func(
			context.Context,
			schema.GroupVersionResource,
			string,
			string,
			types.PatchType,
			[]byte,
		) (*unstructured.Unstructured, error) {
			return nil, errors.New("write response lost")
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			expires := time.Now().Add(24 * time.Hour)
			return models.MaaSAPIKeyCreateResponse{ID: "new-key", Key: "new-value", ExpiresAt: &expires}, nil
		},
	})

	_, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.Error(t, err)
	assert.ErrorIs(t, err, ErrMaaSLifecycleRecoveryPending)
}

func TestPrepareSubscriptionSecretReconcilesAmbiguousKeyCreation(t *testing.T) {
	repo := newSubscriptionRepository(t, &mockK8sService{}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			return models.MaaSAPIKeyCreateResponse{}, errors.New("timeout")
		},
		searchKeysFn: func(request models.MaaSAPIKeySearchRequest) ([]models.MaaSAPIKeyMetadata, error) {
			assert.Equal(t, "alice@example.com", request.Filters.Username)
			return []models.MaaSAPIKeyMetadata{{
				ID:               "created-key",
				Name:             subscriptionKeyNameForPrincipal("enterprise", "ns", "alice@example.com"),
				SubscriptionName: "enterprise",
				Status:           "active",
			}}, nil
		},
	})

	_, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.Error(t, err)
	assert.ErrorIs(t, err, ErrMaaSLifecycleRecoveryPending)
}

func TestPrepareSubscriptionSecretChecksOnlySecretPermissions(t *testing.T) {
	var capabilities []string
	repo := newSubscriptionRepository(t, &mockK8sService{
		canAccessResourceFn: func(
			_context context.Context,
			_ string,
			verb,
			group,
			resource,
			_ string,
		) (bool, error) {
			capabilities = append(capabilities, strings.Join([]string{verb, group, resource}, "/"))
			return true, nil
		},
		createResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_ string,
			object *unstructured.Unstructured,
		) (*unstructured.Unstructured, error) {
			return object, nil
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			expires := time.Now().Add(24 * time.Hour)
			return models.MaaSAPIKeyCreateResponse{ID: "key", Key: "value", ExpiresAt: &expires}, nil
		},
	})

	_, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{"get//secrets", "create//secrets", "patch//secrets"}, capabilities)
}
