//go:build integration

package repositories

import (
	"context"
	"log/slog"
	"testing"

	corek8s "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
	"github.com/stretchr/testify/require"
	v1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
	"sigs.k8s.io/controller-runtime/pkg/envtest"
)

func TestIntegration_PrincipalScopedSecretUsesResourceVersionGuard(t *testing.T) {
	useExistingCluster := false
	testEnv := &envtest.Environment{UseExistingCluster: &useExistingCluster}
	cfg, err := testEnv.Start()
	require.NoError(t, err)
	t.Cleanup(func() {
		require.NoError(t, testEnv.Stop())
	})

	clientset, err := kubernetes.NewForConfig(cfg)
	require.NoError(t, err)
	dynamicClient, err := dynamic.NewForConfig(cfg)
	require.NoError(t, err)
	service := corek8s.NewService(
		corek8s.ServiceConfig{Logger: slog.Default()},
		corek8s.NewInternalClient(clientset, dynamicClient),
	)

	ctx := corek8s.ContextWithIdentity(
		context.Background(),
		&corek8s.RequestIdentity{UserID: "integration-user"},
	)
	namespace := "autorag-integration"
	_, err = clientset.CoreV1().Namespaces().Create(ctx, &v1.Namespace{
		ObjectMeta: metav1.ObjectMeta{Name: namespace},
	}, metav1.CreateOptions{})
	require.NoError(t, err)
	t.Cleanup(func() {
		_ = clientset.CoreV1().Namespaces().Delete(context.Background(), namespace, metav1.DeleteOptions{})
	})

	secret := &v1.Secret{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "principal-scoped-maas",
			Namespace: namespace,
			Annotations: map[string]string{
				maasGeneratedAnnotation:    maasGeneratedValue,
				maasSubscriptionAnnotation: "enterprise",
				maasPrincipalAnnotation:    "integration-user",
				maasKeyIDAnnotation:        "key-1",
			},
		},
		Type: v1.SecretTypeOpaque,
		Data: map[string][]byte{
			"MAAS_BASE_URL": []byte("https://maas.example.com"),
			"MAAS_API_KEY":  []byte("key-value-1"),
		},
	}
	expectedResourceVersion := ""
	created, err := corek8s.UpsertSecret(ctx, service, namespace, secret, &expectedResourceVersion)
	require.NoError(t, err)
	require.NotEmpty(t, created.ResourceVersion)
	currentResourceVersion := created.ResourceVersion

	racyService := &resourceVersionRaceService{
		Service:   service,
		clientset: clientset,
		t:         t,
	}
	_, err = corek8s.UpsertSecret(ctx, racyService, namespace, &v1.Secret{
		ObjectMeta: metav1.ObjectMeta{Name: secret.Name, Namespace: namespace},
		Data:       map[string][]byte{"MAAS_API_KEY": []byte("stale-write")},
	}, &currentResourceVersion)
	require.ErrorIs(t, err, corek8s.ErrConflict)

	latest, err := service.GetSecret(ctx, namespace, secret.Name)
	require.NoError(t, err)
	require.Equal(t, "key-value-1", string(latest.Data["MAAS_API_KEY"]))
	require.Equal(t, "true", latest.Annotations["race"])
	_, err = corek8s.UpsertSecret(ctx, service, namespace, &v1.Secret{
		ObjectMeta: metav1.ObjectMeta{Name: secret.Name, Namespace: namespace},
		Data:       map[string][]byte{"MAAS_API_KEY": []byte("current-write")},
	}, &latest.ResourceVersion)
	require.NoError(t, err)
}

type resourceVersionRaceService struct {
	corek8s.Service
	clientset kubernetes.Interface
	t         *testing.T
}

func (s *resourceVersionRaceService) GetSecret(
	ctx context.Context,
	namespace,
	name string,
) (*v1.Secret, error) {
	secret, err := s.Service.GetSecret(ctx, namespace, name)
	if err != nil {
		return secret, err
	}
	_, patchErr := s.clientset.CoreV1().Secrets(namespace).Patch(
		ctx,
		name,
		types.MergePatchType,
		[]byte(`{"metadata":{"annotations":{"race":"true"}}}`),
		metav1.PatchOptions{},
	)
	require.NoError(s.t, patchErr)
	return secret, nil
}
