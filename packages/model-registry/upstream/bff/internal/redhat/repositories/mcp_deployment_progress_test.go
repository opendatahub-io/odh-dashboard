package repositories

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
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

func newProgressTestRepo(t *testing.T) (*McpDeploymentRepository, *dynamicfake.FakeDynamicClient) {
	t.Helper()
	dyn := dynamicfake.NewSimpleDynamicClientWithCustomListKinds(runtime.NewScheme(), map[schema.GroupVersionResource]string{
		mcpServerGVR:  "MCPServerList",
		deploymentGVR: "DeploymentList",
		replicaSetGVR: "ReplicaSetList",
		podGVR:        "PodList",
		eventGVR:      "EventList",
	})
	return NewMcpDeploymentRepository(slog.New(slog.NewTextHandler(io.Discard, nil))), dyn
}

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

func mcpServerForProgress(name string, gateway bool) progressObject {
	obj := map[string]interface{}{
		"apiVersion": mcpServerAPIVersion,
		"kind":       mcpServerKind,
		"metadata":   progressMeta(name, "server-uid", nil),
		"spec":       map[string]interface{}{},
	}
	if gateway {
		obj["spec"] = map[string]interface{}{"gateway": map[string]interface{}{"provider": "kuadrant"}}
	}
	return progressObject{mcpServerGVR, obj}
}

func readActions(dyn *dynamicfake.FakeDynamicClient) []string {
	read := []string{}
	for _, action := range dyn.Actions() {
		read = append(read, action.GetVerb()+" "+action.GetResource().Resource)
	}
	return read
}

func TestMcpDeploymentProgressNotFound(t *testing.T) {
	repo, dyn := newProgressTestRepo(t)
	_, err := repo.progress(context.Background(), dyn, progressNS, "gone", true)
	require.ErrorIs(t, err, ErrMcpDeploymentNotFound)

	for _, args := range [][2]string{{"", "gone"}, {progressNS, ""}} {
		_, err = repo.Progress(context.Background(), nil, args[0], args[1], true)
		require.Error(t, err)
		require.NotErrorIs(t, err, ErrMcpDeploymentNotFound)
	}
}

func TestMcpDeploymentProgressWithoutDetails(t *testing.T) {
	for _, gateway := range []bool{false, true} {
		t.Run(fmt.Sprintf("gateway %t", gateway), func(t *testing.T) {
			repo, dyn := newProgressTestRepo(t)
			seedWorkload(t, dyn, gateway)
			dyn.ClearActions()

			got, err := repo.progress(context.Background(), dyn, progressNS, "my-server", false)
			require.NoError(t, err)
			assert.Equal(t, models.McpDeploymentProgress{HasGateway: gateway, Events: []models.McpDeploymentEvent{}}, got)
			assert.Equal(t, []string{"get mcpservers"}, readActions(dyn))

			_, err = repo.progress(context.Background(), dyn, progressNS, "gone", false)
			require.ErrorIs(t, err, ErrMcpDeploymentNotFound)
		})
	}
}

func TestMcpDeploymentProgressWithoutGatewayOrWorkload(t *testing.T) {
	repo, dyn := newProgressTestRepo(t)
	seedProgress(t, dyn, mcpServerForProgress("my-server", false))

	got, err := repo.progress(context.Background(), dyn, progressNS, "my-server", true)
	require.NoError(t, err)
	assert.False(t, got.HasGateway)
	assert.True(t, got.EventsReadable, "no workload yet is not a failed read")
	assert.Equal(t, []models.McpDeploymentEvent{}, got.Events)
}

func TestMcpDeploymentProgressGatewayReadsOnlyTheSpec(t *testing.T) {
	repo, dyn := newProgressTestRepo(t)
	seedProgress(t, dyn, mcpServerForProgress("my-server", true))
	dyn.ClearActions()

	got, err := repo.progress(context.Background(), dyn, progressNS, "my-server", true)
	require.NoError(t, err)
	assert.True(t, got.HasGateway)
	assert.Equal(t, []string{"get mcpservers", "get deployments"}, readActions(dyn))
}

