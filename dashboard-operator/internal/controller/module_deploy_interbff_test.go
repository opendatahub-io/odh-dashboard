package controller

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

func TestInterBFFConfigHashChangesWithCoordinates(t *testing.T) {
	deps := []interBFFDependency{{
		EnvServiceName: "BFF_DATA_REGISTRY_SERVICE_NAME",
		EnvServicePort: "BFF_DATA_REGISTRY_SERVICE_PORT",
		TargetModule:   "dataRegistry",
	}}

	enabled := interBFFConfigHash(deps, map[string]string{
		"BFF_DATA_REGISTRY_SERVICE_NAME": "odh-dashboard-data-registry-ui",
		"BFF_DATA_REGISTRY_SERVICE_PORT": "9143",
	})
	disabled := interBFFConfigHash(deps, map[string]string{})
	changedPort := interBFFConfigHash(deps, map[string]string{
		"BFF_DATA_REGISTRY_SERVICE_NAME": "odh-dashboard-data-registry-ui",
		"BFF_DATA_REGISTRY_SERVICE_PORT": "9443",
	})

	assert.NotEmpty(t, enabled)
	assert.NotEqual(t, enabled, disabled)
	assert.NotEqual(t, enabled, changedPort)
}

func TestAnnotateModuleDeploymentInterBFFHash(t *testing.T) {
	deployment := unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": "apps/v1",
		"kind":       "Deployment",
		"metadata": map[string]interface{}{
			"name": "data-connect-hub-ui",
		},
		"spec": map[string]interface{}{
			"template": map[string]interface{}{
				"metadata": map[string]interface{}{},
			},
		},
	}}
	service := unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": "v1",
		"kind":       "Service",
		"metadata": map[string]interface{}{
			"name": "data-connect-hub-ui",
		},
	}}

	resources := []unstructured.Unstructured{deployment, service}
	require.NoError(t, annotateModuleDeploymentInterBFFHash(resources, "abc123"))

	annotations, found, err := unstructured.NestedStringMap(resources[0].Object, "spec", "template", "metadata", "annotations")
	require.NoError(t, err)
	require.True(t, found)
	assert.Equal(t, "abc123", annotations[interBFFHashAnnotation])

	_, found, err = unstructured.NestedStringMap(resources[1].Object, "metadata", "annotations")
	require.NoError(t, err)
	assert.False(t, found, "non-Deployment resources must not be annotated")
}
