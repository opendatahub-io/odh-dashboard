package repositories

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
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
	subscriptions      []models.MaaSSubscription
	models             []models.MaaSNativeModel
	createKeyFn        func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error)
	searchKeysFn       func(models.MaaSAPIKeySearchRequest) ([]models.MaaSAPIKeyMetadata, error)
	searchKeysResultFn func(models.MaaSAPIKeySearchRequest) (models.MaaSAPIKeySearchResult, error)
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
) (models.MaaSAPIKeySearchResult, error) {
	if m.searchKeysResultFn != nil {
		return m.searchKeysResultFn(request)
	}
	if m.searchKeysFn != nil {
		keys, err := m.searchKeysFn(request)
		return models.MaaSAPIKeySearchResult{Keys: keys}, err
	}
	return models.MaaSAPIKeySearchResult{}, nil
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

func mustUnstructuredSecret(t *testing.T, secret *v1.Secret) *unstructured.Unstructured {
	t.Helper()
	payload, err := json.Marshal(secret)
	require.NoError(t, err)
	var object map[string]interface{}
	require.NoError(t, json.Unmarshal(payload, &object))
	return &unstructured.Unstructured{Object: object}
}

func mustUnstructuredStoredSecret(t *testing.T, secret *v1.Secret) *unstructured.Unstructured {
	t.Helper()
	stored := secret.DeepCopy()
	if stored.Data == nil {
		stored.Data = map[string][]byte{}
	}
	for key, value := range stored.StringData {
		stored.Data[key] = []byte(value)
	}
	stored.StringData = nil
	return mustUnstructuredSecret(t, stored)
}

func mustStoredSecretObject(t *testing.T, object *unstructured.Unstructured) *unstructured.Unstructured {
	t.Helper()
	stringData, ok := object.Object["stringData"].(map[string]interface{})
	require.True(t, ok)
	data := make(map[string]interface{}, len(stringData))
	for key, value := range stringData {
		data[key] = base64.StdEncoding.EncodeToString([]byte(value.(string)))
	}
	object.Object["data"] = data
	delete(object.Object, "stringData")
	return object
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

func TestSubscriptionPrincipalScopedNamesAvoidTupleCollisions(t *testing.T) {
	firstSecret := SubscriptionSecretNameForPrincipal("team-ns-bob", "ns", "alice@example.com")
	secondSecret := SubscriptionSecretNameForPrincipal("team", "ns", "bob-ns-alice@example.com")
	firstKey := subscriptionKeyNameForPrincipal("team-ns-bob", "ns", "alice@example.com")
	secondKey := subscriptionKeyNameForPrincipal("team", "ns", "bob-ns-alice@example.com")

	assert.NotEqual(t, firstSecret, secondSecret)
	assert.NotEqual(t, firstKey, secondKey)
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
		searchKeysFn: func(models.MaaSAPIKeySearchRequest) ([]models.MaaSAPIKeyMetadata, error) {
			return []models.MaaSAPIKeyMetadata{{ID: "existing-key", Status: "active"}}, nil
		},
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

func TestPrepareSubscriptionSecretRotatesWhenMaaSReportsEarlierExpiry(t *testing.T) {
	storedExpiry := time.Now().Add(18 * time.Hour).UTC()
	reportedExpiry := time.Now().Add(time.Hour).UTC()
	newExpiry := time.Now().Add(24 * time.Hour).UTC()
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
				maasKeyIDAnnotation:        "existing-key",
				maasExpiresAtAnnotation:    storedExpiry.Format(time.RFC3339),
			},
		},
		Data: map[string][]byte{
			"MAAS_BASE_URL": []byte("https://maas.example.com"),
			"MAAS_API_KEY":  []byte("existing-key-value"),
		},
	}
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return current.DeepCopy(), nil
		},
		patchResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_,
			_ string,
			_ types.PatchType,
			_ []byte,
		) (*unstructured.Unstructured, error) {
			return mustUnstructuredStoredSecret(t, generatedSecret(
				name,
				"ns",
				"enterprise",
				"alice@example.com",
				"replacement-key",
				"https://maas.example.com:443",
				"replacement-value",
				newExpiry,
			)), nil
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		searchKeysFn: func(models.MaaSAPIKeySearchRequest) ([]models.MaaSAPIKeyMetadata, error) {
			return []models.MaaSAPIKeyMetadata{{
				ID:             "existing-key",
				Status:         "active",
				ExpirationDate: &reportedExpiry,
			}}, nil
		},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			return models.MaaSAPIKeyCreateResponse{
				ID:        "replacement-key",
				Key:       "replacement-value",
				ExpiresAt: &newExpiry,
			}, nil
		},
	})

	rotation, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.NoError(t, err)
	require.NotNil(t, rotation)
	assert.False(t, rotation.Reused)
	assert.Equal(t, "replacement-key", rotation.KeyID)
}

func TestPrepareSubscriptionSecretFailsClosedWhenKeyStatusLookupFails(t *testing.T) {
	expiresAt := time.Now().Add(18 * time.Hour).UTC()
	name := SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com")
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return &v1.Secret{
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
			}, nil
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		searchKeysFn: func(models.MaaSAPIKeySearchRequest) ([]models.MaaSAPIKeyMetadata, error) {
			return nil, errors.New("key status lookup unavailable")
		},
	})

	_, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.Error(t, err)
	assert.ErrorContains(t, err, "failed to verify generated MaaS key status")
}

