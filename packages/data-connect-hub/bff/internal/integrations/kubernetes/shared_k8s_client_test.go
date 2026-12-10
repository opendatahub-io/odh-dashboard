package kubernetes

import (
	"context"
	"errors"
	"log/slog"
	"testing"

	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
)

func TestGetSecretDataDecodesSecretValues(t *testing.T) {
	client := fake.NewSimpleClientset(&corev1.Secret{
		ObjectMeta: metav1.ObjectMeta{Name: "warehouse", Namespace: "test-project"},
		Data: map[string][]byte{
			"URI":      []byte("postgres://db"),
			"username": []byte("admin"),
		},
	})
	logic := &SharedClientLogic{Client: client, Logger: slog.Default()}

	data, err := logic.GetSecretData(context.Background(), "test-project", "warehouse")

	require.NoError(t, err)
	require.Equal(t, "postgres://db", data["URI"])
	require.Equal(t, "admin", data["username"])
}

func TestGetSecretDataRejectsNonUTF8Values(t *testing.T) {
	client := fake.NewSimpleClientset(&corev1.Secret{
		ObjectMeta: metav1.ObjectMeta{Name: "warehouse", Namespace: "test-project"},
		Data: map[string][]byte{
			"URI":    []byte("postgres://db"),
			"binary": {0xff, 0xfe},
		},
	})
	logic := &SharedClientLogic{Client: client, Logger: slog.Default()}

	_, err := logic.GetSecretData(context.Background(), "test-project", "warehouse")

	require.ErrorIs(t, err, ErrSecretBinaryData)
}

func TestGetSecretDataReturnsNotFound(t *testing.T) {
	logic := &SharedClientLogic{Client: fake.NewSimpleClientset(), Logger: slog.Default()}

	_, err := logic.GetSecretData(context.Background(), "test-project", "missing")

	require.ErrorIs(t, err, ErrSecretNotFound)
}

func TestUpdateSecretDataReplacesDataAndPreservesMetadata(t *testing.T) {
	client := fake.NewSimpleClientset(&corev1.Secret{
		ObjectMeta: metav1.ObjectMeta{
			Name:            "warehouse",
			Namespace:       "test-project",
			ResourceVersion: "v1",
			Labels:          map[string]string{"managed-by": "data-connect-hub"},
		},
		Data: map[string][]byte{
			"URI":      []byte("postgres://old"),
			"password": []byte("old-password"),
		},
	})
	logic := &SharedClientLogic{Client: client, Logger: slog.Default()}

	version, previous, err := logic.UpdateSecretData(context.Background(), "test-project", "warehouse", map[string]string{
		"URI": "postgres://new",
	})
	require.NoError(t, err)
	require.Equal(t, "v1", version)
	require.Equal(t, map[string]string{"URI": "postgres://old", "password": "old-password"}, previous)

	secret, err := client.CoreV1().Secrets("test-project").Get(context.Background(), "warehouse", metav1.GetOptions{})
	require.NoError(t, err)
	require.Equal(t, map[string][]byte{"URI": []byte("postgres://new")}, secret.Data)
	require.Equal(t, map[string]string{"managed-by": "data-connect-hub"}, secret.Labels)
}

func TestUpdateSecretDataReconcilesCommittedWriteAfterResponseError(t *testing.T) {
	client := fake.NewSimpleClientset(&corev1.Secret{
		ObjectMeta: metav1.ObjectMeta{
			Name:            "warehouse",
			Namespace:       "test-project",
			ResourceVersion: "v1",
		},
		Data: map[string][]byte{"URI": []byte("postgres://old")},
	})
	client.PrependReactor("update", "secrets", func(action k8stesting.Action) (bool, runtime.Object, error) {
		updateAction, ok := action.(k8stesting.UpdateAction)
		require.True(t, ok)
		secret, ok := updateAction.GetObject().(*corev1.Secret)
		require.True(t, ok)
		require.NoError(t, client.Tracker().Update(
			schema.GroupVersionResource{Version: "v1", Resource: "secrets"},
			secret,
			"test-project",
		))
		return true, nil, errors.New("response lost after commit")
	})
	logic := &SharedClientLogic{Client: client, Logger: slog.Default()}

	version, previous, err := logic.UpdateSecretData(
		context.Background(),
		"test-project",
		"warehouse",
		map[string]string{"URI": "postgres://new"},
	)

	require.NoError(t, err)
	require.Equal(t, "v1", version)
	// A reconciled write cannot prove this request owned it, so it must not
	// expose a rollback snapshot.
	require.Nil(t, previous, "reconciled writes must not be rollback-capable")
	secret, getErr := client.CoreV1().Secrets("test-project").Get(context.Background(), "warehouse", metav1.GetOptions{})
	require.NoError(t, getErr)
	require.Equal(t, map[string][]byte{"URI": []byte("postgres://new")}, secret.Data)
}

