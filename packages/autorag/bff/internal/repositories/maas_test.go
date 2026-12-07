package repositories

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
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

type leaseCoordinateMockService struct {
	*mockK8sService
	acquireLeaseFn func(
		context.Context,
		string,
		string,
		string,
		time.Duration,
	) (*kubernetes.LeaseHandle, error)
}

func (m *leaseCoordinateMockService) AcquireLease(
	ctx context.Context,
	namespace,
	name,
	holder string,
	duration time.Duration,
) (*kubernetes.LeaseHandle, error) {
	return m.acquireLeaseFn(ctx, namespace, name, holder, duration)
}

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

func TestValidateLifecycleJournalRejectsUntrustedTargets(t *testing.T) {
	validRecord := maasLifecycleRecord{
		Namespace:        "ns",
		SubscriptionName: "enterprise",
		SecretName:       SubscriptionSecretName("enterprise"),
		NewKeyID:         "key-id",
		SnapshotName:     SubscriptionRollbackSnapshotName("enterprise"),
		State:            maasLifecycleStateRollback,
	}
	tests := []struct {
		name   string
		mutate func(*maasLifecycleRecord)
	}{
		{
			name: "wrong namespace",
			mutate: func(record *maasLifecycleRecord) {
				record.Namespace = "other"
			},
		},
		{
			name: "wrong Secret",
			mutate: func(record *maasLifecycleRecord) {
				record.SecretName = "other-secret"
			},
		},
		{
			name: "missing key",
			mutate: func(record *maasLifecycleRecord) {
				record.NewKeyID = ""
			},
		},
		{
			name: "unknown state",
			mutate: func(record *maasLifecycleRecord) {
				record.State = "unknown"
			},
		},
		{
			name: "wrong snapshot",
			mutate: func(record *maasLifecycleRecord) {
				record.SnapshotName = "other-snapshot"
			},
		},
		{
			name: "snapshot cleanup without snapshot",
			mutate: func(record *maasLifecycleRecord) {
				record.State = maasLifecycleStateSnapshotCleanup
				record.SnapshotName = ""
			},
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			record := validRecord
			test.mutate(&record)
			err := validateLifecycleJournal(
				maasLifecycleJournal{Records: []maasLifecycleRecord{record}},
				"ns",
			)
			require.ErrorIs(t, err, ErrMaaSLifecycleRecoveryPending)
		})
	}

	require.NoError(
		t,
		validateLifecycleJournal(maasLifecycleJournal{Records: []maasLifecycleRecord{validRecord}}, "ns"),
	)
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
	assert.Equal(t, "https://maas.apps.example.com:443", stringData["MAAS_BASE_URL"])
	assert.Equal(t, "new-key", stringData["MAAS_API_KEY"])
	repo.FinalizeSubscriptionSecret(context.Background(), rotation)
}