func TestPrepareSubscriptionSecretReusesKeyFoundOnLaterSearchPage(t *testing.T) {
	expiresAt := time.Now().Add(18 * time.Hour).UTC()
	name := SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com")
	var offsets []int
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return &v1.Secret{
				ObjectMeta: metav1.ObjectMeta{
					Name:      name,
					Namespace: "ns",
					Annotations: map[string]string{
						maasGeneratedAnnotation:    maasGeneratedValue,
						maasSubscriptionAnnotation: "enterprise",
						maasPrincipalAnnotation:    "alice@example.com",
						maasKeyIDAnnotation:        "later-page-key",
						maasExpiresAtAnnotation:    expiresAt.Format(time.RFC3339),
					},
				},
				Data: map[string][]byte{
					"MAAS_BASE_URL": []byte("https://maas.example.com"),
					"MAAS_API_KEY":  []byte("existing-key-value"),
				},
			}, nil
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		searchKeysResultFn: func(request models.MaaSAPIKeySearchRequest) (models.MaaSAPIKeySearchResult, error) {
			offsets = append(offsets, request.Pagination.Offset)
			if request.Pagination.Offset == 0 {
				firstPage := make([]models.MaaSAPIKeyMetadata, maasKeySearchPageSize)
				for index := range firstPage {
					firstPage[index] = models.MaaSAPIKeyMetadata{
						ID:     "unrelated-key",
						Status: "active",
					}
				}
				return models.MaaSAPIKeySearchResult{Keys: firstPage, HasMore: true}, nil
			}
			return models.MaaSAPIKeySearchResult{
				Keys: []models.MaaSAPIKeyMetadata{{ID: "later-page-key", Status: "active"}},
			}, nil
		},
	})

	rotation, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.NoError(t, err)
	require.NotNil(t, rotation)
	assert.True(t, rotation.Reused)
	assert.Equal(t, "later-page-key", rotation.KeyID)
	assert.Equal(t, []int{0, maasKeySearchPageSize}, offsets)
}

func TestMaaSKeySearchAdvancesByReturnedKeyCount(t *testing.T) {
	expiresAt := time.Now().Add(18 * time.Hour).UTC()
	name := SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com")
	var offsets []int
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return &v1.Secret{
				ObjectMeta: metav1.ObjectMeta{
					Name:      name,
					Namespace: "ns",
					Annotations: map[string]string{
						maasGeneratedAnnotation:    maasGeneratedValue,
						maasSubscriptionAnnotation: "enterprise",
						maasPrincipalAnnotation:    "alice@example.com",
						maasKeyIDAnnotation:        "short-page-key",
						maasExpiresAtAnnotation:    expiresAt.Format(time.RFC3339),
					},
				},
				Data: map[string][]byte{
					"MAAS_BASE_URL": []byte("https://maas.example.com"),
					"MAAS_API_KEY":  []byte("existing-key-value"),
				},
			}, nil
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		searchKeysResultFn: func(request models.MaaSAPIKeySearchRequest) (models.MaaSAPIKeySearchResult, error) {
			offsets = append(offsets, request.Pagination.Offset)
			if request.Pagination.Offset == 0 {
				return models.MaaSAPIKeySearchResult{
					Keys: []models.MaaSAPIKeyMetadata{
						{ID: "unrelated-key-1", Status: "active"},
						{ID: "unrelated-key-2", Status: "active"},
					},
					HasMore: true,
				}, nil
			}
			return models.MaaSAPIKeySearchResult{
				Keys: []models.MaaSAPIKeyMetadata{{ID: "short-page-key", Status: "active"}},
			}, nil
		},
	})

	rotation, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")

	require.NoError(t, err)
	require.NotNil(t, rotation)
	assert.True(t, rotation.Reused)
	assert.Equal(t, []int{0, 2}, offsets)
}

func TestGeneratedKeyIsActiveStopsAfterFindingTheKey(t *testing.T) {
	searchCalls := 0
	repo := newSubscriptionRepository(t, &mockK8sService{}, &mockMaaSBFFClient{
		searchKeysResultFn: func(models.MaaSAPIKeySearchRequest) (models.MaaSAPIKeySearchResult, error) {
			searchCalls++
			return models.MaaSAPIKeySearchResult{
				Keys:    []models.MaaSAPIKeyMetadata{{ID: "target-key", Status: "active"}},
				HasMore: true,
			}, nil
		},
	})

	active, err := repo.connection.generatedKeyIsActive(
		subscriptionContext(),
		"alice@example.com",
		"enterprise",
		&v1.Secret{ObjectMeta: metav1.ObjectMeta{
			Annotations: map[string]string{maasKeyIDAnnotation: "target-key"},
		}},
	)
	require.NoError(t, err)
	assert.True(t, active)
	assert.Equal(t, 1, searchCalls)
}

func TestReconcileCreatedKeyStopsAfterFindingAmbiguity(t *testing.T) {
	searchCalls := 0
	repo := newSubscriptionRepository(t, &mockK8sService{}, &mockMaaSBFFClient{
		searchKeysResultFn: func(models.MaaSAPIKeySearchRequest) (models.MaaSAPIKeySearchResult, error) {
			searchCalls++
			return models.MaaSAPIKeySearchResult{
				Keys: []models.MaaSAPIKeyMetadata{
					{Name: "deterministic-name"},
					{Name: "deterministic-name"},
				},
				HasMore: true,
			}, nil
		},
	})

	err := repo.connection.reconcileCreatedKey(
		subscriptionContext(),
		"alice@example.com",
		"enterprise",
		"deterministic-name",
	)
	require.Error(t, err)
	assert.ErrorContains(t, err, "multiple active keys")
	assert.Equal(t, 1, searchCalls)
}

func TestMaaSKeySearchRejectsEmptyPageWithMoreResults(t *testing.T) {
	searchCalls := 0
	repo := newSubscriptionRepository(t, &mockK8sService{}, &mockMaaSBFFClient{
		searchKeysResultFn: func(models.MaaSAPIKeySearchRequest) (models.MaaSAPIKeySearchResult, error) {
			searchCalls++
			return models.MaaSAPIKeySearchResult{HasMore: true}, nil
		},
	})

	err := repo.connection.visitMaaSAPIKeyPages(
		context.Background(),
		models.MaaSAPIKeySearchRequest{},
		func([]models.MaaSAPIKeyMetadata) bool { return false },
	)
	require.ErrorIs(t, err, ErrMaaSKeySearchInvalidPage)
	assert.Equal(t, 1, searchCalls)
}

