package repositories

import (
	"context"

	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime/schema"
)

var (
	serviceAccountGVR = schema.GroupVersionResource{Version: "v1", Resource: "serviceaccounts"}
	secretGVR         = schema.GroupVersionResource{Version: "v1", Resource: "secrets"}
)

// PrerequisitesStatus reports which of the named ServiceAccounts, ConfigMaps and Secrets
// exist in the namespace. A name that can't be read, for example for lack of access, is
// reported as unknown; an invalid or expired token fails the whole check.
//
// Only each object's metadata is requested, so a Secret's contents never reach the BFF.
func (r *McpDeploymentRepository) PrerequisitesStatus(
	ctx context.Context,
	client k8s.KubernetesClientInterface,
	namespace string,
	names models.McpPrerequisiteNames,
) (models.McpDeployPrerequisitesStatus, error) {
	meta, err := r.metadataClientFor(client)
	if err != nil {
		return models.McpDeployPrerequisitesStatus{}, err
	}
	exists := func(gvr schema.GroupVersionResource) func(string) error {
		return func(name string) error {
			_, err := meta.Resource(gvr).Namespace(namespace).Get(ctx, name, metav1.GetOptions{})
			return err
		}
	}

	var status models.McpDeployPrerequisitesStatus
	if status.ServiceAccounts, err = r.prerequisiteStates(serviceAccountGVR.Resource, namespace, names.ServiceAccounts, exists(serviceAccountGVR)); err != nil {
		return models.McpDeployPrerequisitesStatus{}, err
	}
	if status.ConfigMaps, err = r.prerequisiteStates(configMapGVR.Resource, namespace, names.ConfigMaps, exists(configMapGVR)); err != nil {
		return models.McpDeployPrerequisitesStatus{}, err
	}
	if status.Secrets, err = r.prerequisiteStates(secretGVR.Resource, namespace, names.Secrets, exists(secretGVR)); err != nil {
		return models.McpDeployPrerequisitesStatus{}, err
	}
	return status, nil
}

func (r *McpDeploymentRepository) prerequisiteStates(
	resource string,
	namespace string,
	names []string,
	exists func(name string) error,
) ([]models.McpPrerequisiteStatus, error) {
	states := make([]models.McpPrerequisiteStatus, 0, len(names))
	for _, name := range names {
		state := models.McpPrerequisiteFound
		if err := exists(name); err != nil {
			switch {
			case apierrors.IsNotFound(err):
				state = models.McpPrerequisiteMissing
			case apierrors.IsUnauthorized(err):
				return nil, err
			default:
				state = models.McpPrerequisiteUnknown
				r.logger.Warn("MCP prerequisite check failed",
					"resource", resource, "namespace", namespace, "name", name, "error", err)
			}
		}
		states = append(states, models.McpPrerequisiteStatus{Name: name, State: state})
	}
	return states, nil
}