func TestPrepareSubscriptionSecretRetainsKeyWhenSecretWriteVerificationIsIndeterminate(t *testing.T) {
	var (
		journalObject *unstructured.Unstructured
		secretReads   int
		revokeCalls   []string
		journalStates []string
	)
	k8s := &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			secretReads++
			if secretReads <= 2 {
				return nil, kubernetes.ErrNotFound
			}
			return nil, errors.New("Secret read unavailable")
		},
		getResourceFn: func(_ context.Context, _ schema.GroupVersionResource, _, _ string) (*unstructured.Unstructured, error) {
			if journalObject == nil {
				return nil, nil
			}
			return journalObject.DeepCopy(), nil
		},
		createResourceFn: func(
			_ context.Context,
			gvr schema.GroupVersionResource,
			_ string,
			object *unstructured.Unstructured,
		) (*unstructured.Unstructured, error) {
			if gvr == configMapGVR {
				journalObject = object.DeepCopy()
				return object, nil
			}
			return nil, errors.New("Secret write response lost")
		},
		patchResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_,
			_ string,
			_ types.PatchType,
			patchData []byte,
		) (*unstructured.Unstructured, error) {
			var patch map[string]interface{}
			require.NoError(t, json.Unmarshal(patchData, &patch))
			data, ok := patch["data"].(map[string]interface{})
			require.True(t, ok)
			raw, ok := data[maasLifecycleConfigMapDataKey].(string)
			require.True(t, ok)
			var journal maasLifecycleJournal
			require.NoError(t, json.Unmarshal([]byte(raw), &journal))
			for _, record := range journal.Records {
				journalStates = append(journalStates, record.State)
			}
			return journalObject.DeepCopy(), nil
		},
	}
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		k8s,
		repositoryGatewayResolver{origin: maas.MaaSOrigin{Host: "maas.apps.example.com", Port: "443"}},
		&mockMaaSBFFClient{
			subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
			createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
				return models.MaaSAPIKeyCreateResponse{ID: "new-key-id", Key: "new-key"}, nil
			},
			revokeKeyFn: func(id string) error {
				revokeCalls = append(revokeCalls, id)
				return nil
			},
		},
	)

	rotation, err := repo.PrepareSubscriptionSecret(context.Background(), "ns", "enterprise")
	require.Nil(t, rotation)
	require.ErrorIs(t, err, ErrMaaSLifecycleRecoveryPending)
	assert.Empty(t, revokeCalls)
	assert.Contains(t, journalStates, maasLifecycleStateRollback)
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

func TestPrepareSubscriptionSecretRejectsReplacementAfterRollbackRecovery(t *testing.T) {
	ownedSecret := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:            SubscriptionSecretName("enterprise"),
		Namespace:       "ns",
		ResourceVersion: "1",
		Annotations: map[string]string{
			maasGeneratedAnnotation:       maasGeneratedValue,
			maasSubscriptionAnnotation:    "enterprise",
			maasKeyIDAnnotation:           "current-key",
			maasRollbackPendingAnnotation: "pending-key",
		},
	}}
	unmarkedSecret := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:            SubscriptionSecretName("enterprise"),
		Namespace:       "ns",
		ResourceVersion: "4",
		Annotations:     map[string]string{"owner": "user"},
	}}
	secretReads := 0
	k8s := &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			secretReads++
			switch secretReads {
			case 1, 2:
				return ownedSecret.DeepCopy(), nil
			case 3:
				return nil, kubernetes.ErrNotFound
			default:
				return unmarkedSecret.DeepCopy(), nil
			}
		},
		createResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_ string,
			object *unstructured.Unstructured,
		) (*unstructured.Unstructured, error) {
			return object, nil
		},
	}
	createKeyCalls := 0
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		k8s,
		nil,
		&mockMaaSBFFClient{
			subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
			revokeKeyFn:   func(string) error { return nil },
			createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
				createKeyCalls++
				return models.MaaSAPIKeyCreateResponse{ID: "new-key", Key: "new-key"}, nil
			},
		},
	)

	_, err := repo.PrepareSubscriptionSecret(context.Background(), "ns", "enterprise")
	require.ErrorIs(t, err, ErrMaaSSecretCollision)
	assert.Equal(t, 0, createKeyCalls)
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

func TestPrepareSubscriptionSecretPropagatesLeaseContention(t *testing.T) {
	base := &mockK8sService{}
	k8s := &leaseCoordinateMockService{
		mockK8sService: base,
		acquireLeaseFn: func(context.Context, string, string, string, time.Duration) (*kubernetes.LeaseHandle, error) {
			return nil, kubernetes.ErrLeaseHeld
		},
	}
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		k8s,
		repositoryGatewayResolver{origin: maas.MaaSOrigin{Host: "maas.apps.example.com", Port: "443"}},
		&mockMaaSBFFClient{subscriptions: []models.MaaSSubscription{{Name: "enterprise"}}},
	)

	_, err := repo.PrepareSubscriptionSecret(context.Background(), "ns", "enterprise")
	require.ErrorIs(t, err, kubernetes.ErrLeaseHeld)
}