func TestUpdateSecretDataDoesNotOfferRollbackForAnotherWritersWrite(t *testing.T) {
	client := fake.NewSimpleClientset(&corev1.Secret{
		ObjectMeta: metav1.ObjectMeta{
			Name:            "warehouse",
			Namespace:       "test-project",
			ResourceVersion: "v1",
		},
		Data: map[string][]byte{"URI": []byte("postgres://old")},
	})
	// This request's own update fails without committing, while a concurrent
	// request stores the same requested credentials. Reconciliation matches on
	// data equality, but the resulting version belongs to the other writer.
	client.PrependReactor("update", "secrets", func(k8stesting.Action) (bool, runtime.Object, error) {
		require.NoError(t, client.Tracker().Update(
			schema.GroupVersionResource{Version: "v1", Resource: "secrets"},
			&corev1.Secret{
				ObjectMeta: metav1.ObjectMeta{
					Name:            "warehouse",
					Namespace:       "test-project",
					ResourceVersion: "v2",
				},
				Data: map[string][]byte{"URI": []byte("postgres://new")},
			},
			"test-project",
		))
		return true, nil, errors.New("this request's write did not commit")
	})
	logic := &SharedClientLogic{Client: client, Logger: slog.Default()}

	version, previous, err := logic.UpdateSecretData(
		context.Background(),
		"test-project",
		"warehouse",
		map[string]string{"URI": "postgres://new"},
	)

	require.NoError(t, err)
	require.Equal(t, "v2", version)
	require.Nil(t, previous, "must not offer a rollback snapshot for another writer's version")
	secret, getErr := client.CoreV1().Secrets("test-project").Get(context.Background(), "warehouse", metav1.GetOptions{})
	require.NoError(t, getErr)
	require.Equal(t, map[string][]byte{"URI": []byte("postgres://new")}, secret.Data)
}

func TestUpdateSecretDataDoesNotReconcileWhenSnapshotReadFails(t *testing.T) {
	// A retried submission can find the secret already holding the requested
	// values. If the snapshot read fails but no Update is ever sent, the write
	// must not be reported as a reconciled success: with no previous-data
	// snapshot, a later rollback would replace the secret's data with an empty
	// map and erase the stored credentials.
	client := fake.NewSimpleClientset(&corev1.Secret{
		ObjectMeta: metav1.ObjectMeta{
			Name:            "warehouse",
			Namespace:       "test-project",
			ResourceVersion: "v1",
		},
		Data: map[string][]byte{"URI": []byte("postgres://new")},
	})
	getCalls := 0
	client.PrependReactor("get", "secrets", func(k8stesting.Action) (bool, runtime.Object, error) {
		getCalls++
		if getCalls == 1 {
			return true, nil, errors.New("transient get failure")
		}
		return false, nil, nil
	})
	logic := &SharedClientLogic{Client: client, Logger: slog.Default()}

	version, previous, err := logic.UpdateSecretData(
		context.Background(),
		"test-project",
		"warehouse",
		map[string]string{"URI": "postgres://new"},
	)

	require.Error(t, err)
	require.Empty(t, version)
	require.Nil(t, previous)

	secret, getErr := client.CoreV1().Secrets("test-project").Get(context.Background(), "warehouse", metav1.GetOptions{})
	require.NoError(t, getErr)
	require.Equal(t, map[string][]byte{"URI": []byte("postgres://new")}, secret.Data)
}

func TestUpdateSecretDataReturnsNotFound(t *testing.T) {
	logic := &SharedClientLogic{Client: fake.NewSimpleClientset(), Logger: slog.Default()}

	_, _, err := logic.UpdateSecretData(context.Background(), "test-project", "missing", map[string]string{"URI": "value"})

	require.ErrorIs(t, err, ErrSecretNotFound)
}

func TestRestoreSecretDataRequiresMatchingVersion(t *testing.T) {
	client := fake.NewSimpleClientset(&corev1.Secret{
		ObjectMeta: metav1.ObjectMeta{
			Name:            "warehouse",
			Namespace:       "test-project",
			ResourceVersion: "v2",
		},
		Data: map[string][]byte{"URI": []byte("postgres://new")},
	})
	logic := &SharedClientLogic{Client: client, Logger: slog.Default()}

	err := logic.RestoreSecretData(context.Background(), "test-project", "warehouse", "v1", map[string]string{"URI": "postgres://old"})

	require.ErrorIs(t, err, ErrSecretVersionConflict)
	secret, getErr := client.CoreV1().Secrets("test-project").Get(context.Background(), "warehouse", metav1.GetOptions{})
	require.NoError(t, getErr)
	require.Equal(t, map[string][]byte{"URI": []byte("postgres://new")}, secret.Data)
}

func TestRestoreSecretDataUpdatesMatchingVersion(t *testing.T) {
	client := fake.NewSimpleClientset(&corev1.Secret{
		ObjectMeta: metav1.ObjectMeta{
			Name:            "warehouse",
			Namespace:       "test-project",
			ResourceVersion: "v1",
		},
		Data: map[string][]byte{"URI": []byte("postgres://new")},
	})
	logic := &SharedClientLogic{Client: client, Logger: slog.Default()}

	err := logic.RestoreSecretData(context.Background(), "test-project", "warehouse", "v1", map[string]string{"URI": "postgres://old"})
	require.NoError(t, err)

	secret, getErr := client.CoreV1().Secrets("test-project").Get(context.Background(), "warehouse", metav1.GetOptions{})
	require.NoError(t, getErr)
	require.Equal(t, map[string][]byte{"URI": []byte("postgres://old")}, secret.Data)
}
