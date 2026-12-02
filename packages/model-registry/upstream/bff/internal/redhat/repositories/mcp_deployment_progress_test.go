package repositories

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/kubeflow/hub/ui/bff/internal/models"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	k8stesting "k8s.io/client-go/testing"
)

const progressNS = "team-ns"

type progressObject struct {
	gvr schema.GroupVersionResource
	obj map[string]interface{}
}

func seedProgress(t *testing.T, dyn *dynamicfake.FakeDynamicClient, objects ...progressObject) {
	t.Helper()
	for _, o := range objects {
		_, err := dyn.Resource(o.gvr).Namespace(progressNS).Create(
			context.Background(), &unstructured.Unstructured{Object: o.obj}, metav1.CreateOptions{})
		require.NoError(t, err)
	}
}

func progressMeta(name, uid string, extra map[string]interface{}) map[string]interface{} {
	meta := map[string]interface{}{"name": name, "namespace": progressNS, "uid": uid}
	for k, v := range extra {
		meta[k] = v
	}
	return meta
}

func mcpServerForProgress(name string, gateway bool, bindingName string) progressObject {
	obj := map[string]interface{}{
		"apiVersion": mcpServerAPIVersion,
		"kind":       mcpServerKind,
		"metadata":   progressMeta(name, "server-uid", nil),
		"spec":       map[string]interface{}{},
	}
	if gateway {
		obj["spec"] = map[string]interface{}{"gateway": map[string]interface{}{"provider": "kuadrant", "configRef": name + "-gateway-1a2b"}}
	}
	if bindingName != "" {
		obj["status"] = map[string]interface{}{"gatewayBinding": map[string]interface{}{"name": bindingName, "provider": "kuadrant"}}
	}
	return progressObject{mcpServerGVR, obj}
}

func condition(conditionType, status, reason, message string) map[string]interface{} {
	return map[string]interface{}{"type": conditionType, "status": status, "reason": reason, "message": message}
}

func httpRouteForProgress(name string, parents ...[]interface{}) progressObject {
	statusParents := make([]interface{}, 0, len(parents))
	for _, conditions := range parents {
		statusParents = append(statusParents, map[string]interface{}{"conditions": conditions})
	}
	return progressObject{httpRouteGVR, map[string]interface{}{
		"apiVersion": "gateway.networking.k8s.io/v1",
		"kind":       "HTTPRoute",
		"metadata":   progressMeta(name, "route-uid", nil),
		"status":     map[string]interface{}{"parents": statusParents},
	}}
}

func registrationForProgress(name string, conditions ...interface{}) progressObject {
	return progressObject{mcpServerRegistrationGVR, map[string]interface{}{
		"apiVersion": "mcp.kuadrant.io/v1",
		"kind":       "MCPServerRegistration",
		"metadata":   progressMeta(name, "registration-uid", nil),
		"status":     map[string]interface{}{"conditions": conditions},
	}}
}

func TestMcpDeploymentProgressNotFound(t *testing.T) {
	repo, _ := newFakeMcpDeploymentRepo(t)
	_, err := repo.Progress(context.Background(), nil, progressNS, "gone")
	require.ErrorIs(t, err, ErrMcpDeploymentNotFound)

	_, err = repo.Progress(context.Background(), nil, "", "gone")
	require.Error(t, err)
}

func TestMcpDeploymentProgressWithoutGatewayOrWorkload(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	seedProgress(t, dyn, mcpServerForProgress("my-server", false, ""))

	got, err := repo.Progress(context.Background(), nil, progressNS, "my-server")
	require.NoError(t, err)
	assert.Nil(t, got.Gateway)
	assert.True(t, got.EventsReadable, "no workload yet is not a failed read")
	assert.Equal(t, []models.McpDeploymentEvent{}, got.Events)
}