func TestPrepareSubscriptionSecretRecoversPendingJournalBeforeRotation(t *testing.T) {
	rawJournal, err := json.Marshal(maasLifecycleJournal{Records: []maasLifecycleRecord{{
		Namespace:        "ns",
		SubscriptionName: "enterprise",
		SecretName:       SubscriptionSecretName("enterprise"),
		NewKeyID:         "old-key",
		State:            maasLifecycleStatePendingRevocation,
	}}})
	require.NoError(t, err)
	configMap := &unstructured.Unstructured{Object: map[string]interface{}{
		"metadata": map[string]interface{}{
			"name":            maasLifecycleConfigMapName,
			"namespace":       "ns",
			"resourceVersion": "3",
			"annotations": map[string]interface{}{
				maasLifecycleAnnotation: maasLifecycleValue,
			},
		},
		"data": map[string]interface{}{maasLifecycleConfigMapDataKey: string(rawJournal)},
	}}
	var events []string
	k8s := &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return nil, kubernetes.ErrNotFound
		},
		getResourceFn: func(context.Context, schema.GroupVersionResource, string, string) (*unstructured.Unstructured, error) {
			return configMap.DeepCopy(), nil
		},
	}
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		k8s,
		nil,
		&mockMaaSBFFClient{
			subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
			createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
				events = append(events, "create:key-id")
				return models.MaaSAPIKeyCreateResponse{ID: "key-id", Key: "key"}, nil
			},
			revokeKeyFn: func(id string) error {
				events = append(events, "revoke:"+id)
				return nil
			},
		},
	)

	_, err = repo.PrepareSubscriptionSecret(context.Background(), "ns", "enterprise")
	require.ErrorIs(t, err, ErrMaaSSubscriptionUnavailable)
	assert.Equal(t, []string{"revoke:old-key", "create:key-id", "revoke:key-id"}, events)
}

func TestPrepareSubscriptionSecretRecordsFailedRevocationWithoutExistingSecret(t *testing.T) {
	var journalObject *unstructured.Unstructured
	k8s := &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			return nil, kubernetes.ErrNotFound
		},
		getResourceFn: func(context.Context, schema.GroupVersionResource, string, string) (*unstructured.Unstructured, error) {
			if journalObject == nil {
				return nil, nil
			}
			return journalObject.DeepCopy(), nil
		},
		createResourceFn: func(
			_ context.Context,
			gvr schema.GroupVersionResource,
			_ string,
			obj *unstructured.Unstructured,
		) (*unstructured.Unstructured, error) {
			if gvr.Resource == "configmaps" {
				if journalObject != nil {
					return nil, kubernetes.ErrConflict
				}
				journalObject = obj.DeepCopy()
			}
			return obj, nil
		},
		patchResourceFn: func(
			_ context.Context,
			gvr schema.GroupVersionResource,
			_,
			_ string,
			_ types.PatchType,
			data []byte,
		) (*unstructured.Unstructured, error) {
			require.Equal(t, "configmaps", gvr.Resource)
			var patch map[string]interface{}
			require.NoError(t, json.Unmarshal(data, &patch))
			if patchData, ok := patch["data"].(map[string]interface{}); ok {
				journalObject.Object["data"] = patchData
			}
			journalObject.SetResourceVersion("2")
			return journalObject.DeepCopy(), nil
		},
	}
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		k8s,
		nil,
		&mockMaaSBFFClient{
			subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
			revokeKeyFn:   func(string) error { return errors.New("MaaS unavailable") },
		},
	)

	_, err := repo.PrepareSubscriptionSecret(context.Background(), "ns", "enterprise")
	require.ErrorIs(t, err, ErrMaaSSubscriptionUnavailable)
	require.NotNil(t, journalObject)

	rawJournal, found, err := unstructured.NestedString(
		journalObject.Object,
		"data",
		maasLifecycleConfigMapDataKey,
	)
	require.NoError(t, err)
	require.True(t, found)
	var journal maasLifecycleJournal
	require.NoError(t, json.Unmarshal([]byte(rawJournal), &journal))
	require.Len(t, journal.Records, 1)
	assert.Equal(t, "key-id", journal.Records[0].NewKeyID)
	assert.Equal(t, maasLifecycleStatePendingRevocation, journal.Records[0].State)
}

