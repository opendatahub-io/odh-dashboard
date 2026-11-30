package repositories

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"testing"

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
	return m.listModelsFn(ctx, baseURL, apiKey)
}

var _ maas.MaaSClientInterface = (*mockMaaSClient)(nil)

type mockMaaSBFFClient struct {
	subscriptions []models.MaaSSubscription
	models        []models.MaaSNativeModel
	createKeyFn   func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error)
	revokeKeyFn   func(string) error
}

func (m *mockMaaSBFFClient) ListSubscriptions(context.Context) ([]models.MaaSSubscription, error) {
	return m.subscriptions, nil
}

func (m *mockMaaSBFFClient) ListModels(context.Context) ([]models.MaaSNativeModel, error) {
	return m.models, nil
}

func (m *mockMaaSBFFClient) CreateAPIKey(_ context.Context, request models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
	if m.createKeyFn != nil {
		return m.createKeyFn(request)
	}
	return models.MaaSAPIKeyCreateResponse{ID: "key-id", Key: "key"}, nil
}

func (m *mockMaaSBFFClient) RevokeAPIKey(_ context.Context, id string) error {
	if m.revokeKeyFn != nil {
		return m.revokeKeyFn(id)
	}
	return nil
}

var _ maas.MaaSBFFClientInterface = (*mockMaaSBFFClient)(nil)

func TestSubscriptionSecretName(t *testing.T) {
	first := SubscriptionSecretName("Enterprise/Subscription")
	second := SubscriptionSecretName("Enterprise/Subscription")
	other := SubscriptionSecretName("enterprise-subscription")

	if first != second {
		t.Fatal("expected deterministic Secret name")
	}
	if first == other {
		t.Fatal("expected normalized identifiers to remain collision-resistant")
	}
	if len(first) > 63 {
		t.Fatalf("Secret name is too long: %d", len(first))
	}
	if strings.Trim(first, "abcdefghijklmnopqrstuvwxyz0123456789-") != "" {
		t.Fatalf("Secret name is not DNS-safe: %q", first)
	}
	if keyName := subscriptionKeyName(strings.Repeat("x", 200)); len(keyName) > 63 {
		t.Fatalf("API key name is too long: %d", len(keyName))
	}
}

func TestListSubscriptionsSortsByPriorityAndStableName(t *testing.T) {
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		&mockK8sService{},
		nil,
		&mockMaaSBFFClient{
			subscriptions: []models.MaaSSubscription{
				{Name: "zulu", DisplayName: "Zulu", Priority: 10},
				{Name: "alpha", DisplayName: "Alpha", Priority: 10},
				{Name: "low", DisplayName: "Low", Priority: 1},
			},
		},
	)

	got, err := repo.ListSubscriptions(context.Background(), "ns")
	require.NoError(t, err)
	require.Len(t, got, 3)
	assert.Equal(t, []string{"alpha", "zulu", "low"}, []string{got[0].Name, got[1].Name, got[2].Name})
	assert.NotEmpty(t, got[0].SecretName)
}

func TestGetMaaSModelsForSubscriptionFiltersEnrichedModels(t *testing.T) {
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		&mockK8sService{},
		nil,
		&mockMaaSBFFClient{
			subscriptions: []models.MaaSSubscription{{Name: "selected", Priority: 1}},
			models: []models.MaaSNativeModel{
				{ID: "selected-model", Ready: true, Subscriptions: []models.MaaSSubscriptionRef{{Name: "selected"}}},
				{ID: "other-model", Ready: true, Subscriptions: []models.MaaSSubscriptionRef{{Name: "other"}}},
				{ID: "unready-model", Ready: false, Subscriptions: []models.MaaSSubscriptionRef{{Name: "selected"}}},
			},
		},
	)

	got, err := repo.GetMaaSModelsForSubscription(context.Background(), "ns", "selected")
	require.NoError(t, err)
	require.Len(t, got.Models, 2)
	assert.Equal(t, "selected-model", got.Models[0].ID)
	assert.False(t, got.Models[1].Ready)
}

