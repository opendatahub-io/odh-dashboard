package repositories

import (
	"context"
	"runtime/debug"
	"sync"
	"time"

	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/metadata"
	"k8s.io/client-go/rest"
)

var (
	serviceAccountGVR = schema.GroupVersionResource{Version: "v1", Resource: "serviceaccounts"}
	secretGVR         = schema.GroupVersionResource{Version: "v1", Resource: "secrets"}
)

const McpPrerequisiteLookupTimeout = 8 * time.Second

// A variable so tests can shorten it.
var mcpPrerequisiteLookupTimeout = McpPrerequisiteLookupTimeout

const MaxMcpPrerequisiteNamesPerKind = 10

const McpPrerequisiteConfigMapKind McpDeployConfigMapKind = "prerequisite"

// Every lookup of one check starts at once, for each of the three kinds of names.
const mcpPrerequisiteLookupRate = 3 * MaxMcpPrerequisiteNamesPerKind

func prerequisiteLookupConfig(client k8s.KubernetesClientInterface) (*rest.Config, error) {
	cfg, err := restConfigForClient(client)
	if err != nil {
		return nil, err
	}
	// The default limit of 5 a second would queue the lookups.
	cfg.QPS = mcpPrerequisiteLookupRate
	cfg.Burst = mcpPrerequisiteLookupRate
	return cfg, nil
}

// A name that can't be read (no access, no answer in time) is unknown; a bad token fails the whole check.
// Only metadata is requested, and none of it is logged or returned.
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

	checkCtx, stop := context.WithCancel(ctx)
	defer stop()
	var (
		wg      sync.WaitGroup
		once    sync.Once
		failure error
	)
	check := func(gvr schema.GroupVersionResource, names []string) []models.McpPrerequisiteStatus {
		statuses := make([]models.McpPrerequisiteStatus, len(names))
		for i, name := range names {
			wg.Add(1)
			statuses[i] = models.McpPrerequisiteStatus{Name: name, State: models.McpPrerequisiteUnknown}
			go func() {
				defer wg.Done()
				// No middleware recovers a panic on this goroutine: it would end the process.
				defer func() {
					if recovered := recover(); recovered != nil {
						r.logger.Error("MCP prerequisite check panicked",
							"resource", gvr.Resource, "namespace", namespace, "name", name,
							"panic", recovered, "stack_trace", string(debug.Stack()))
					}
				}()
				state, err := r.prerequisiteState(checkCtx, meta, gvr, namespace, name)
				if err != nil {
					once.Do(func() {
						failure = err
						stop()
					})
				}
				statuses[i].State = state
			}()
		}
		return statuses
	}
	status := models.McpDeployPrerequisitesStatus{
		ServiceAccounts: check(serviceAccountGVR, names.ServiceAccounts),
		ConfigMaps:      check(configMapGVR, names.ConfigMaps),
		Secrets:         check(secretGVR, names.Secrets),
	}
	wg.Wait()

	if failure != nil {
		return models.McpDeployPrerequisitesStatus{}, failure
	}
	if err := ctx.Err(); err != nil {
		return models.McpDeployPrerequisitesStatus{}, err
	}
	return status, nil
}

func (r *McpDeploymentRepository) prerequisiteState(
	checkCtx context.Context,
	meta metadata.Interface,
	gvr schema.GroupVersionResource,
	namespace string,
	name string,
) (models.McpPrerequisiteState, error) {
	lookupCtx, cancel := context.WithTimeout(checkCtx, mcpPrerequisiteLookupTimeout)
	defer cancel()

	_, err := meta.Resource(gvr).Namespace(namespace).Get(lookupCtx, name, metav1.GetOptions{})
	switch {
	case err == nil:
		return models.McpPrerequisiteFound, nil
	case apierrors.IsNotFound(err):
		return models.McpPrerequisiteMissing, nil
	case apierrors.IsUnauthorized(err):
		return models.McpPrerequisiteUnknown, err
	case checkCtx.Err() != nil:
		// The whole check was stopped, so its answer is dropped.
	case apierrors.IsForbidden(err):
		r.logger.Debug("MCP prerequisite is not readable by the caller",
			"resource", gvr.Resource, "namespace", namespace, "name", name)
	default:
		r.logger.Warn("MCP prerequisite check failed",
			"resource", gvr.Resource, "namespace", namespace, "name", name, "error", err)
	}
	return models.McpPrerequisiteUnknown, nil
}