func TestPrepareSubscriptionSecretStopsBeforeKeyCreationWhenJournalUnavailable(t *testing.T) {
	createCalled := false
	journalErr := errors.New("journal unavailable")
	k8s := &mockK8sService{
		getResourceFn: func(context.Context, schema.GroupVersionResource, string, string) (*unstructured.Unstructured, error) {
			return nil, nil
		},
		createResourceFn: func(
			_ context.Context,
			gvr schema.GroupVersionResource,
			_ string,
			_ *unstructured.Unstructured,
		) (*unstructured.Unstructured, error) {
			if gvr.Resource == "configmaps" {
				return nil, journalErr
			}
			return nil, nil
		},
	}
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		k8s,
		repositoryGatewayResolver{origin: maas.MaaSOrigin{Host: "maas.apps.example.com", Port: "443"}},
		&mockMaaSBFFClient{
			subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
			createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
				createCalled = true
				return models.MaaSAPIKeyCreateResponse{ID: "new-key", Key: "new-key"}, nil
			},
		},
	)

	_, err := repo.PrepareSubscriptionSecret(context.Background(), "ns", "enterprise")
	require.ErrorIs(t, err, journalErr)
	assert.False(t, createCalled)
}

func TestPrepareSubscriptionSecretKeepsKeyWhenSecretWriteWasAppliedBeforeError(t *testing.T) {
	var stored *v1.Secret
	revokeCalls := 0
	k8s := &mockK8sService{
		getSecretFn: func(_ context.Context, _, name string) (*v1.Secret, error) {
			if stored != nil && name == stored.Name {
				return stored.DeepCopy(), nil
			}
			return nil, kubernetes.ErrNotFound
		},
		createResourceFn: func(
			_ context.Context,
			gvr schema.GroupVersionResource,
			_ string,
			obj *unstructured.Unstructured,
		) (*unstructured.Unstructured, error) {
			if gvr.Resource != "secrets" {
				return obj, nil
			}
			payload, marshalErr := json.Marshal(obj.Object)
			require.NoError(t, marshalErr)
			var persisted v1.Secret
			require.NoError(t, json.Unmarshal(payload, &persisted))
			persisted.Data = make(map[string][]byte, len(persisted.StringData))
			for key, value := range persisted.StringData {
				persisted.Data[key] = []byte(value)
			}
			persisted.StringData = nil
			stored = &persisted
			return nil, errors.New("Kubernetes response lost after create")
		},
	}
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		k8s,
		repositoryGatewayResolver{origin: maas.MaaSOrigin{Host: "maas.apps.example.com", Port: "443"}},
		&mockMaaSBFFClient{
			subscriptions: []models.MaaSSubscription{{Name: "enterprise"}},
			createKeyFn: func(models.MaaSAPIKeyCreateRequest) (models.MaaSAPIKeyCreateResponse, error) {
				return models.MaaSAPIKeyCreateResponse{ID: "new-key", Key: "new-key"}, nil
			},
			revokeKeyFn: func(string) error {
				revokeCalls++
				return nil
			},
		},
	)

	rotation, err := repo.PrepareSubscriptionSecret(context.Background(), "ns", "enterprise")
	require.NoError(t, err)
	require.NotNil(t, rotation)
	assert.Equal(t, 0, revokeCalls)
	require.NotNil(t, stored)
	assert.Equal(t, rotation.NewKeyID, stored.Annotations[maasKeyIDAnnotation])
	assert.Equal(t, "new-key", string(stored.Data["MAAS_API_KEY"]))
}