func TestPrepareSubscriptionSecretCreatesRegularKeyAndSecret(t *testing.T) {
	var created *unstructured.Unstructured
	var keyRequest models.MaaSAPIKeyCreateRequest
	k8s := &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return nil, kubernetes.ErrNotFound
		},
		createResourceFn: func(_ context.Context, _ schema.GroupVersionResource, _ string, obj *unstructured.Unstructured) (*unstructured.Unstructured, error) {
			created = obj
			return obj, nil
		},
	}
	bff := &mockMaaSBFFClient{
		subscriptions: []models.MaaSSubscription{{Name: "enterprise", Priority: 10}},
		createKeyFn: func(request models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
			keyRequest = request
			return models.MaaSAPIKeyCreateResponse{ID: "new-key-id", Key: "new-key"}, nil
		},
	}
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		k8s,
		repositoryGatewayResolver{origin: maas.MaaSOrigin{Host: "maas.apps.example.com", Port: "443"}},
		bff,
	)

	rotation, err := repo.PrepareSubscriptionSecret(context.Background(), "ns", "enterprise")
	require.NoError(t, err)
	require.NotNil(t, created)
	assert.Equal(t, "24h", keyRequest.ExpiresIn)
	assert.False(t, keyRequest.Ephemeral)
	assert.Equal(t, "enterprise", keyRequest.Subscription)
	assert.Equal(t, SubscriptionSecretName("enterprise"), rotation.SecretName)
	metadata := created.Object["metadata"].(map[string]interface{})
	annotations := metadata["annotations"].(map[string]interface{})
	assert.Equal(t, "true", annotations[maasGeneratedAnnotation])
	assert.Equal(t, "new-key-id", annotations[maasKeyIDAnnotation])
	stringData := created.Object["stringData"].(map[string]interface{})
	assert.Equal(t, "https://maas.apps.example.com:443/maas-api", stringData["MAAS_BASE_URL"])
	assert.Equal(t, "new-key", stringData["MAAS_API_KEY"])
	repo.FinalizeSubscriptionSecret(context.Background(), rotation)
}

func TestPrepareSubscriptionSecretRejectsUnmarkedCollision(t *testing.T) {
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		&mockK8sService{
			getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
				return &v1.Secret{ObjectMeta: metav1.ObjectMeta{Annotations: map[string]string{"owner": "user"}}}, nil
			},
		},
		repositoryGatewayResolver{origin: maas.MaaSOrigin{Host: "maas.apps.example.com", Port: "443"}},
		&mockMaaSBFFClient{
			subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		},
	)

	_, err := repo.PrepareSubscriptionSecret(context.Background(), "ns", "enterprise")
	require.Error(t, err)
	assert.ErrorIs(t, err, ErrMaaSSecretCollision)
}

func TestPrepareSubscriptionSecretRequiresNamespaceSecretPermissions(t *testing.T) {
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		&mockK8sService{
			canAccessResourceFn: func(_ context.Context, _, _, _, _, _ string) (bool, error) {
				return false, nil
			},
		},
		nil,
		&mockMaaSBFFClient{},
	)

	_, err := repo.PrepareSubscriptionSecret(context.Background(), "ns", "enterprise")
	require.ErrorIs(t, err, kubernetes.ErrForbidden)
}

func TestPrepareSubscriptionSecretRejectsGeneratedSecretWithoutMatchingOwnership(t *testing.T) {
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		&mockK8sService{
			getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
				return &v1.Secret{ObjectMeta: metav1.ObjectMeta{Annotations: map[string]string{
					maasGeneratedAnnotation: maasGeneratedValue,
					maasKeyIDAnnotation:     "old-key",
				}}}, nil
			},
		},
		repositoryGatewayResolver{origin: maas.MaaSOrigin{Host: "maas.apps.example.com", Port: "443"}},
		&mockMaaSBFFClient{
			subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
		},
	)

	_, err := repo.PrepareSubscriptionSecret(context.Background(), "ns", "enterprise")
	require.ErrorIs(t, err, ErrMaaSSecretCollision)
}

func TestFinalizeSubscriptionSecretTracksFailedRevocation(t *testing.T) {
	current := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:            SubscriptionSecretName("enterprise"),
		Namespace:       "ns",
		ResourceVersion: "7",
		Annotations: map[string]string{
			maasGeneratedAnnotation:    maasGeneratedValue,
			maasSubscriptionAnnotation: "enterprise",
			maasKeyIDAnnotation:        "new-key",
		},
	}}
	var patch map[string]interface{}
	k8s := &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return current.DeepCopy(), nil
		},
		patchResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_,
			_ string,
			_ types.PatchType,
			data []byte,
		) (*unstructured.Unstructured, error) {
			require.NoError(t, json.Unmarshal(data, &patch))
			return &unstructured.Unstructured{Object: map[string]interface{}{
				"metadata": map[string]interface{}{"resourceVersion": "8"},
			}}, nil
		},
	}
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		k8s,
		nil,
		&mockMaaSBFFClient{
			revokeKeyFn: func(string) error { return errors.New("MaaS unavailable") },
		},
	)

	repo.FinalizeSubscriptionSecret(context.Background(), &SubscriptionSecretRotation{
		Namespace:        "ns",
		SecretName:       current.Name,
		SubscriptionName: "enterprise",
		NewKeyID:         "new-key",
		PreviousKeyID:    "old-key",
	})

	annotations := patch["metadata"].(map[string]interface{})["annotations"].(map[string]interface{})
	var pending []string
	require.NoError(t, json.Unmarshal([]byte(annotations[maasPendingRevocationsAnnotation].(string)), &pending))
	assert.Equal(t, []string{"old-key"}, pending)
}

