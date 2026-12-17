package repositories

import (
	"context"
	"testing"

	"github.com/kubeflow/hub/ui/bff/internal/models"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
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

	dyn, err := repo.dynamicClientFor(nil)
	require.NoError(t, err)
	configMap, err := dyn.Resource(configMapGVR).Namespace(MockMcpNamespace).Get(ctx, "mock-created-config", metav1.GetOptions{})
	require.NoError(t, err)
	assert.Empty(t, configMap.GetOwnerReferences())

	list, err := repo.List(ctx, nil, MockMcpNamespace)
	require.NoError(t, err)
	assert.Equal(t, int32(2), list.Size)
}
