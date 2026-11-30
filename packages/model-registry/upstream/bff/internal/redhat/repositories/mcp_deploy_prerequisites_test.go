package repositories

import (
	"context"
	"errors"
	"testing"

	"github.com/kubeflow/hub/ui/bff/internal/models"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	k8stesting "k8s.io/client-go/testing"
)

func namespacedObject(apiVersion, kind, namespace, name string) *unstructured.Unstructured {
	return &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": apiVersion,
		"kind":       kind,
		"metadata":   map[string]interface{}{"name": name, "namespace": namespace},
	}}
}

func TestMcpDeployPrerequisitesStatus(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	ctx := context.Background()
	_, err := dyn.Resource(serviceAccountGVR).Namespace("team-ns").Create(ctx, namespacedObject("v1", "ServiceAccount", "team-ns", "mcp-viewer"), metav1.CreateOptions{})
	require.NoError(t, err)
	_, err = dyn.Resource(configMapGVR).Namespace("other-ns").Create(ctx, namespacedObject("v1", "ConfigMap", "other-ns", "openshift-mcp-server-config"), metav1.CreateOptions{})
	require.NoError(t, err)
	dyn.PrependReactor("get", "configmaps", func(action k8stesting.Action) (bool, runtime.Object, error) {
		if action.(k8stesting.GetAction).GetName() == "locked" {
			return true, nil, apierrors.NewForbidden(configMapGVR.GroupResource(), "locked", errors.New("no access"))
		}
		return false, nil, nil
	})

	got, err := repo.PrerequisitesStatus(ctx, nil, "team-ns",
		[]string{"mcp-viewer", "other-sa"},
		[]string{"openshift-mcp-server-config", "locked"},
	)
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
	}, got)

	empty, err := repo.PrerequisitesStatus(ctx, nil, "team-ns", nil, nil)
	require.NoError(t, err)
	assert.Equal(t, models.McpDeployPrerequisitesStatus{
		ServiceAccounts: []models.McpPrerequisiteStatus{},
		ConfigMaps:      []models.McpPrerequisiteStatus{},
	}, empty)
}

func TestMcpDeployPrerequisitesStatusFailsForAnInvalidToken(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	dyn.PrependReactor("get", "serviceaccounts", func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, apierrors.NewUnauthorized("invalid token")
	})

	_, err := repo.PrerequisitesStatus(context.Background(), nil, "team-ns", []string{"mcp-viewer"}, nil)
	require.Error(t, err)
	assert.True(t, apierrors.IsUnauthorized(err))
}