func TestMaaSKeySearchRejectsPageThatExceedsRequestedLimit(t *testing.T) {
	searchCalls := 0
	repo := newSubscriptionRepository(t, &mockK8sService{}, &mockMaaSBFFClient{
		searchKeysResultFn: func(models.MaaSAPIKeySearchRequest) (models.MaaSAPIKeySearchResult, error) {
			searchCalls++
			return models.MaaSAPIKeySearchResult{
				Keys: make([]models.MaaSAPIKeyMetadata, maasKeySearchPageSize+1),
			}, nil
		},
	})

	err := repo.connection.visitMaaSAPIKeyPages(
		context.Background(),
		models.MaaSAPIKeySearchRequest{},
		func([]models.MaaSAPIKeyMetadata) bool {
			t.Fatal("oversized page must not reach the visitor")
			return false
		},
	)
	require.ErrorIs(t, err, ErrMaaSKeySearchInvalidPage)
	assert.Equal(t, 1, searchCalls)
}

func TestMaaSKeySearchStopsAtSafetyBudget(t *testing.T) {
	searchCalls := 0
	repo := newSubscriptionRepository(t, &mockK8sService{}, &mockMaaSBFFClient{
		searchKeysResultFn: func(models.MaaSAPIKeySearchRequest) (models.MaaSAPIKeySearchResult, error) {
			searchCalls++
			return models.MaaSAPIKeySearchResult{
				Keys:    []models.MaaSAPIKeyMetadata{{ID: "unrelated-key"}},
				HasMore: true,
			}, nil
		},
	})

	err := repo.connection.visitMaaSAPIKeyPages(
		context.Background(),
		models.MaaSAPIKeySearchRequest{},
		func([]models.MaaSAPIKeyMetadata) bool { return false },
	)
	require.ErrorIs(t, err, ErrMaaSKeySearchBudgetExceeded)
	assert.Equal(t, maxMaaSKeySearchPages, searchCalls)
}

func TestMaaSKeySearchHonorsContextCancellation(t *testing.T) {
	searchCalls := 0
	repo := newSubscriptionRepository(t, &mockK8sService{}, &mockMaaSBFFClient{
		searchKeysResultFn: func(models.MaaSAPIKeySearchRequest) (models.MaaSAPIKeySearchResult, error) {
			searchCalls++
			return models.MaaSAPIKeySearchResult{}, nil
		},
	})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	err := repo.connection.visitMaaSAPIKeyPages(
		ctx,
		models.MaaSAPIKeySearchRequest{},
		func([]models.MaaSAPIKeyMetadata) bool { return false },
	)
	require.ErrorIs(t, err, context.Canceled)
	assert.Equal(t, 0, searchCalls)
}

func TestPrepareSubscriptionSecretRotatesOwnedSecretWhenMaaSKeyIsRevoked(t *testing.T) {
	expiresAt := time.Now().Add(18 * time.Hour).UTC()
	name := SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com")
	newExpiry := time.Now().Add(24 * time.Hour).UTC()
	createCalls := 0
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return &v1.Secret{
				ObjectMeta: metav1.ObjectMeta{
					Name:      name,
					Namespace: "ns",
					Annotations: map[string]string{
						maasGeneratedAnnotation:    maasGeneratedValue,
						maasSubscriptionAnnotation: "enterprise",
						maasPrincipalAnnotation:    "alice@example.com",
						maasKeyIDAnnotation:        "revoked-key",
						maasExpiresAtAnnotation:    expiresAt.Format(time.RFC3339),
					},
				},
				Data: map[string][]byte{
					"MAAS_BASE_URL": []byte("https://maas.example.com"),
					"MAAS_API_KEY":  []byte("revoked-value"),
				},
			}, nil
		},
		patchResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_,
			_ string,
			_ types.PatchType,
			_ []byte,
		) (*unstructured.Unstructured, error) {
			return mustUnstructuredStoredSecret(t, generatedSecret(
				name,
				"ns",
				"enterprise",
				"alice@example.com",
				"replacement-key",
				"https://maas.example.com:443",
				"replacement-value",
				newExpiry,
			)), nil
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		searchKeysFn: func(models.MaaSAPIKeySearchRequest) ([]models.MaaSAPIKeyMetadata, error) {
			return []models.MaaSAPIKeyMetadata{{ID: "revoked-key", Status: "revoked"}}, nil
		},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			createCalls++
			return models.MaaSAPIKeyCreateResponse{
				ID:        "replacement-key",
				Key:       "replacement-value",
				ExpiresAt: &newExpiry,
			}, nil
		},
	})

	rotation, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.NoError(t, err)
	require.NotNil(t, rotation)
	assert.False(t, rotation.Reused)
	assert.Equal(t, "replacement-key", rotation.KeyID)
	assert.Equal(t, 1, createCalls)
}