func TestMcpDeploymentProgressGateway(t *testing.T) {
	accepted := []interface{}{condition("Accepted", "True", "Accepted", "")}
	rejected := []interface{}{condition("Accepted", "False", "NotAllowedByListeners", "")}
	ready := condition("Ready", "True", "Ready", "")
	notReady := condition("Ready", "False", "NotReady", "no valid gateways for httproute")
	pending := models.McpProgressItem{State: models.McpProgressPending}
	done := models.McpProgressItem{State: models.McpProgressDone}

	tests := []struct {
		name             string
		bindingName      string
		objects          []progressObject
		forbidden        string
		wantRoute        models.McpProgressItem
		wantRegistration models.McpProgressItem
	}{
		{
			name:             "nothing created yet",
			wantRoute:        pending,
			wantRegistration: pending,
		},
		{
			name:        "accepted and registered, named by the binding in the status",
			bindingName: "custom-binding",
			objects: []progressObject{
				httpRouteForProgress("custom-binding", accepted),
				registrationForProgress("custom-binding", ready),
			},
			wantRoute:        done,
			wantRegistration: done,
		},
		{
			name: "default binding name while the status has none",
			objects: []progressObject{
				httpRouteForProgress("my-server-gateway-binding", accepted),
				registrationForProgress("my-server-gateway-binding", notReady),
			},
			wantRoute:        done,
			wantRegistration: models.McpProgressItem{State: models.McpProgressPending, Message: "NotReady: no valid gateways for httproute"},
		},
		{
			name:             "route not yet seen by a gateway",
			objects:          []progressObject{httpRouteForProgress("my-server-gateway-binding")},
			wantRoute:        pending,
			wantRegistration: pending,
		},
		{
			name:             "route rejected by the listener",
			objects:          []progressObject{httpRouteForProgress("my-server-gateway-binding", rejected)},
			wantRoute:        models.McpProgressItem{State: models.McpProgressFailed, Message: "NotAllowedByListeners"},
			wantRegistration: pending,
		},
		{
			name:             "accepted by one parent is enough",
			objects:          []progressObject{httpRouteForProgress("my-server-gateway-binding", rejected, accepted)},
			wantRoute:        done,
			wantRegistration: pending,
		},
		{
			name:             "route can't be read",
			forbidden:        "httproutes",
			wantRoute:        models.McpProgressItem{State: models.McpProgressUnknown},
			wantRegistration: pending,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo, dyn := newFakeMcpDeploymentRepo(t)
			seedProgress(t, dyn, append([]progressObject{mcpServerForProgress("my-server", true, tt.bindingName)}, tt.objects...)...)
			if tt.forbidden != "" {
				dyn.PrependReactor("get", tt.forbidden, func(k8stesting.Action) (bool, runtime.Object, error) {
					return true, nil, apierrors.NewForbidden(schema.GroupResource{Resource: tt.forbidden}, "x", errors.New("no access"))
				})
			}

			got, err := repo.Progress(context.Background(), nil, progressNS, "my-server")
			require.NoError(t, err)
			require.NotNil(t, got.Gateway)
			assert.Equal(t, tt.wantRoute, got.Gateway.Route)
			assert.Equal(t, tt.wantRegistration, got.Gateway.Registration)
		})
	}
}

func workloadForProgress(gvr schema.GroupVersionResource, kind, name, uid, ownerUID string) progressObject {
	extra := map[string]interface{}{"labels": map[string]interface{}{"mcp-server": "my-server"}}
	if ownerUID != "" {
		extra["ownerReferences"] = []interface{}{map[string]interface{}{"apiVersion": "apps/v1", "kind": "Owner", "name": "owner", "uid": ownerUID}}
	}
	apiVersion := "apps/v1"
	if kind == "Pod" {
		apiVersion = "v1"
	}
	obj := map[string]interface{}{"apiVersion": apiVersion, "kind": kind, "metadata": progressMeta(name, uid, extra)}
	if kind == "Deployment" {
		obj["spec"] = map[string]interface{}{"selector": map[string]interface{}{"matchLabels": map[string]interface{}{"mcp-server": "my-server"}}}
	}
	return progressObject{gvr, obj}
}