func TestFinalizeSubscriptionSecretTracksSuccessfulRevocation(t *testing.T) {
	current := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:            SubscriptionSecretName("enterprise"),
		Namespace:       "ns",
		ResourceVersion: "7",
		Annotations: map[string]string{
			maasGeneratedAnnotation:    maasGeneratedValue,
			maasSubscriptionAnnotation: "enterprise",
			maasKeyIDAnnotation:        "new-key",
		},
	}}
	var patch map[string]interface{}
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		&mockK8sService{
			getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
				return current.DeepCopy(), nil
			},
			patchResourceFn: func(
				_ context.Context,
				_ schema.GroupVersionResource,
				_,
				_ string,
				_ types.PatchType,
				data []byte,
			) (*unstructured.Unstructured, error) {
				require.NoError(t, json.Unmarshal(data, &patch))
				return &unstructured.Unstructured{Object: map[string]interface{}{
					"metadata": map[string]interface{}{"resourceVersion": "8"},
				}}, nil
			},
		},
		nil,
		&mockMaaSBFFClient{
			revokeKeyFn: func(id string) error {
				assert.Equal(t, "old-key", id)
				return nil
			},
		},
	)

	repo.FinalizeSubscriptionSecret(context.Background(), &SubscriptionSecretRotation{
		Namespace:        "ns",
		SecretName:       current.Name,
		SubscriptionName: "enterprise",
		NewKeyID:         "new-key",
		PreviousKeyID:    "old-key",
	})

	annotations := patch["metadata"].(map[string]interface{})["annotations"].(map[string]interface{})
	var revoked []string
	require.NoError(t, json.Unmarshal([]byte(annotations[maasRevokedKeysAnnotation].(string)), &revoked))
	assert.Equal(t, []string{"old-key"}, revoked)
}

func TestRetryPendingRevocations(t *testing.T) {
	current := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:            SubscriptionSecretName("enterprise"),
		Namespace:       "ns",
		ResourceVersion: "7",
		Annotations: map[string]string{
			maasGeneratedAnnotation:          maasGeneratedValue,
			maasSubscriptionAnnotation:       "enterprise",
			maasKeyIDAnnotation:              "new-key",
			maasPendingRevocationsAnnotation: `["old-key"]`,
		},
	}}
	revokeCalls := 0
	k8s := &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return current.DeepCopy(), nil
		},
		patchResourceFn: func(_ context.Context, _ schema.GroupVersionResource, _, _ string, _ types.PatchType, _ []byte) (*unstructured.Unstructured, error) {
			return &unstructured.Unstructured{Object: map[string]interface{}{
				"metadata": map[string]interface{}{"resourceVersion": "8"},
			}}, nil
		},
	}
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		k8s,
		nil,
		&mockMaaSBFFClient{
			revokeKeyFn: func(string) error {
				revokeCalls++
				return nil
			},
		},
	)

	updated := repo.retryPendingRevocations(context.Background(), current)
	assert.Equal(t, 1, revokeCalls)
	assert.NotContains(t, updated.Annotations, maasPendingRevocationsAnnotation)
	assert.Equal(t, `["old-key"]`, updated.Annotations[maasRevokedKeysAnnotation])
}

func TestRollbackSubscriptionSecretDeletesNewSecretAndRevokesKey(t *testing.T) {
	current := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:      SubscriptionSecretName("enterprise"),
		Namespace: "ns",
		Annotations: map[string]string{
			maasGeneratedAnnotation:    maasGeneratedValue,
			maasSubscriptionAnnotation: "enterprise",
			maasKeyIDAnnotation:        "new-key",
		},
	}}
	deleted := false
	revokeCalled := false
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		&mockK8sService{
			getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
				return current.DeepCopy(), nil
			},
			deleteResourceFn: func(context.Context, schema.GroupVersionResource, string, string) error {
				deleted = true
				return nil
			},
		},
		nil,
		&mockMaaSBFFClient{
			revokeKeyFn: func(string) error {
				revokeCalled = true
				return nil
			},
		},
	)

	repo.RollbackSubscriptionSecret(context.Background(), &SubscriptionSecretRotation{
		Namespace:        "ns",
		SecretName:       current.Name,
		SubscriptionName: "enterprise",
		NewKeyID:         "new-key",
	})

	assert.True(t, deleted)
	assert.True(t, revokeCalled)
}

