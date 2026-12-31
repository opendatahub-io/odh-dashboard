package controller

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

func TestInterBFFConfigHashChangesWithCoordinates(t *testing.T) {
	deps := moduleRegistry["dataConnectHub"].InterBFFDeps
	params := map[string]string{
		"BFF_DATA_REGISTRY_SERVICE_NAME": "odh-dashboard-data-registry-ui",
		"BFF_DATA_REGISTRY_SERVICE_PORT": "9143",
	}
	enabled := interBFFConfigHash(deps, params)
	disabled := interBFFConfigHash(deps, map[string]string{})

	assert.NotEmpty(t, enabled)
	assert.NotEqual(t, enabled, disabled)
	params["data-connect-hub-ui-image"] = "new-image"
	assert.Equal(t, enabled, interBFFConfigHash(deps, params), "unrelated params must not trigger a rollout")
	params["BFF_DATA_REGISTRY_SERVICE_PORT"] = "9443"
	assert.NotEqual(t, enabled, interBFFConfigHash(deps, params))
	params["BFF_DATA_REGISTRY_SERVICE_PORT"] = "9143"
	params["BFF_DATA_REGISTRY_SERVICE_NAME"] = "new-registry-ui"
	assert.NotEqual(t, enabled, interBFFConfigHash(deps, params))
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
				"metadata": map[string]interface{}{
					"annotations": map[string]interface{}{"existing": "retained"},
				},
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
	assert.Equal(t, "retained", annotations["existing"])

	_, found, err = unstructured.NestedStringMap(resources[1].Object, "metadata", "annotations")
	require.NoError(t, err)
	assert.False(t, found, "non-Deployment resources must not be annotated")
}