func TestPrepareSubscriptionSecretDoesNotReuseIncompleteConnection(t *testing.T) {
	expiresAt := time.Now().Add(18 * time.Hour).UTC()
	newExpiry := time.Now().Add(24 * time.Hour).UTC()
	name := SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com")
	createCalls := 0
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return &v1.Secret{
				ObjectMeta: metav1.ObjectMeta{
					Name:      name,
					Namespace: "ns",
					Annotations: map[string]string{
						maasGeneratedAnnotation:    maasGeneratedValue,
						maasSubscriptionAnnotation: "enterprise",
						maasPrincipalAnnotation:    "alice@example.com",
						maasKeyIDAnnotation:        "old-key",
						maasExpiresAtAnnotation:    expiresAt.Format(time.RFC3339),
					},
				},
				Data: map[string][]byte{"MAAS_API_KEY": []byte("old-key-value")},
			}, nil
		},
		createResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_ string,
			object *unstructured.Unstructured,
		) (*unstructured.Unstructured, error) {
			return mustStoredSecretObject(t, object), nil
		},
		patchResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_,
			_ string,
			_ types.PatchType,
			_ []byte,
		) (*unstructured.Unstructured, error) {
			return mustUnstructuredStoredSecret(t, generatedSecret(
				name,
				"ns",
				"enterprise",
				"alice@example.com",
				"new-key",
				"https://maas.example.com:443",
				"new-value",
				newExpiry,
			)), nil
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			createCalls++
			return models.MaaSAPIKeyCreateResponse{ID: "new-key", Key: "new-value", ExpiresAt: &newExpiry}, nil
		},
	})

	_, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.NoError(t, err)
	assert.Equal(t, 1, createCalls)
}

func TestPrepareSubscriptionSecretRequiresReportedExpiry(t *testing.T) {
	repo := newSubscriptionRepository(t, &mockK8sService{}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			return models.MaaSAPIKeyCreateResponse{ID: "key-id", Key: "key"}, nil
		},
	})

	_, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.Error(t, err)
	assert.ErrorIs(t, err, ErrMaaSLifecycleRecoveryPending)
}

func TestValidateManualSecretRejectsGeneratedSecret(t *testing.T) {
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return &v1.Secret{ObjectMeta: metav1.ObjectMeta{
				Annotations: map[string]string{maasGeneratedAnnotation: maasGeneratedValue},
			}}, nil
		},
	}, &mockMaaSBFFClient{})

	err := repo.MaaSConnectionService().ValidateManualSecret(subscriptionContext(), "ns", "generated")
	require.Error(t, err)
	assert.ErrorIs(t, err, ErrMaaSGeneratedSecretManual)
}

func TestValidateManualSecretAllowsOrdinarySecret(t *testing.T) {
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return &v1.Secret{}, nil
		},
	}, &mockMaaSBFFClient{})

	require.NoError(t, repo.MaaSConnectionService().ValidateManualSecret(
		subscriptionContext(),
		"ns",
		"manual",
	))
}

func TestPrepareSubscriptionSecretRotatesNearExpiryWithoutRevokingPreviousKey(t *testing.T) {
	expiresAt := time.Now().Add(1 * time.Hour).UTC()
	newExpiry := time.Now().Add(24 * time.Hour).UTC()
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
			stored := generatedSecret(
				name,
				"ns",
				"enterprise",
				"alice@example.com",
				"new-key",
				"https://maas.example.com:443",
				"new-key-value",
				newExpiry,
			)
			stored.Data = map[string][]byte{
				"MAAS_BASE_URL": []byte("https://maas.example.com:443"),
				"MAAS_API_KEY":  []byte("new-key-value"),
			}
			stored.StringData = nil
			return mustUnstructuredSecret(t, stored), nil
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		createKeyFn: func(request models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			assert.Equal(t, subscriptionKeyNameForPrincipal("enterprise", "ns", "alice@example.com"), request.Name)
			return models.MaaSAPIKeyCreateResponse{
				ID:        "new-key",
				Key:       "new-key-value",
				Name:      request.Name,
				ExpiresAt: &newExpiry,
			}, nil
		},
	})

	rotation, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.NoError(t, err)
	require.NotNil(t, rotation)
	assert.False(t, rotation.Reused)
	assert.Equal(t, "new-key", rotation.KeyID)
	var patchObject map[string]interface{}
	require.NoError(t, json.Unmarshal(patch, &patchObject))
	data, ok := patchObject["data"].(map[string]interface{})
	require.True(t, ok)
	encodedKey, ok := data["MAAS_API_KEY"].(string)
	require.True(t, ok)
	decodedKey, err := base64.StdEncoding.DecodeString(encodedKey)
	require.NoError(t, err)
	assert.Equal(t, "new-key-value", string(decodedKey))
	encodedBaseURL, ok := data["MAAS_BASE_URL"].(string)
	require.True(t, ok)
	decodedBaseURL, err := base64.StdEncoding.DecodeString(encodedBaseURL)
	require.NoError(t, err)
	assert.Equal(t, "https://maas.example.com:443", string(decodedBaseURL))
}

func TestPrepareSubscriptionSecretReusesActiveWinnerAfterCreateConflict(t *testing.T) {
	name := SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com")
	winnerExpiry := time.Now().Add(24 * time.Hour).UTC()
	winner := generatedSecret(
		name,
		"ns",
		"enterprise",
		"alice@example.com",
		"winner-key",
		"https://maas.example.com",
		"winner-value",
		winnerExpiry,
	)
	winner.Data = map[string][]byte{
		"MAAS_BASE_URL": []byte("https://maas.example.com"),
		"MAAS_API_KEY":  []byte("winner-value"),
	}
	winner.StringData = nil
	readCount := 0
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			readCount++
			if readCount < 3 {
				return nil, kubernetes.ErrNotFound
			}
			return winner.DeepCopy(), nil
		},
		createResourceFn: func(
			context.Context,
			schema.GroupVersionResource,
			string,
			*unstructured.Unstructured,
		) (*unstructured.Unstructured, error) {
			return nil, &kubernetes.ConflictError{Resource: "secrets", Name: name}
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		searchKeysFn: func(request models.MaaSAPIKeySearchRequest) ([]models.MaaSAPIKeyMetadata, error) {
			assert.Equal(t, "alice@example.com", request.Filters.Username)
			return []models.MaaSAPIKeyMetadata{{ID: "winner-key", Status: "active"}}, nil
		},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			expires := time.Now().Add(24 * time.Hour)
			return models.MaaSAPIKeyCreateResponse{ID: "losing-key", Key: "losing-value", ExpiresAt: &expires}, nil
		},
	})

	rotation, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.NoError(t, err)
	require.NotNil(t, rotation)
	assert.True(t, rotation.Reused)
	assert.Equal(t, "winner-key", rotation.KeyID)
}