func TestPendingRevocationIDsAreNeverTruncated(t *testing.T) {
	ids := make([]string, 0, maxTrackedKeyIDs+8)
	for index := 0; index < maxTrackedKeyIDs+8; index++ {
		ids = appendPendingKeyID(ids, fmt.Sprintf("key-%d", index))
	}
	encoded, err := json.Marshal(ids)
	require.NoError(t, err)
	decoded := keyIDsFromAnnotation(
		map[string]string{maasPendingRevocationsAnnotation: string(encoded)},
		maasPendingRevocationsAnnotation,
	)
	assert.Len(t, decoded, maxTrackedKeyIDs+8)
	assert.Equal(t, "key-0", decoded[0])
}

func TestRollbackJournalRestoresSnapshotAndCleansUp(t *testing.T) {
	target := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:            SubscriptionSecretName("enterprise"),
		Namespace:       "ns",
		ResourceVersion: "7",
		Annotations: map[string]string{
			maasGeneratedAnnotation:        maasGeneratedValue,
			maasSubscriptionAnnotation:     "enterprise",
			maasKeyIDAnnotation:            "new-key",
			maasRollbackSnapshotAnnotation: maasRollbackSnapshotValue,
			maasRollbackPendingAnnotation:  "new-key",
		},
	}, Data: map[string][]byte{
		"MAAS_BASE_URL": []byte("https://new.example.com/maas-api"),
		"MAAS_API_KEY":  []byte("new-key-value"),
	}}
	snapshot := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:            SubscriptionRollbackSnapshotName("enterprise"),
		Namespace:       "ns",
		ResourceVersion: "5",
		Annotations: map[string]string{
			maasGeneratedAnnotation:          maasGeneratedValue,
			maasSubscriptionAnnotation:       "enterprise",
			maasKeyIDAnnotation:              "old-key",
			maasRollbackSnapshotAnnotation:   maasRollbackSnapshotValue,
			maasPendingRevocationsAnnotation: `["stale-key"]`,
		},
	}, Data: map[string][]byte{
		"MAAS_BASE_URL": []byte("https://old.example.com/maas-api"),
		"MAAS_API_KEY":  []byte("old-key-value"),
	}}
	restored := false
	deletedSnapshot := false
	var restorePatch map[string]interface{}
	k8s := &mockK8sService{
		getSecretFn: func(_ context.Context, _, name string) (*v1.Secret, error) {
			switch name {
			case target.Name:
				return target.DeepCopy(), nil
			case snapshot.Name:
				return snapshot.DeepCopy(), nil
			default:
				return nil, kubernetes.ErrNotFound
			}
		},
		getResourceFn: func(_ context.Context, gvr schema.GroupVersionResource, _, _ string) (*unstructured.Unstructured, error) {
			if gvr.Resource == "configmaps" {
				raw, _ := json.Marshal(maasLifecycleJournal{Records: []maasLifecycleRecord{{
					Namespace:        "ns",
					SubscriptionName: "enterprise",
					SecretName:       target.Name,
					NewKeyID:         "new-key",
					SnapshotName:     snapshot.Name,
					State:            maasLifecycleStateRollback,
				}}})
				return &unstructured.Unstructured{Object: map[string]interface{}{
					"metadata": map[string]interface{}{
						"name":            maasLifecycleConfigMapName,
						"namespace":       "ns",
						"resourceVersion": "3",
						"annotations": map[string]interface{}{
							maasLifecycleAnnotation: maasLifecycleValue,
						},
					},
					"data": map[string]interface{}{maasLifecycleConfigMapDataKey: string(raw)},
				}}, nil
			}
			return nil, nil
		},
		patchResourceFn: func(
			_ context.Context,
			gvr schema.GroupVersionResource,
			_,
			_ string,
			_ types.PatchType,
			data []byte,
		) (*unstructured.Unstructured, error) {
			if gvr.Resource == "secrets" {
				restored = true
				require.NoError(t, json.Unmarshal(data, &restorePatch))
			}
			return &unstructured.Unstructured{Object: map[string]interface{}{
				"metadata": map[string]interface{}{"resourceVersion": "8"},
			}}, nil
		},
		deleteResourceWithVersionFn: func(
			_ context.Context,
			gvr schema.GroupVersionResource,
			_,
			name string,
			resourceVersion string,
		) error {
			if gvr.Resource == "secrets" && name == snapshot.Name {
				deletedSnapshot = true
				assert.Equal(t, "5", resourceVersion)
			}
			return nil
		},
	}
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		k8s,
		nil,
		&mockMaaSBFFClient{
			revokeKeyFn: func(id string) error {
				assert.Equal(t, "new-key", id)
				return nil
			},
		},
	)

	recovered, err := repo.connection.recoverRollbackRecord(context.Background(), maasLifecycleRecord{
		Namespace:        "ns",
		SubscriptionName: "enterprise",
		SecretName:       target.Name,
		NewKeyID:         "new-key",
		SnapshotName:     snapshot.Name,
		State:            maasLifecycleStateRollback,
	})
	require.NoError(t, err)
	assert.True(t, recovered)
	assert.True(t, restored)
	assert.True(t, deletedSnapshot)
	metadata := restorePatch["metadata"].(map[string]interface{})
	assert.Equal(t, "7", metadata["resourceVersion"])
	annotations := metadata["annotations"].(map[string]interface{})
	assert.Equal(t, "old-key", annotations[maasKeyIDAnnotation])
	snapshotMarker, snapshotMarkerPresent := annotations[maasRollbackSnapshotAnnotation]
	require.True(t, snapshotMarkerPresent)
	assert.Nil(t, snapshotMarker)
	pendingMarker, pendingMarkerPresent := annotations[maasRollbackPendingAnnotation]
	require.True(t, pendingMarkerPresent)
	assert.Nil(t, pendingMarker)
	dataPayload, marshalErr := json.Marshal(restorePatch["data"])
	require.NoError(t, marshalErr)
	assert.Contains(t, string(dataPayload), "b2xkLWtleS12YWx1ZQ==")
}

