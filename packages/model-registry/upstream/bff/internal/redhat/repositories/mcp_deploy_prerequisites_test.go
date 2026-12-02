package repositories

import (
	"context"
	"errors"
	"testing"

	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/metadata"
	metadatafake "k8s.io/client-go/metadata/fake"
	k8stesting "k8s.io/client-go/testing"
)

func objectMetadata(kind, namespace, name string) *metav1.PartialObjectMetadata {
	return &metav1.PartialObjectMetadata{
		TypeMeta:   metav1.TypeMeta{APIVersion: "v1", Kind: kind},
		ObjectMeta: metav1.ObjectMeta{Namespace: namespace, Name: name},
	}
}

// withFakeMetadata makes the repository read object metadata from a fake holding objects.
func withFakeMetadata(t *testing.T, repo *McpDeploymentRepository, objects ...runtime.Object) *metadatafake.FakeMetadataClient {
	t.Helper()
	scheme := runtime.NewScheme()
	require.NoError(t, metav1.AddMetaToScheme(scheme))
	fake := metadatafake.NewSimpleMetadataClient(scheme, objects...)
	repo.metadataClientFor = func(k8s.KubernetesClientInterface) (metadata.Interface, error) { return fake, nil }
	return fake
}

func TestMcpDeployPrerequisitesStatus(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	ctx := context.Background()
	meta := withFakeMetadata(t, repo,
		objectMetadata("ServiceAccount", "team-ns", "mcp-viewer"),
		objectMetadata("ConfigMap", "other-ns", "openshift-mcp-server-config"),
		objectMetadata("Secret", "team-ns", "mariadb-credentials"),
	)
	meta.PrependReactor("get", "configmaps", func(action k8stesting.Action) (bool, runtime.Object, error) {
		if action.(k8stesting.GetAction).GetName() == "locked" {
			return true, nil, apierrors.NewForbidden(configMapGVR.GroupResource(), "locked", errors.New("no access"))
		}
		return false, nil, nil
	})

	got, err := repo.PrerequisitesStatus(ctx, nil, "team-ns", models.McpPrerequisiteNames{
		ServiceAccounts: []string{"mcp-viewer", "other-sa"},
		ConfigMaps:      []string{"openshift-mcp-server-config", "locked"},
		Secrets:         []string{"mariadb-credentials", "other-secret"},
	})
	require.NoError(t, err)
	assert.Equal(t, models.McpDeployPrerequisitesStatus{
		ServiceAccounts: []models.McpPrerequisiteStatus{
			{Name: "mcp-viewer", State: models.McpPrerequisiteFound},
			{Name: "other-sa", State: models.McpPrerequisiteMissing},
		},
		ConfigMaps: []models.McpPrerequisiteStatus{
			{Name: "openshift-mcp-server-config", State: models.McpPrerequisiteMissing},
			{Name: "locked", State: models.McpPrerequisiteUnknown},
		},
		Secrets: []models.McpPrerequisiteStatus{
			{Name: "mariadb-credentials", State: models.McpPrerequisiteFound},
			{Name: "other-secret", State: models.McpPrerequisiteMissing},
		},
	}, got)
	// Existence is read as metadata only, so no Secret's contents are ever requested.
	assert.Empty(t, dyn.Actions(), "nothing is read through the client that returns whole objects")

	empty, err := repo.PrerequisitesStatus(ctx, nil, "team-ns", models.McpPrerequisiteNames{})
	require.NoError(t, err)
	assert.Equal(t, models.McpDeployPrerequisitesStatus{
		ServiceAccounts: []models.McpPrerequisiteStatus{},
		ConfigMaps:      []models.McpPrerequisiteStatus{},
		Secrets:         []models.McpPrerequisiteStatus{},
	}, empty)
}

func TestMcpDeployPrerequisitesStatusReportsAnUnreadableSecretAsUnknown(t *testing.T) {
	repo, _ := newFakeMcpDeploymentRepo(t)
	meta := withFakeMetadata(t, repo)
	meta.PrependReactor("get", "secrets", func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, apierrors.NewForbidden(secretGVR.GroupResource(), "mariadb-credentials", errors.New("no access"))
	})

	got, err := repo.PrerequisitesStatus(context.Background(), nil, "team-ns", models.McpPrerequisiteNames{
		Secrets: []string{"mariadb-credentials"},
	})
	require.NoError(t, err)
	assert.Equal(t, []models.McpPrerequisiteStatus{{Name: "mariadb-credentials", State: models.McpPrerequisiteUnknown}}, got.Secrets)
}

func TestMcpDeployPrerequisitesStatusFailsForAnInvalidToken(t *testing.T) {
	repo, _ := newFakeMcpDeploymentRepo(t)
	meta := withFakeMetadata(t, repo)
	meta.PrependReactor("get", "serviceaccounts", func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, apierrors.NewUnauthorized("invalid token")
	})

	_, err := repo.PrerequisitesStatus(context.Background(), nil, "team-ns", models.McpPrerequisiteNames{
		ServiceAccounts: []string{"mcp-viewer"},
	})
	require.Error(t, err)
	assert.True(t, apierrors.IsUnauthorized(err))
}