func eventForProgress(name, kind, involvedName, involvedUID, eventType, reason, lastTimestamp, eventTime string) progressObject {
	obj := map[string]interface{}{
		"apiVersion":     "v1",
		"kind":           "Event",
		"metadata":       progressMeta(name, name+"-uid", nil),
		"type":           eventType,
		"reason":         reason,
		"message":        reason + " message",
		"involvedObject": map[string]interface{}{"kind": kind, "name": involvedName, "uid": involvedUID},
	}
	if lastTimestamp != "" {
		obj["lastTimestamp"] = lastTimestamp
	}
	if eventTime != "" {
		obj["eventTime"] = eventTime
	}
	return progressObject{eventGVR, obj}
}

func seedWorkload(t *testing.T, dyn *dynamicfake.FakeDynamicClient) {
	t.Helper()
	seedProgress(t, dyn,
		mcpServerForProgress("my-server", false, ""),
		workloadForProgress(deploymentGVR, "Deployment", "my-server", "deploy-uid", "server-uid"),
		workloadForProgress(replicaSetGVR, "ReplicaSet", "my-server-6f4c", "rs-uid", "deploy-uid"),
		workloadForProgress(podGVR, "Pod", "my-server-6f4c-lslnw", "pod-uid", "rs-uid"),
		// Same labels, but owned by something else.
		workloadForProgress(replicaSetGVR, "ReplicaSet", "other-rs", "other-rs-uid", "other-deploy-uid"),
		workloadForProgress(podGVR, "Pod", "other-pod", "other-pod-uid", "other-rs-uid"),
		eventForProgress("e-started", "Pod", "my-server-6f4c-lslnw", "pod-uid", "Normal", "Started", "2026-11-30T14:48:06Z", ""),
		eventForProgress("e-scheduled", "Pod", "my-server-6f4c-lslnw", "pod-uid", "Normal", "Scheduled", "", "2026-11-30T14:48:04.890445Z"),
		eventForProgress("e-created", "ReplicaSet", "my-server-6f4c", "rs-uid", "Normal", "SuccessfulCreate", "2026-11-30T14:48:04Z", ""),
		eventForProgress("e-scaled", "Deployment", "my-server", "deploy-uid", "Normal", "ScalingReplicaSet", "2026-11-30T14:48:03Z", ""),
		eventForProgress("e-other", "Pod", "other-pod", "other-pod-uid", "Warning", "BackOff", "2026-11-30T14:48:05Z", ""),
		eventForProgress("e-server", "MCPServer", "my-server", "server-uid", "Normal", "Valid", "2026-11-30T14:48:04Z", ""),
	)
}

func TestMcpDeploymentProgressEvents(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	seedWorkload(t, dyn)

	got, err := repo.Progress(context.Background(), nil, progressNS, "my-server")
	require.NoError(t, err)

	reasons := make([]string, 0, len(got.Events))
	for _, e := range got.Events {
		reasons = append(reasons, e.Reason)
	}
	assert.True(t, got.EventsReadable)
	// Oldest first, although one timestamp has microseconds and the others don't:
	// 14:48:04.890445Z comes after 14:48:04Z.
	assert.Equal(t, []string{"ScalingReplicaSet", "SuccessfulCreate", "Scheduled", "Started"}, reasons)
	assert.Equal(t, models.McpDeploymentEvent{
		Type:           "Normal",
		Reason:         "Scheduled",
		Message:        "Scheduled message",
		Timestamp:      "2026-11-30T14:48:04.890445Z",
		FirstTimestamp: "2026-11-30T14:48:04.890445Z",
		Kind:           "Pod",
		Name:           "my-server-6f4c-lslnw",
	}, got.Events[2])
	_, err = time.Parse(time.RFC3339, got.CheckedAt)
	assert.NoError(t, err, "the time of the read is reported")
}