func TestRollbackJournalRestoresMissingGeneratedSecretFromSnapshot(t *testing.T) {
	snapshot := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:            SubscriptionRollbackSnapshotName("enterprise"),
		Namespace:       "ns",
		ResourceVersion: "5",
		Annotations: map[string]string{
			maasGeneratedAnnotation:        maasGeneratedValue,
			maasSubscriptionAnnotation:     "enterprise",
			maasKeyIDAnnotation:            "old-key",
			maasRollbackSnapshotAnnotation: maasRollbackSnapshotValue,
		},
	}, Data: map[string][]byte{
		"MAAS_BASE_URL": []byte("https://old.example.com/maas-api"),
		"MAAS_API_KEY":  []byte("old-key-value"),
	}}
	var createdName string
	var createdObject *unstructured.Unstructured
	var deletedName string
	var deletedResourceVersion string
	k8s := &mockK8sService{
		getSecretFn: func(_ context.Context, _, name string) (*v1.Secret, error) {
			if name == snapshot.Name {
				return snapshot.DeepCopy(), nil
			}
			return nil, kubernetes.ErrNotFound
		},
		createResourceFn: func(
			_ context.Context,
			gvr schema.GroupVersionResource,
			_ string,
			obj *unstructured.Unstructured,
		) (*unstructured.Unstructured, error) {
			if gvr.Resource == "secrets" {
				createdName = obj.GetName()
				createdObject = obj.DeepCopy()
			}
			return obj, nil
		},
		deleteResourceWithVersionFn: func(
			_context context.Context,
			_gvr schema.GroupVersionResource,
			_namespace,
			name,
			resourceVersion string,
		) error {
			deletedName = name
			deletedResourceVersion = resourceVersion
			return nil
		},
	}
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		k8s,
		nil,
		&mockMaaSBFFClient{},
	)

	recovered, err := repo.connection.recoverRollbackRecord(context.Background(), maasLifecycleRecord{
		Namespace:        "ns",
		SubscriptionName: "enterprise",
		SecretName:       SubscriptionSecretName("enterprise"),
		NewKeyID:         "new-key",
		SnapshotName:     snapshot.Name,
		State:            maasLifecycleStateRollback,
	})
	require.NoError(t, err)
	assert.True(t, recovered)
	assert.Equal(t, SubscriptionSecretName("enterprise"), createdName)
	assert.Equal(t, snapshot.Name, deletedName)
	assert.Equal(t, "5", deletedResourceVersion)
	require.NotNil(t, createdObject)
	createdAnnotations, _, _ := unstructured.NestedMap(createdObject.Object, "metadata", "annotations")
	assert.Equal(t, "old-key", createdAnnotations[maasKeyIDAnnotation])
	assert.NotContains(t, createdAnnotations, maasRollbackSnapshotAnnotation)
	createdData, _, _ := unstructured.NestedMap(createdObject.Object, "data")
	assert.Equal(t, "b2xkLWtleS12YWx1ZQ==", createdData["MAAS_API_KEY"])
}