func TestPrepareSubscriptionSecretRejectsMutatedSuccessfulWrite(t *testing.T) {
	name := SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com")
	expires := time.Now().Add(24 * time.Hour).UTC()
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return nil, kubernetes.ErrNotFound
		},
		createResourceFn: func(
			context.Context,
			schema.GroupVersionResource,
			string,
			*unstructured.Unstructured,
		) (*unstructured.Unstructured, error) {
			mutated := generatedSecret(
				name,
				"ns",
				"enterprise",
				"alice@example.com",
				"new-key",
				"https://maas.example.com:443",
				"new-value",
				expires,
			)
			mutated.Data = map[string][]byte{"MAAS_BASE_URL": []byte("https://maas.example.com:443")}
			mutated.StringData = nil
			return mustUnstructuredSecret(t, mutated), nil
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			return models.MaaSAPIKeyCreateResponse{ID: "new-key", Key: "new-value", ExpiresAt: &expires}, nil
		},
	})

	_, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.ErrorIs(t, err, ErrMaaSLifecycleRecoveryPending)
}

func TestPrepareSubscriptionSecretRejectsLegacySharedSecret(t *testing.T) {
	legacy := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:      "autorag-maas-enterprise-legacy",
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
			return mustStoredSecretObject(t, object), nil
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
	})

	rotation, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.NoError(t, err)
	assert.NotNil(t, rotation)
	assert.NotEqual(t, legacy.Name, rotation.SecretName)
}

func TestPrepareSecretForRetryLeavesManualSecretUnchanged(t *testing.T) {
	getCalls := 0
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			getCalls++
			return nil, errors.New("manual Secret should not be inspected")
		},
	}, &mockMaaSBFFClient{})

	err := repo.MaaSConnectionService().PrepareSecretForRetry(
		subscriptionContext(),
		"ns",
		"manual-maas",
	)
	require.NoError(t, err)
	assert.Zero(t, getCalls)
}

func TestPrepareSecretForRetryReusesOwnedGeneratedSecret(t *testing.T) {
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
		searchKeysFn: func(models.MaaSAPIKeySearchRequest) ([]models.MaaSAPIKeyMetadata, error) {
			return []models.MaaSAPIKeyMetadata{{ID: "existing-key", Status: "active"}}, nil
		},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			createCalls++
			return models.MaaSAPIKeyCreateResponse{}, errors.New("should not create")
		},
	})

	err := repo.MaaSConnectionService().PrepareSecretForRetry(
		subscriptionContext(),
		"ns",
		name,
	)
	require.NoError(t, err)
	assert.Zero(t, createCalls)
}

func TestPrepareSecretForRetryRotatesNearExpiryGeneratedSecret(t *testing.T) {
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
				maasExpiresAtAnnotation:    time.Now().Add(time.Hour).UTC().Format(time.RFC3339),
			},
		},
		Data: map[string][]byte{
			"MAAS_BASE_URL": []byte("https://maas.example.com"),
			"MAAS_API_KEY":  []byte("old-key-value"),
		},
	}
	newExpiry := time.Now().Add(24 * time.Hour).UTC()
	createCalls := 0
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return current.DeepCopy(), nil
		},
		patchResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_,
			_ string,
			_ types.PatchType,
			_ []byte,
		) (*unstructured.Unstructured, error) {
			return mustUnstructuredStoredSecret(t, generatedSecret(
				name,
				"ns",
				"enterprise",
				"alice@example.com",
				"new-key",
				"https://maas.example.com:443",
				"new-key-value",
				newExpiry,
			)), nil
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			createCalls++
			return models.MaaSAPIKeyCreateResponse{
				ID:        "new-key",
				Key:       "new-key-value",
				ExpiresAt: &newExpiry,
			}, nil
		},
	})

	err := repo.MaaSConnectionService().PrepareSecretForRetry(
		subscriptionContext(),
		"ns",
		name,
	)
	require.NoError(t, err)
	assert.Equal(t, 1, createCalls)
}

func TestPrepareSecretForRetryRejectsGeneratedSecretOwnedByAnotherPrincipal(t *testing.T) {
	name := SubscriptionSecretNameForPrincipal("enterprise", "ns", "bob@example.com")
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return &v1.Secret{
				ObjectMeta: metav1.ObjectMeta{
					Name:      name,
					Namespace: "ns",
					Annotations: map[string]string{
						maasGeneratedAnnotation:    maasGeneratedValue,
						maasSubscriptionAnnotation: "enterprise",
						maasPrincipalAnnotation:    "bob@example.com",
						maasKeyIDAnnotation:        "bob-key",
						maasExpiresAtAnnotation:    time.Now().Add(18 * time.Hour).UTC().Format(time.RFC3339),
					},
				},
				Data: map[string][]byte{
					"MAAS_BASE_URL": []byte("https://maas.example.com"),
					"MAAS_API_KEY":  []byte("bob-key-value"),
				},
			}, nil
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
	})

	err := repo.MaaSConnectionService().PrepareSecretForRetry(
		subscriptionContext(),
		"ns",
		name,
	)
	require.Error(t, err)
	assert.ErrorIs(t, err, ErrMaaSLifecycleRecoveryPending)
}

