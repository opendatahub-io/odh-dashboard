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
	httpRouteGVR             = schema.GroupVersionResource{Group: "gateway.networking.k8s.io", Version: "v1", Resource: "httproutes"}
	mcpServerRegistrationGVR = schema.GroupVersionResource{Group: "mcp.kuadrant.io", Version: "v1", Resource: "mcpserverregistrations"}
	deploymentGVR            = schema.GroupVersionResource{Group: "apps", Version: "v1", Resource: "deployments"}
	replicaSetGVR            = schema.GroupVersionResource{Group: "apps", Version: "v1", Resource: "replicasets"}
	podGVR                   = schema.GroupVersionResource{Version: "v1", Resource: "pods"}
	eventGVR                 = schema.GroupVersionResource{Version: "v1", Resource: "events"}
)

const (
	// The MCP lifecycle operator names the gateway binding this way; the kuadrant provider
	// gives the HTTPRoute and the MCPServerRegistration the binding's name.
	mcpGatewayBindingSuffix = "-gateway-binding"
	maxMcpDeploymentEvents  = 100
)

// Progress reports what the MCPServer's conditions don't say about a deployment that is
// starting: the state of its gateway objects and the events of its workload. Only a missing
// MCPServer fails the call. Anything else that can't be read is reported as unknown or not
// readable, because the caller may lack access to those objects.
func (r *McpDeploymentRepository) Progress(
	ctx context.Context,
	client k8s.KubernetesClientInterface,
	namespace string,
	name string,
) (models.McpDeploymentProgress, error) {
	if namespace == "" || name == "" {
		return models.McpDeploymentProgress{}, errors.New("namespace and name are required")
	}
	dyn, err := r.dynamicClientFor(client)
	if err != nil {
		return models.McpDeploymentProgress{}, err
	}
	server, err := dyn.Resource(mcpServerGVR).Namespace(namespace).Get(ctx, name, metav1.GetOptions{})
	if err != nil {
		if apierrors.IsNotFound(err) {
			return models.McpDeploymentProgress{}, fmt.Errorf("%w: %q in namespace %q", ErrMcpDeploymentNotFound, name, namespace)
		}
		return models.McpDeploymentProgress{}, fmt.Errorf("failed to get MCPServer %q: %w", name, err)
	}

	progress := models.McpDeploymentProgress{
		Events:    []models.McpDeploymentEvent{},
		CheckedAt: time.Now().UTC().Format(time.RFC3339),
	}
	if events, err := listWorkloadEvents(ctx, dyn, namespace, name); err != nil {
		r.logger.Warn("MCP deployment events read failed", "namespace", namespace, "name", name, "error", err)
	} else {
		progress.Events = events
		progress.EventsReadable = true
	}
	if _, hasGateway, _ := unstructured.NestedMap(server.Object, "spec", "gateway"); hasGateway {
		bindingName, _, _ := unstructured.NestedString(server.Object, "status", "gatewayBinding", "name")
		if bindingName == "" {
			bindingName = name + mcpGatewayBindingSuffix
		}
		progress.Gateway = &models.McpDeploymentGatewayProgress{
			Route:        r.routeProgress(ctx, dyn, namespace, bindingName),
			Registration: r.registrationProgress(ctx, dyn, namespace, bindingName),
		}
	}
	return progress, nil
}

// getProgressObject reads an object for a progress item. A missing object is pending; one
// that can't be read is unknown.
func (r *McpDeploymentRepository) getProgressObject(
	ctx context.Context,
	dyn dynamic.Interface,
	gvr schema.GroupVersionResource,
	namespace, name string,
) (*unstructured.Unstructured, *models.McpProgressItem) {
	obj, err := dyn.Resource(gvr).Namespace(namespace).Get(ctx, name, metav1.GetOptions{})
	if err == nil {
		return obj, nil
	}
	if apierrors.IsNotFound(err) {
		return nil, &models.McpProgressItem{State: models.McpProgressPending}
	}
	r.logger.Warn("MCP deployment progress read failed",
		"resource", gvr.Resource, "namespace", namespace, "name", name, "error", err)
	return nil, &models.McpProgressItem{State: models.McpProgressUnknown}
}