func TestRollbackJournalDoesNotRestoreRevokedPreviousKey(t *testing.T) {
	current := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:            SubscriptionSecretName("enterprise"),
		Namespace:       "ns",
		ResourceVersion: "7",
		Annotations: map[string]string{
			maasGeneratedAnnotation:          maasGeneratedValue,
			maasSubscriptionAnnotation:       "enterprise",
			maasKeyIDAnnotation:              "new-key",
			maasRevokedKeysAnnotation:        `["old-key"]`,
			maasRollbackPendingAnnotation:    "new-key",
			maasPendingRevocationsAnnotation: `["old-key"]`,
		},
	}}
	snapshot := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:            SubscriptionRollbackSnapshotName("enterprise"),
		Namespace:       "ns",
		ResourceVersion: "5",
		Annotations: map[string]string{
			maasGeneratedAnnotation:        maasGeneratedValue,
			maasSubscriptionAnnotation:     "enterprise",
			maasKeyIDAnnotation:            "old-key",
			maasRollbackSnapshotAnnotation: maasRollbackSnapshotValue,
		},
	}}
	patchCalled := false
	deleteCalled := false
	revokeCalled := false
	k8s := &mockK8sService{
		getSecretFn: func(_ context.Context, _, name string) (*v1.Secret, error) {
			if name == current.Name {
				return current.DeepCopy(), nil
			}
			return snapshot.DeepCopy(), nil
		},
		patchResourceFn: func(
			_context context.Context,
			_gvr schema.GroupVersionResource,
			_,
			_ string,
			_ types.PatchType,
			_ []byte,
		) (*unstructured.Unstructured, error) {
			patchCalled = true
			return nil, nil
		},
		deleteResourceWithVersionFn: func(
			_context context.Context,
			_gvr schema.GroupVersionResource,
			_,
			name,
			resourceVersion string,
		) error {
			assert.Equal(t, snapshot.Name, name)
			assert.Equal(t, snapshot.ResourceVersion, resourceVersion)
			deleteCalled = true
			return nil
		},
	}
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		k8s,
		nil,
		&mockMaaSBFFClient{
			revokeKeyFn: func(string) error {
				revokeCalled = true
				return nil
			},
		},
	)

	recovered, err := repo.connection.recoverRollbackRecord(context.Background(), maasLifecycleRecord{
		Namespace:        "ns",
		SubscriptionName: "enterprise",
		SecretName:       current.Name,
		NewKeyID:         "new-key",
		SnapshotName:     snapshot.Name,
		State:            maasLifecycleStateRollback,
	})
	require.NoError(t, err)
	assert.True(t, recovered)
	assert.True(t, deleteCalled)
	assert.False(t, patchCalled)
	assert.False(t, revokeCalled)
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
		patchResourceFn: func(
			_ context.Context,
			_ schema.GroupVersionResource,
			_,
			_ string,
			_ types.PatchType,
			data []byte,
		) (*unstructured.Unstructured, error) {
			var patch map[string]interface{}
			require.NoError(t, json.Unmarshal(data, &patch))
			annotations := patch["metadata"].(map[string]interface{})["annotations"].(map[string]interface{})
			pendingValue, pendingPresent := annotations[maasPendingRevocationsAnnotation]
			require.True(t, pendingPresent)
			assert.Nil(t, pendingValue)
			assert.Equal(t, `["old-key"]`, annotations[maasRevokedKeysAnnotation])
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

func TestRetryPendingRevocationsPreservesConcurrentPendingKeys(t *testing.T) {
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
	patchCalls := 0
	k8s := &mockK8sService{
		getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
			refreshed := current.DeepCopy()
			refreshed.ResourceVersion = "8"
			refreshed.Annotations[maasPendingRevocationsAnnotation] = `["old-key","concurrent-key"]`
			return refreshed, nil
		},
		patchResourceFn: func(
			_context context.Context,
			_gvr schema.GroupVersionResource,
			_,
			_ string,
			_ types.PatchType,
			data []byte,
		) (*unstructured.Unstructured, error) {
			patchCalls++
			var patch map[string]interface{}
			require.NoError(t, json.Unmarshal(data, &patch))
			if patchCalls == 1 {
				return nil, kubernetes.ErrConflict
			}
			annotations := patch["metadata"].(map[string]interface{})["annotations"].(map[string]interface{})
			assert.Equal(t, `["concurrent-key"]`, annotations[maasPendingRevocationsAnnotation])
			assert.Equal(t, `["old-key"]`, annotations[maasRevokedKeysAnnotation])
			return &unstructured.Unstructured{Object: map[string]interface{}{
				"metadata": map[string]interface{}{"resourceVersion": "9"},
			}}, nil
		},
	}
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		k8s,
		nil,
		&mockMaaSBFFClient{
			revokeKeyFn: func(string) error { return nil },
		},
	)

	updated := repo.connection.retryPendingRevocations(context.Background(), current)
	require.NotNil(t, updated)
	assert.Equal(t, 2, patchCalls)
	assert.Equal(t, `["concurrent-key"]`, updated.Annotations[maasPendingRevocationsAnnotation])
	assert.Equal(t, `["old-key"]`, updated.Annotations[maasRevokedKeysAnnotation])
}