func TestPrepareSecretForRetryRejectsNonCanonicalGeneratedSecretName(t *testing.T) {
	wrongName := "autorag-maas-enterprise-wrong"
	createCalls := 0
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return &v1.Secret{
				ObjectMeta: metav1.ObjectMeta{
					Name:      wrongName,
					Namespace: "ns",
					Annotations: map[string]string{
						maasGeneratedAnnotation:    maasGeneratedValue,
						maasSubscriptionAnnotation: "enterprise",
						maasPrincipalAnnotation:    "alice@example.com",
						maasKeyIDAnnotation:        "key-id",
						maasExpiresAtAnnotation:    time.Now().Add(18 * time.Hour).UTC().Format(time.RFC3339),
					},
				},
				Data: map[string][]byte{
					"MAAS_BASE_URL": []byte("https://maas.example.com"),
					"MAAS_API_KEY":  []byte("value"),
				},
			}, nil
		},
	}, &mockMaaSBFFClient{
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			createCalls++
			return models.MaaSAPIKeyCreateResponse{}, nil
		},
	})

	err := repo.MaaSConnectionService().PrepareSecretForRetry(
		subscriptionContext(),
		"ns",
		wrongName,
	)
	require.Error(t, err)
	assert.ErrorIs(t, err, ErrMaaSLifecycleRecoveryPending)
	assert.Zero(t, createCalls)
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

func TestPrepareSubscriptionSecretPreservesRecoveryPendingWhenCandidateVerificationFails(t *testing.T) {
	oldExpiry := time.Now().Add(time.Hour).UTC()
	candidateExpiry := time.Now().Add(18 * time.Hour).UTC()
	newExpiry := time.Now().Add(24 * time.Hour).UTC()
	name := SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com")
	oldSecret := &v1.Secret{
		ObjectMeta: metav1.ObjectMeta{
			Name:      name,
			Namespace: "ns",
			Annotations: map[string]string{
				maasGeneratedAnnotation:    maasGeneratedValue,
				maasSubscriptionAnnotation: "enterprise",
				maasPrincipalAnnotation:    "alice@example.com",
				maasKeyIDAnnotation:        "old-key",
				maasExpiresAtAnnotation:    oldExpiry.Format(time.RFC3339),
			},
		},
		Data: map[string][]byte{"MAAS_API_KEY": []byte("old-value")},
	}
	candidate := generatedSecret(
		name,
		"ns",
		"enterprise",
		"alice@example.com",
		"candidate-key",
		"https://maas.example.com",
		"candidate-value",
		candidateExpiry,
	)
	candidate.Data = map[string][]byte{
		"MAAS_BASE_URL": []byte("https://maas.example.com"),
		"MAAS_API_KEY":  []byte("candidate-value"),
	}
	candidate.StringData = nil
	readCount := 0
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			readCount++
			if readCount == 1 {
				return oldSecret.DeepCopy(), nil
			}
			return candidate.DeepCopy(), nil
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
		searchKeysFn: func(models.MaaSAPIKeySearchRequest) ([]models.MaaSAPIKeyMetadata, error) {
			return nil, errors.New("status lookup unavailable")
		},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			return models.MaaSAPIKeyCreateResponse{
				ID:        "new-key",
				Key:       "new-value",
				ExpiresAt: &newExpiry,
			}, nil
		},
	})

	_, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.Error(t, err)
	assert.ErrorIs(t, err, ErrMaaSLifecycleRecoveryPending)
	assert.ErrorContains(t, err, "unable to verify the installed generated MaaS Secret")
}

func TestPrepareSubscriptionSecretPreservesDefinitiveSecretWriteRejection(t *testing.T) {
	expiresAt := time.Now().Add(time.Hour).UTC()
	name := SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com")
	searchCalls := 0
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
		Data: map[string][]byte{"MAAS_API_KEY": []byte("old-value")},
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
			return nil, &kubernetes.ForbiddenError{Resource: "Secret", Action: "patch"}
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		searchKeysFn: func(models.MaaSAPIKeySearchRequest) ([]models.MaaSAPIKeyMetadata, error) {
			searchCalls++
			return nil, nil
		},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			expires := time.Now().Add(24 * time.Hour)
			return models.MaaSAPIKeyCreateResponse{ID: "new-key", Key: "new-value", ExpiresAt: &expires}, nil
		},
	})

	_, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.ErrorIs(t, err, kubernetes.ErrForbidden)
	assert.NotErrorIs(t, err, ErrMaaSLifecycleRecoveryPending)
	assert.Zero(t, searchCalls)
}

func TestPrepareSubscriptionSecretRecoversCommittedWriteWithLostResponse(t *testing.T) {
	expiresAt := time.Now().Add(time.Hour).UTC()
	newExpiry := time.Now().Add(24 * time.Hour).UTC()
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
			"MAAS_API_KEY":  []byte("old-value"),
		},
	}
	committed := generatedSecret(
		name,
		"ns",
		"enterprise",
		"alice@example.com",
		"new-key",
		"https://maas.example.com:443",
		"new-value",
		newExpiry,
	)
	committed.Data = map[string][]byte{
		"MAAS_BASE_URL": []byte("https://maas.example.com:443"),
		"MAAS_API_KEY":  []byte("new-value"),
	}
	committed.StringData = nil
	require.True(t, generatedSecretMatches(
		committed,
		generatedSecret(
			name,
			"ns",
			"enterprise",
			"alice@example.com",
			"new-key",
			"https://maas.example.com:443",
			"new-value",
			newExpiry,
		),
		"enterprise",
		"ns",
		"alice@example.com",
		"new-key",
	))
	readCount := 0
	repo := newSubscriptionRepository(t, &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			readCount++
			if readCount <= 2 {
				return current.DeepCopy(), nil
			}
			return committed.DeepCopy(), nil
		},
		patchResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_,
			resourceName string,
			_ types.PatchType,
			patchData []byte,
		) (*unstructured.Unstructured, error) {
			require.Equal(t, name, resourceName)
			var patchObject map[string]interface{}
			require.NoError(t, json.Unmarshal(patchData, &patchObject))
			data, ok := patchObject["data"].(map[string]interface{})
			require.True(t, ok)
			assert.Equal(t, base64.StdEncoding.EncodeToString([]byte("new-value")), data["MAAS_API_KEY"])
			committed.ResourceVersion = "8"
			committed.Data["MAAS_BASE_URL"] = []byte("https://maas.example.com:443")
			committed.Data["MAAS_API_KEY"] = []byte("new-value")
			return nil, errors.New("write response lost after commit")
		},
	}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			return models.MaaSAPIKeyCreateResponse{
				ID:        "new-key",
				Key:       "new-value",
				ExpiresAt: &newExpiry,
			}, nil
		},
	})

	rotation, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.NoError(t, err)
	require.NotNil(t, rotation)
	assert.True(t, rotation.Reused)
	assert.Equal(t, "new-key", rotation.KeyID)
}

