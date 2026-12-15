package repositories

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"time"

	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/fields"
	"k8s.io/apimachinery/pkg/labels"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/dynamic"
)

var (
	deploymentGVR = schema.GroupVersionResource{Group: "apps", Version: "v1", Resource: "deployments"}
	replicaSetGVR = schema.GroupVersionResource{Group: "apps", Version: "v1", Resource: "replicasets"}
	podGVR        = schema.GroupVersionResource{Version: "v1", Resource: "pods"}
	eventGVR      = schema.GroupVersionResource{Version: "v1", Resource: "events"}
)

const maxMcpDeploymentEvents = 100

func (r *McpDeploymentRepository) Progress(
	ctx context.Context,
	client k8s.KubernetesClientInterface,
	namespace string,
	name string,
	readDetails bool,
) (models.McpDeploymentProgress, error) {
	if namespace == "" || name == "" {
		return models.McpDeploymentProgress{}, errors.New("namespace and name are required")
	}
	dyn, err := r.buildDynamicClient(client)
	if err != nil {
		return models.McpDeploymentProgress{}, err
	}
	return r.progress(ctx, dyn, namespace, name, readDetails)
}

func (r *McpDeploymentRepository) progress(
	ctx context.Context,
	dyn dynamic.Interface,
	namespace string,
	name string,
	readDetails bool,
) (models.McpDeploymentProgress, error) {
	server, err := dyn.Resource(mcpServerGVR).Namespace(namespace).Get(ctx, name, metav1.GetOptions{})
	if err != nil {
		if apierrors.IsNotFound(err) {
			return models.McpDeploymentProgress{}, fmt.Errorf("%w: %q in namespace %q", ErrMcpDeploymentNotFound, name, namespace)
		}
		return models.McpDeploymentProgress{}, fmt.Errorf("failed to get MCPServer %q: %w", name, err)
	}

	_, hasGateway, _ := unstructured.NestedMap(server.Object, "spec", "gateway")
	progress := models.McpDeploymentProgress{HasGateway: hasGateway, Events: []models.McpDeploymentEvent{}}
	if !readDetails {
		return progress, nil
	}

	events, err := listWorkloadEvents(ctx, dyn, server)
	if err != nil {
		log := r.logger.Warn
		// A caller without access is expected, and this runs on every poll.
		if apierrors.IsForbidden(err) {
			log = r.logger.Debug
		}
		log("MCP deployment events read failed", "namespace", namespace, "name", name, "error", err)
		return progress, nil
	}
	progress.Events = events
	progress.EventsReadable = true
	return progress, nil
}

func listWorkloadEvents(ctx context.Context, dyn dynamic.Interface, server *unstructured.Unstructured) ([]models.McpDeploymentEvent, error) {
	namespace := server.GetNamespace()
	// The operator names the Deployment after the MCPServer.
	deployment, err := dyn.Resource(deploymentGVR).Namespace(namespace).Get(ctx, server.GetName(), metav1.GetOptions{})
	if err != nil {
		if apierrors.IsNotFound(err) {
			return []models.McpDeploymentEvent{}, nil
		}
		return nil, err
	}
	if !metav1.IsControlledBy(deployment, server) {
		return []models.McpDeploymentEvent{}, nil
	}
	matchLabels, _, _ := unstructured.NestedStringMap(deployment.Object, "spec", "selector", "matchLabels")
	if len(matchLabels) == 0 {
		return []models.McpDeploymentEvent{}, nil
	}
	selector := metav1.ListOptions{LabelSelector: labels.SelectorFromSet(matchLabels).String()}

	replicaSets, err := dyn.Resource(replicaSetGVR).Namespace(namespace).List(ctx, selector)
	if err != nil {
		return nil, err
	}
	pods, err := dyn.Resource(podGVR).Namespace(namespace).List(ctx, selector)
	if err != nil {
		return nil, err
	}
	// Other workloads can carry the same labels, so follow the owner references.
	uids := []types.UID{deployment.GetUID()}
	owned := map[types.UID]bool{deployment.GetUID(): true}
	for _, items := range [][]unstructured.Unstructured{replicaSets.Items, pods.Items} {
		for _, item := range items {
			if ownedByAny(item, owned) {
				owned[item.GetUID()] = true
				uids = append(uids, item.GetUID())
			}
		}
	}

	type timedEvent struct {
		at    time.Time
		event models.McpDeploymentEvent
	}
	var timed []timedEvent
	seen := map[string]bool{}
	// One list per object, so a busy namespace's whole event list isn't downloaded.
	for _, uid := range uids {
		list, err := dyn.Resource(eventGVR).Namespace(namespace).List(ctx, metav1.ListOptions{
			FieldSelector: fields.OneTermEqualSelector("involvedObject.uid", string(uid)).String(),
		})
		if err != nil {
			return nil, err
		}
		for _, item := range list.Items {
			involved, _, _ := unstructured.NestedMap(item.Object, "involvedObject")
			if types.UID(getString(involved, "uid")) != uid || seen[item.GetName()] {
				continue
			}
			seen[item.GetName()] = true
			at, last, first := eventTimes(item)
			timed = append(timed, timedEvent{at: at, event: models.McpDeploymentEvent{
				Type:           getString(item.Object, "type"),
				Reason:         getString(item.Object, "reason"),
				Message:        getString(item.Object, "message"),
				Timestamp:      last,
				FirstTimestamp: first,
				Kind:           getString(involved, "kind"),
				Name:           getString(involved, "name"),
			}})
		}
	}
	sort.SliceStable(timed, func(i, j int) bool { return timed[i].at.Before(timed[j].at) })
	if len(timed) > maxMcpDeploymentEvents {
		timed = timed[len(timed)-maxMcpDeploymentEvents:]
	}
	events := make([]models.McpDeploymentEvent, 0, len(timed))
	for _, t := range timed {
		events = append(events, t.event)
	}
	return events, nil
}

func ownedByAny(obj unstructured.Unstructured, uids map[types.UID]bool) bool {
	for _, owner := range obj.GetOwnerReferences() {
		if uids[owner.UID] {
			return true
		}
	}
	return false
}

// The two event APIs write their times differently, so they can't be compared as text.
func eventTimes(event unstructured.Unstructured) (lastAt time.Time, last string, first string) {
	created := event.GetCreationTimestamp().Time
	series, _, _ := unstructured.NestedMap(event.Object, "series")
	lastAt, last = firstParsedTime(created,
		getString(event.Object, "lastTimestamp"),
		getString(series, "lastObservedTime"),
		getString(event.Object, "eventTime"),
	)
	_, first = firstParsedTime(created,
		getString(event.Object, "firstTimestamp"),
		getString(event.Object, "eventTime"),
	)
	return lastAt, last, first
}

func firstParsedTime(fallback time.Time, texts ...string) (time.Time, string) {
	for _, text := range texts {
		if text == "" {
			continue
		}
		if at, err := time.Parse(time.RFC3339Nano, text); err == nil {
			return at, text
		}
	}
	return fallback, fallback.UTC().Format(time.RFC3339)
}