func TestRollbackSubscriptionSecretDeletesNewSecretAndRevokesKey(t *testing.T) {
	current := &v1.Secret{ObjectMeta: metav1.ObjectMeta{
		Name:            SubscriptionSecretName("enterprise"),
		Namespace:       "ns",
		ResourceVersion: "9",
		Annotations: map[string]string{
			maasGeneratedAnnotation:    maasGeneratedValue,
			maasSubscriptionAnnotation: "enterprise",
			maasKeyIDAnnotation:        "new-key",
		},
	}}
	var events []string
	repo := NewMaaSRepositoryWithBFF(
		slog.Default(),
		&mockMaaSClient{},
		&mockK8sService{
			getSecretFn: func(context.Context, string, string) (*v1.Secret, error) {
				return current.DeepCopy(), nil
			},
			deleteResourceWithVersionFn: func(
				_ context.Context,
				_ schema.GroupVersionResource,
				_,
				_,
				resourceVersion string,
			) error {
				assert.Equal(t, "9", resourceVersion)
				events = append(events, "delete")
				return nil
			},
		},
		nil,
		&mockMaaSBFFClient{
			revokeKeyFn: func(string) error {
				events = append(events, "revoke")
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

	assert.Equal(t, []string{"delete", "revoke"}, events)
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