// routeProgress is done once a Gateway accepts the HTTPRoute and failed when one rejects
// it, for example because the listener doesn't allow routes from this namespace.
func (r *McpDeploymentRepository) routeProgress(ctx context.Context, dyn dynamic.Interface, namespace, name string) models.McpProgressItem {
	route, item := r.getProgressObject(ctx, dyn, httpRouteGVR, namespace, name)
	if item != nil {
		return *item
	}
	parents, _, _ := unstructured.NestedSlice(route.Object, "status", "parents")
	rejected := models.McpProgressItem{State: models.McpProgressPending}
	for _, p := range parents {
		parent, ok := p.(map[string]interface{})
		if !ok {
			continue
		}
		status, reason, message := findCondition(parent, "Accepted")
		switch status {
		case string(metav1.ConditionTrue):
			return models.McpProgressItem{State: models.McpProgressDone}
		case string(metav1.ConditionFalse):
			rejected = models.McpProgressItem{State: models.McpProgressFailed, Message: joinReason(reason, message)}
		}
	}
	return rejected
}

func (r *McpDeploymentRepository) registrationProgress(ctx context.Context, dyn dynamic.Interface, namespace, name string) models.McpProgressItem {
	registration, item := r.getProgressObject(ctx, dyn, mcpServerRegistrationGVR, namespace, name)
	if item != nil {
		return *item
	}
	status, _, _ := unstructured.NestedMap(registration.Object, "status")
	condStatus, reason, message := findCondition(status, "Ready")
	if condStatus == string(metav1.ConditionTrue) {
		return models.McpProgressItem{State: models.McpProgressDone}
	}
	// Not ready is also the normal state while the gateway picks the server up, so it is
	// pending, not failed.
	return models.McpProgressItem{State: models.McpProgressPending, Message: joinReason(reason, message)}
}

// findCondition returns the status, reason and message of a condition in obj.conditions.
func findCondition(obj map[string]interface{}, conditionType string) (status, reason, message string) {
	conditions, _, _ := unstructured.NestedSlice(obj, "conditions")
	for _, c := range conditions {
		condition, ok := c.(map[string]interface{})
		if !ok || getString(condition, "type") != conditionType {
			continue
		}
		return getString(condition, "status"), getString(condition, "reason"), getString(condition, "message")
	}
	return "", "", ""
}

func joinReason(reason, message string) string {
	switch {
	case reason == "":
		return message
	case message == "":
		return reason
	default:
		return reason + ": " + message
	}
}

// listWorkloadEvents returns the events of the server's Deployment, ReplicaSets and Pods,
// oldest first.
func listWorkloadEvents(ctx context.Context, dyn dynamic.Interface, namespace, name string) ([]models.McpDeploymentEvent, error) {
	// The operator names the Deployment after the MCPServer.
	deployment, err := dyn.Resource(deploymentGVR).Namespace(namespace).Get(ctx, name, metav1.GetOptions{})
	if err != nil {
		if apierrors.IsNotFound(err) {
			return []models.McpDeploymentEvent{}, nil
		}
		return nil, err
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

	// Ask for each object's events, so a busy namespace's whole event list isn't downloaded.
	type timedEvent struct {
		at    time.Time
		event models.McpDeploymentEvent
	}
	var timed []timedEvent
	seen := map[string]bool{}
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

// eventTimes returns the event's most recent time, parsed for ordering and as written, and
// the time it was first seen. Events written with the older API carry firstTimestamp and
// lastTimestamp, to the second; those written with the newer one carry eventTime, with
// microseconds, and a series for repeats, so the two can't be compared as text.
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

// firstParsedTime returns the first of the texts that is a time, or fallback.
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
