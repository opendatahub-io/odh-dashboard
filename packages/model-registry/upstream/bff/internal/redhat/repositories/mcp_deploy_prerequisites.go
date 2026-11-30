package repositories

import (
	"context"

	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
)

var serviceAccountGVR = schema.GroupVersionResource{Version: "v1", Resource: "serviceaccounts"}

// PrerequisitesStatus reports which of the named ServiceAccounts and ConfigMaps exist in the
// namespace. A name that can't be read, for example for lack of access, is reported as unknown;
// an invalid or expired token fails the whole check.
func (r *McpDeploymentRepository) PrerequisitesStatus(
	ctx context.Context,
	client k8s.KubernetesClientInterface,
	namespace string,
	serviceAccounts []string,
	configMaps []string,
) (models.McpDeployPrerequisitesStatus, error) {
	dyn, err := r.dynamicClientFor(client)
	if err != nil {
		return models.McpDeployPrerequisitesStatus{}, err
	}
	serviceAccountStates, err := r.prerequisiteStates(ctx, dyn, serviceAccountGVR, namespace, serviceAccounts)
	if err != nil {
		return models.McpDeployPrerequisitesStatus{}, err
	}
	configMapStates, err := r.prerequisiteStates(ctx, dyn, configMapGVR, namespace, configMaps)
	if err != nil {
		return models.McpDeployPrerequisitesStatus{}, err
	}
	return models.McpDeployPrerequisitesStatus{
		ServiceAccounts: serviceAccountStates,
		ConfigMaps:      configMapStates,
	}, nil
}

func (r *McpDeploymentRepository) prerequisiteStates(
	ctx context.Context,
	dyn dynamic.Interface,
	gvr schema.GroupVersionResource,
	namespace string,
	names []string,
) ([]models.McpPrerequisiteStatus, error) {
	states := make([]models.McpPrerequisiteStatus, 0, len(names))
	for _, name := range names {
		state := models.McpPrerequisiteFound
		if _, err := dyn.Resource(gvr).Namespace(namespace).Get(ctx, name, metav1.GetOptions{}); err != nil {
			switch {
			case apierrors.IsNotFound(err):
				state = models.McpPrerequisiteMissing
			case apierrors.IsUnauthorized(err):
				return nil, err
			default:
				state = models.McpPrerequisiteUnknown
				r.logger.Warn("MCP prerequisite check failed",
					"resource", gvr.Resource, "namespace", namespace, "name", name, "error", err)
			}
		}
		states = append(states, models.McpPrerequisiteStatus{Name: name, State: state})
	}
	return states, nil
}
