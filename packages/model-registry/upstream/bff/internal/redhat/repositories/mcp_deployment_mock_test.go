package repositories

import (
	"context"
	"testing"

	"github.com/kubeflow/hub/ui/bff/internal/models"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
)

func TestMockMcpDeploymentRepositoryCreate(t *testing.T) {
	repo := NewMockMcpDeploymentRepository()
	ctx := context.Background()
	configMaps := []models.McpDeploymentConfigMap{{Name: "mock-created-config", Data: map[string]string{"key": "value"}}}

	created, err := repo.Create(ctx, nil, MockMcpNamespace, models.McpDeploymentCreateRequest{
		Name: "mock-created", Image: "quay.io/example/weather:1.0", ConfigMaps: configMaps,
	})
	require.NoError(t, err)
	assert.NotEmpty(t, created.UID)
	assert.NotEqual(t, "0001-01-01T00:00:00Z", created.CreationTimestamp)
	assert.Equal(t, []models.McpDeploymentConfigMapResult{{Name: "mock-created-config", Created: true}}, created.ConfigMaps)

	list, err := repo.List(ctx, nil, MockMcpNamespace)
	require.NoError(t, err)
	assert.Equal(t, int32(2), list.Size)
}

func TestMockMcpDeploymentRepositoryCreateConflictCreatesNothing(t *testing.T) {
	repo := NewMockMcpDeploymentRepository()
	ctx := context.Background()

	_, err := repo.Create(ctx, nil, MockMcpNamespace, models.McpDeploymentCreateRequest{
		Name:       MockMcpServerName,
		Image:      "quay.io/example/weather:1.0",
		ConfigMaps: []models.McpDeploymentConfigMap{{Name: "mock-created-config", Data: map[string]string{"key": "value"}}},
	})
	require.ErrorIs(t, err, ErrMcpDeploymentConflict)

	dyn, err := repo.dynamicClientFor(nil)
	require.NoError(t, err)
	_, err = dyn.Resource(configMapGVR).Namespace(MockMcpNamespace).Get(ctx, "mock-created-config", metav1.GetOptions{})
	assert.True(t, apierrors.IsNotFound(err), "the dry run must fail before a ConfigMap is created")
}

func TestMockMcpDeploymentRepositoryCanCreateConfigMaps(t *testing.T) {
	allowed, err := NewMockMcpDeploymentRepository().CanCreateConfigMaps(context.Background(), nil, nil, MockMcpNamespace)
	require.NoError(t, err)
	assert.True(t, allowed)
}