func TestPrepareSubscriptionSecretReconcilesAmbiguousKeyCreation(t *testing.T) {
	searchCalls := 0
	repo := newSubscriptionRepository(t, &mockK8sService{}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			return models.MaaSAPIKeyCreateResponse{}, errors.New("timeout")
		},
		searchKeysFn: func(request models.MaaSAPIKeySearchRequest) ([]models.MaaSAPIKeyMetadata, error) {
			searchCalls++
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
	assert.Equal(t, 1, searchCalls)
}

func TestPrepareSubscriptionSecretReportsRecoveryPendingWhenAmbiguousSearchFindsNothing(t *testing.T) {
	searchCalls := 0
	repo := newSubscriptionRepository(t, &mockK8sService{}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			return models.MaaSAPIKeyCreateResponse{}, errors.New("timeout")
		},
		searchKeysResultFn: func(models.MaaSAPIKeySearchRequest) (models.MaaSAPIKeySearchResult, error) {
			searchCalls++
			return models.MaaSAPIKeySearchResult{}, nil
		},
	})

	_, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")

	require.Error(t, err)
	assert.ErrorIs(t, err, ErrMaaSLifecycleRecoveryPending)
	assert.Equal(t, 1, searchCalls)
}

func TestPrepareSubscriptionSecretPreservesDefinitiveKeyCreationRejection(t *testing.T) {
	searchCalls := 0
	repo := newSubscriptionRepository(t, &mockK8sService{}, &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			return models.MaaSAPIKeyCreateResponse{}, &maas.MaaSBFFError{
				StatusCode: http.StatusUnauthorized,
				Message:    "MaaS BFF rejected the request",
			}
		},
		searchKeysFn: func(models.MaaSAPIKeySearchRequest) ([]models.MaaSAPIKeyMetadata, error) {
			searchCalls++
			return []models.MaaSAPIKeyMetadata{{
				ID:               "older-key",
				Name:             subscriptionKeyNameForPrincipal("enterprise", "ns", "alice@example.com"),
				SubscriptionName: "enterprise",
				Status:           "active",
			}}, nil
		},
	})

	_, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.Error(t, err)
	var bffErr *maas.MaaSBFFError
	require.ErrorAs(t, err, &bffErr)
	assert.Equal(t, http.StatusUnauthorized, bffErr.StatusCode)
	assert.Zero(t, searchCalls)
	assert.NotErrorIs(t, err, ErrMaaSLifecycleRecoveryPending)
}

func TestMaaSKeyCreationServerErrorsAreAmbiguous(t *testing.T) {
	assert.True(t, isAmbiguousMaaSKeyCreationError(&maas.MaaSBFFError{StatusCode: http.StatusBadGateway}))
	assert.True(t, isAmbiguousMaaSKeyCreationError(&maas.MaaSBFFError{StatusCode: http.StatusGatewayTimeout}))
	assert.False(t, isAmbiguousMaaSKeyCreationError(&maas.MaaSBFFError{StatusCode: http.StatusBadRequest}))
}

func TestModelSubscriptionReferenceIsTrimmed(t *testing.T) {
	assert.True(t, modelBelongsToSubscription(
		models.MaaSNativeModel{
			Subscriptions: []models.MaaSSubscriptionRef{{Name: " enterprise "}},
		},
		"enterprise",
	))
}