func TestRollbackSubscriptionSecretDoesNotRestoreRevokedPreviousKey(t *testing.T) {
	current := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:      SubscriptionSecretName("enterprise"),
		Namespace: "ns",
		Annotations: map[string]string{
			maasGeneratedAnnotation:    maasGeneratedValue,
			maasSubscriptionAnnotation: "enterprise",
			maasKeyIDAnnotation:        "new-key",
			maasRevokedKeysAnnotation:  `["old-key"]`,
		},
	}}
	revokeCalled := false
	patchCalled := false
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		&mockK8sService{
			getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
				return current.DeepCopy(), nil
			},
			patchResourceFn: func(context.Context, schema.GroupVersionResource, string, string, types.PatchType, []byte) (*unstructured.Unstructured, error) {
				patchCalled = true
				return nil, nil
			},
		},
		nil,
		&mockMaaSBFFClient{
			revokeKeyFn: func(string) error {
				revokeCalled = true
				return nil
			},
		},
	)

	repo.RollbackSubscriptionSecret(context.Background(), &SubscriptionSecretRotation{
		Namespace:        "ns",
		SecretName:       current.Name,
		SubscriptionName: "enterprise",
		NewKeyID:         "new-key",
		PreviousKeyID:    "old-key",
		PreviousSecret: &v1.Secret{ObjectMeta: metav1.ObjectMeta{
			Name: "previous",
		}},
	})

	assert.False(t, revokeCalled)
	assert.False(t, patchCalled)
}

func TestRollbackSubscriptionSecretRetainsKeyWhenRestoreFails(t *testing.T) {
	current := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:      SubscriptionSecretName("enterprise"),
		Namespace: "ns",
		Annotations: map[string]string{
			maasGeneratedAnnotation:    maasGeneratedValue,
			maasSubscriptionAnnotation: "enterprise",
			maasKeyIDAnnotation:        "new-key",
		},
	}}
	revokeCalled := false
	patchCalls := 0
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		&mockK8sService{
			getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
				return current.DeepCopy(), nil
			},
			patchResourceFn: func(context.Context, schema.GroupVersionResource, string, string, types.PatchType, []byte) (*unstructured.Unstructured, error) {
				patchCalls++
				return nil, errors.New("kubernetes unavailable")
			},
		},
		nil,
		&mockMaaSBFFClient{
			revokeKeyFn: func(string) error {
				revokeCalled = true
				return nil
			},
		},
	)

	repo.RollbackSubscriptionSecret(context.Background(), &SubscriptionSecretRotation{
		Namespace:        "ns",
		SecretName:       current.Name,
		SubscriptionName: "enterprise",
		NewKeyID:         "new-key",
		PreviousKeyID:    "old-key",
		PreviousSecret:   &v1.Secret{ObjectMeta: metav1.ObjectMeta{Name: "previous"}},
	})

	assert.False(t, revokeCalled)
	assert.GreaterOrEqual(t, patchCalls, 1)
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
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Models) != 2 {
		t.Fatalf("expected 2 models, got %d", len(got.Models))
	}
	if got.Models[0].DisplayName != "Model A" || got.Models[1].ID != "model-b" {
		t.Fatalf("unexpected models: %+v", got.Models)
	}
}

func TestGetMaaSModelsRequiresCredentials(t *testing.T) {
	k8s := &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return &v1.Secret{Data: map[string][]byte{"MAAS_BASE_URL": []byte("https://maas.example.com")}}, nil
		},
	}
	repo := NewMaaSRepository(slog.Default(), &mockMaaSClient{}, k8s)
	_, err := repo.GetMaaSModels(context.Background(), "ns", "maas")
	if !errors.Is(err, ErrMaaSCredentialValidation) {
		t.Fatalf("expected MaaS credential validation error, got %v", err)
	}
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
			return nil, maas.NewMaaSError(maas.ErrCodeInvalidRequest, "MaaS base URL must use HTTPS for non-local endpoints", 400)
		},
	}

	repo := NewMaaSRepository(slog.Default(), client, k8s)
	_, err := repo.GetMaaSModels(context.Background(), "ns", "maas")
	var maaSErr *maas.MaaSError
	if !errors.As(err, &maaSErr) {
		t.Fatalf("expected MaaS URL validation error, got %v", err)
	}
	if maaSErr.StatusCode != 400 || maaSErr.Code != maas.ErrCodeInvalidRequest {
		t.Fatalf("unexpected MaaS error: %+v", maaSErr)
	}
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