// A repeated event is one object: its last time moves and its first time says how long the
// problem has lasted. The two event APIs name those times differently.
func TestEventTimes(t *testing.T) {
	event := func(fields map[string]interface{}) unstructured.Unstructured {
		obj := map[string]interface{}{
			"apiVersion": "v1",
			"kind":       "Event",
			"metadata":   map[string]interface{}{"name": "e", "creationTimestamp": "2026-11-30T14:00:00Z"},
		}
		for k, v := range fields {
			obj[k] = v
		}
		return unstructured.Unstructured{Object: obj}
	}
	tests := []struct {
		name      string
		fields    map[string]interface{}
		wantLast  string
		wantFirst string
	}{
		{
			name:      "older API: first and last timestamps",
			fields:    map[string]interface{}{"firstTimestamp": "2026-11-30T14:48:04Z", "lastTimestamp": "2026-11-30T14:52:10Z"},
			wantLast:  "2026-11-30T14:52:10Z",
			wantFirst: "2026-11-30T14:48:04Z",
		},
		{
			name: "newer API: event time and a series for repeats",
			fields: map[string]interface{}{
				"eventTime": "2026-11-30T14:48:04.890445Z",
				"series":    map[string]interface{}{"count": int64(4), "lastObservedTime": "2026-11-30T14:52:10.120000Z"},
			},
			wantLast:  "2026-11-30T14:52:10.120000Z",
			wantFirst: "2026-11-30T14:48:04.890445Z",
		},
		{
			name:      "newer API: seen once",
			fields:    map[string]interface{}{"eventTime": "2026-11-30T14:48:04.890445Z"},
			wantLast:  "2026-11-30T14:48:04.890445Z",
			wantFirst: "2026-11-30T14:48:04.890445Z",
		},
		{
			name:      "no times: when the event was created",
			wantLast:  "2026-11-30T14:00:00Z",
			wantFirst: "2026-11-30T14:00:00Z",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			lastAt, last, first := eventTimes(event(tt.fields))
			assert.Equal(t, tt.wantLast, last)
			assert.Equal(t, tt.wantFirst, first)
			want, err := time.Parse(time.RFC3339Nano, tt.wantLast)
			require.NoError(t, err)
			assert.True(t, lastAt.Equal(want))
		})
	}
}

// Events are requested per object, so a busy namespace's whole event list isn't downloaded.
func TestMcpDeploymentProgressListsEventsPerObject(t *testing.T) {
	repo, dyn := newFakeMcpDeploymentRepo(t)
	seedWorkload(t, dyn)
	dyn.ClearActions()

	_, err := repo.Progress(context.Background(), nil, progressNS, "my-server")
	require.NoError(t, err)

	var selectors []string
	for _, action := range dyn.Actions() {
		if list, ok := action.(k8stesting.ListAction); ok && action.GetResource() == eventGVR {
			selectors = append(selectors, list.GetListRestrictions().Fields.String())
		}
	}
	assert.Equal(t, []string{
		"involvedObject.uid=deploy-uid",
		"involvedObject.uid=rs-uid",
		"involvedObject.uid=pod-uid",
	}, selectors)
}

func TestMcpDeploymentProgressEventsUnreadable(t *testing.T) {
	for _, resource := range []string{"deployments", "replicasets", "pods", "events"} {
		t.Run(resource, func(t *testing.T) {
			repo, dyn := newFakeMcpDeploymentRepo(t)
			seedWorkload(t, dyn)
			dyn.PrependReactor("*", resource, func(k8stesting.Action) (bool, runtime.Object, error) {
				return true, nil, apierrors.NewForbidden(schema.GroupResource{Resource: resource}, "", errors.New("no access"))
			})

			got, err := repo.Progress(context.Background(), nil, progressNS, "my-server")
			require.NoError(t, err)
			assert.False(t, got.EventsReadable)
			assert.Equal(t, []models.McpDeploymentEvent{}, got.Events)
		})
	}
}