func TestPrepareSubscriptionSecretChecksResourceScopedSecretPermissions(t *testing.T) {
	var capabilities []string
	secretName := SubscriptionSecretNameForPrincipal("enterprise", "ns", "alice@example.com")
	repo := newSubscriptionRepository(t, &mockK8sService{
		canAccessResourceFn: func(
			_context context.Context,
			_ string,
			verb,
			group,
			resource,
			name string,
		) (bool, error) {
			capabilities = append(capabilities, strings.Join([]string{verb, group, resource, name}, "/"))
			return true, nil
		},
		createResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_ string,
			object *unstructured.Unstructured,
		) (*unstructured.Unstructured, error) {
			return mustStoredSecretObject(t, object), nil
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
	assert.ElementsMatch(
		t,
		[]string{
			"get//secrets/" + secretName,
			"create//secrets/",
			"patch//secrets/" + secretName,
		},
		capabilities,
	)
}

func TestPrepareSubscriptionSecretFailsWhenSecretPermissionIsDenied(t *testing.T) {
	repo := newSubscriptionRepository(t, &mockK8sService{
		canAccessResourceFn: func(
			_context context.Context,
			_ string,
			verb,
			_,
			_,
			_ string,
		) (bool, error) {
			return verb != "create", nil
		},
	}, &mockMaaSBFFClient{})

	_, err := repo.PrepareSubscriptionSecret(subscriptionContext(), "ns", "enterprise")
	require.ErrorIs(t, err, kubernetes.ErrForbidden)
}

func TestHasMaaSKeyRunway(t *testing.T) {
	now := time.Date(2026, time.January, 1, 12, 0, 0, 0, time.UTC)
	assert.True(t, hasMaaSKeyRunway(now.Add(maasKeyRunway+time.Second), now))
	assert.False(t, hasMaaSKeyRunway(now.Add(maasKeyRunway), now))
}

func TestGeneratedSecretHasMaaSKeyRunway(t *testing.T) {
	valid := generatedSecret(
		"secret",
		"ns",
		"enterprise",
		"alice@example.com",
		"key",
		"https://maas.example.com",
		"value",
		time.Now().Add(maasKeyRunway+time.Hour),
	)
	expired := valid.DeepCopy()
	expired.Annotations[maasExpiresAtAnnotation] = time.Now().Add(maasKeyRunway - time.Hour).Format(time.RFC3339)

	assert.True(t, generatedSecretHasMaaSKeyRunway(valid))
	assert.False(t, generatedSecretHasMaaSKeyRunway(expired))
}

func TestGetMaaSModels(t *testing.T) {
	k8s := &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return &v1.Secret{
				ObjectMeta: metav1.ObjectMeta{Name: "maas", Namespace: "ns"},
				Data: map[string][]byte{
					"MAAS_BASE_URL": []byte("https://maas.example.com/"),
					"MAAS_API_KEY":  []byte("key"),
				},
			}, nil
		},
	}
	client := &mockMaaSClient{
		listModelsFn: func(_ context.Context, baseURL, apiKey string) ([]models.MaaSNativeModel, error) {
			if baseURL != "https://maas.example.com/" || apiKey != "key" {
				t.Fatalf("unexpected credentials: %q %q", baseURL, apiKey)
			}
			return []models.MaaSNativeModel{
				{ID: "model-a", OwnedBy: "models", Ready: true, ModelDetails: &models.MaaSModelDetails{DisplayName: "Model A", Description: "Description"}},
				{ID: "model-b", Ready: false},
				{ID: "", Ready: true},
			}, nil
		},
	}

	repo := NewMaaSRepository(slog.Default(), client, k8s)
	got, err := repo.GetMaaSModels(context.Background(), "ns", "maas")
	require.NoError(t, err)
	require.Len(t, got.Models, 2)
	assert.Equal(t, "Model A", got.Models[0].DisplayName)
	assert.Equal(t, "model-b", got.Models[1].ID)
}

func TestGetMaaSModelsRequiresCredentials(t *testing.T) {
	k8s := &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return &v1.Secret{Data: map[string][]byte{"MAAS_BASE_URL": []byte("https://maas.example.com")}}, nil
		},
	}
	repo := NewMaaSRepository(slog.Default(), &mockMaaSClient{}, k8s)
	_, err := repo.GetMaaSModels(context.Background(), "ns", "maas")
	assert.ErrorIs(t, err, ErrMaaSCredentialValidation)
}

func TestGetMaaSModelsRejectsGeneratedSecret(t *testing.T) {
	k8s := &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return &v1.Secret{
				ObjectMeta: metav1.ObjectMeta{
					Name: "generated",
					Annotations: map[string]string{
						maasGeneratedAnnotation: maasGeneratedValue,
					},
				},
				Data: map[string][]byte{
					"MAAS_BASE_URL": []byte("https://maas.example.com"),
					"MAAS_API_KEY":  []byte("usable-key"),
				},
			}, nil
		},
	}
	client := &mockMaaSClient{
		listModelsFn: func(context.Context, string, string) ([]models.MaaSNativeModel, error) {
			t.Fatal("generated Secrets must not reach manual model discovery")
			return nil, nil
		},
	}
	repo := NewMaaSRepository(slog.Default(), client, k8s)

	_, err := repo.GetMaaSModels(context.Background(), "ns", "generated")

	assert.ErrorIs(t, err, ErrMaaSGeneratedSecretManual)
}

func TestGetMaaSModelsPropagatesURLValidation(t *testing.T) {
	k8s := &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return &v1.Secret{Data: map[string][]byte{
				"MAAS_BASE_URL": []byte("https://maas-api.namespace.svc.cluster.local"),
				"MAAS_API_KEY":  []byte("key"),
			}}, nil
		},
	}
	client := &mockMaaSClient{
		listModelsFn: func(context.Context, string, string) ([]models.MaaSNativeModel, error) {
			return nil, maas.NewMaaSError(maas.ErrCodeInvalidRequest, "MaaS base URL must use HTTPS for non-local endpoints", http.StatusBadRequest)
		},
	}

	repo := NewMaaSRepository(slog.Default(), client, k8s)
	_, err := repo.GetMaaSModels(context.Background(), "ns", "maas")
	var maaSErr *maas.MaaSError
	require.ErrorAs(t, err, &maaSErr)
	assert.Equal(t, http.StatusBadRequest, maaSErr.StatusCode)
	assert.Equal(t, maas.ErrCodeInvalidRequest, maaSErr.Code)
}

func TestGetMaaSModelsAttachesDiscoveredTrustedOrigin(t *testing.T) {
	resolver := repositoryGatewayResolver{origin: maas.MaaSOrigin{Host: "maas.apps.example.com", Port: "443"}}
	k8s := &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return &v1.Secret{Data: map[string][]byte{
				"MAAS_BASE_URL": []byte("https://maas.apps.example.com/maas-api"),
				"MAAS_API_KEY":  []byte("key"),
			}}, nil
		},
	}
	client := &mockMaaSClient{
		listModelsFn: func(ctx context.Context, baseURL, apiKey string) ([]models.MaaSNativeModel, error) {
			assert.Equal(t, "https://maas.apps.example.com/maas-api", baseURL)
			assert.Equal(t, "key", apiKey)
			origin, ok := maas.TrustedMaaSOriginFromContext(ctx)
			if !ok || !origin.Equal(resolver.origin) {
				return nil, errors.New("trusted MaaS origin was not attached")
			}
			return []models.MaaSNativeModel{{ID: "model-a"}}, nil
		},
	}

	repo := NewMaaSRepository(slog.Default(), client, k8s, resolver)
	data, err := repo.GetMaaSModels(context.Background(), "ns", "maas")
	require.NoError(t, err)
	require.Len(t, data.Models, 1)
}