func workloadForProgress(gvr schema.GroupVersionResource, kind, name, uid, ownerUID string) progressObject {
	extra := map[string]interface{}{"labels": map[string]interface{}{"mcp-server": "my-server"}}
	if ownerUID != "" {
		extra["ownerReferences"] = []interface{}{map[string]interface{}{"apiVersion": "apps/v1", "kind": "Owner", "name": "owner", "uid": ownerUID, "controller": true}}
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

func seedWorkload(t *testing.T, dyn *dynamicfake.FakeDynamicClient, gateway bool) {
	t.Helper()
	seedProgress(t, dyn,
		mcpServerForProgress("my-server", gateway),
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
	repo, dyn := newProgressTestRepo(t)
	seedWorkload(t, dyn, false)

	got, err := repo.progress(context.Background(), dyn, progressNS, "my-server", true)
	require.NoError(t, err)

	reasons := make([]string, 0, len(got.Events))
	for _, e := range got.Events {
		reasons = append(reasons, e.Reason)
	}
	assert.True(t, got.EventsReadable)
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
}

func TestMcpDeploymentProgressSkipsDeploymentNotOwnedByTheServer(t *testing.T) {
	repo, dyn := newProgressTestRepo(t)
	seedProgress(t, dyn,
		mcpServerForProgress("my-server", false),
		workloadForProgress(deploymentGVR, "Deployment", "my-server", "deploy-uid", "someone-else-uid"),
		workloadForProgress(podGVR, "Pod", "my-server-abc", "pod-uid", "deploy-uid"),
		eventForProgress("e-scaled", "Deployment", "my-server", "deploy-uid", "Normal", "ScalingReplicaSet", "2026-11-30T14:48:03Z", ""),
		eventForProgress("e-started", "Pod", "my-server-abc", "pod-uid", "Normal", "Started", "2026-11-30T14:48:06Z", ""),
	)
	dyn.ClearActions()

	got, err := repo.progress(context.Background(), dyn, progressNS, "my-server", true)
	require.NoError(t, err)
	assert.True(t, got.EventsReadable)
	assert.Equal(t, []models.McpDeploymentEvent{}, got.Events)
	assert.Equal(t, []string{"get mcpservers", "get deployments"}, readActions(dyn))
}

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

func TestMcpDeploymentProgressListsEventsPerObject(t *testing.T) {
	repo, dyn := newProgressTestRepo(t)
	seedWorkload(t, dyn, false)
	dyn.ClearActions()

	_, err := repo.progress(context.Background(), dyn, progressNS, "my-server", true)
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
			_, dyn := newProgressTestRepo(t)
			var logs bytes.Buffer
			repo := NewMcpDeploymentRepository(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
			seedWorkload(t, dyn, false)
			dyn.PrependReactor("*", resource, func(k8stesting.Action) (bool, runtime.Object, error) {
				return true, nil, apierrors.NewForbidden(schema.GroupResource{Resource: resource}, "", errors.New("no access"))
			})

			got, err := repo.progress(context.Background(), dyn, progressNS, "my-server", true)
			require.NoError(t, err)
			assert.False(t, got.EventsReadable)
			assert.Equal(t, []models.McpDeploymentEvent{}, got.Events)
			assert.Contains(t, logs.String(), "level=DEBUG")
			assert.NotContains(t, logs.String(), "level=WARN")
		})
	}
}

func TestMcpDeploymentProgressEventsReadFailureIsLogged(t *testing.T) {
	_, dyn := newProgressTestRepo(t)
	var logs bytes.Buffer
	repo := NewMcpDeploymentRepository(slog.New(slog.NewTextHandler(&logs, nil)))
	seedWorkload(t, dyn, false)
	dyn.PrependReactor("list", "events", func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, errors.New("etcd timeout")
	})

	got, err := repo.progress(context.Background(), dyn, progressNS, "my-server", true)
	require.NoError(t, err)
	assert.False(t, got.EventsReadable)
	assert.Contains(t, logs.String(), "level=WARN")
}
