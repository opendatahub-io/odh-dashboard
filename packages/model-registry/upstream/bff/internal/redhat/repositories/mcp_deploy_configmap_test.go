package repositories

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/dynamic"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	k8stesting "k8s.io/client-go/testing"
)

const testMcpServerUID = types.UID("0f8e6f3a-1111-2222-3333-444455556666")

func newFakeMcpDynamicClient() *dynamicfake.FakeDynamicClient {
	dyn := dynamicfake.NewSimpleDynamicClientWithCustomListKinds(runtime.NewScheme(), map[schema.GroupVersionResource]string{
		mcpServerGVR: "MCPServerList",
		configMapGVR: "ConfigMapList",
	})
	dyn.PrependReactor("create", mcpServerGVR.Resource, func(action k8stesting.Action) (bool, runtime.Object, error) {
		if create, ok := action.(k8stesting.CreateActionImpl); ok {
			create.GetObject().(*unstructured.Unstructured).SetUID(testMcpServerUID)
		}
		return false, nil, nil
	})
	return dyn
}

func clientActions(dyn *dynamicfake.FakeDynamicClient) []string {
	var out []string
	for _, a := range dyn.Actions() {
		entry := a.GetVerb() + " " + a.GetResource().Resource
		if create, ok := a.(k8stesting.CreateActionImpl); ok && len(create.CreateOptions.DryRun) > 0 {
			entry += " (dry run)"
		}
		out = append(out, entry)
	}
	return out
}

func failCall(dyn *dynamicfake.FakeDynamicClient, verb string, gvr schema.GroupVersionResource, err error) {
	dyn.PrependReactor(verb, gvr.Resource, func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, err
	})
}

func createTestMcpServer(t *testing.T, dyn *dynamicfake.FakeDynamicClient) *unstructured.Unstructured {
	t.Helper()
	server := &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": mcpServerAPIVersion,
		"kind":       mcpServerKind,
		"metadata":   map[string]interface{}{"name": "weather", "namespace": "team-ns"},
	}}
	created, err := dyn.Resource(mcpServerGVR).Namespace("team-ns").Create(context.Background(), server, metav1.CreateOptions{})
	require.NoError(t, err)
	dyn.ClearActions()
	return created
}

// The fake client ignores the context; this one refuses calls on a finished one.
type contextAwareClient struct {
	dynamic.Interface
	deleteContexts []context.Context
}

func (c *contextAwareClient) Resource(gvr schema.GroupVersionResource) dynamic.NamespaceableResourceInterface {
	resource := c.Interface.Resource(gvr)
	return contextAwareResource{ResourceInterface: resource, namespaced: resource.Namespace, client: c}
}

type contextAwareResource struct {
	dynamic.ResourceInterface
	namespaced func(string) dynamic.ResourceInterface
	client     *contextAwareClient
}

func (r contextAwareResource) Namespace(namespace string) dynamic.ResourceInterface {
	return contextAwareResource{ResourceInterface: r.namespaced(namespace), client: r.client}
}

func (r contextAwareResource) Create(ctx context.Context, obj *unstructured.Unstructured, options metav1.CreateOptions, subresources ...string) (*unstructured.Unstructured, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return r.ResourceInterface.Create(ctx, obj, options, subresources...)
}

func (r contextAwareResource) Delete(ctx context.Context, name string, options metav1.DeleteOptions, subresources ...string) error {
	r.client.deleteContexts = append(r.client.deleteContexts, ctx)
	if err := ctx.Err(); err != nil {
		return err
	}
	return r.ResourceInterface.Delete(ctx, name, options, subresources...)
}

const testConfigMapKind McpDeployConfigMapKind = "settings"

func testMcpDeployConfigMap(t *testing.T) *unstructured.Unstructured {
	t.Helper()
	configMap, err := newMcpDeployConfigMap("team-ns", "weather-settings", map[string]string{"units": "metric"})
	require.NoError(t, err)
	return configMap
}

func TestNewMcpDeployConfigMap(t *testing.T) {
	assert.Equal(t, map[string]interface{}{
		"apiVersion": "v1",
		"kind":       "ConfigMap",
		"metadata": map[string]interface{}{
			"name":      "weather-settings",
			"namespace": "team-ns",
			"labels":    map[string]interface{}{"opendatahub.io/dashboard": "true"},
		},
		"data": map[string]interface{}{"units": "metric"},
	}, testMcpDeployConfigMap(t).Object)
}

func TestCreateMcpDeployConfigMap(t *testing.T) {
	dyn := newFakeMcpDynamicClient()
	server := createTestMcpServer(t, dyn)

	err := createMcpDeployConfigMap(context.Background(), dyn, slog.New(slog.DiscardHandler), server, testMcpDeployConfigMap(t), mcpDeployConfigMapOptions{})
	require.NoError(t, err)
	assert.Equal(t, []string{"create configmaps"}, clientActions(dyn))

	owner := []metav1.OwnerReference{{APIVersion: mcpServerAPIVersion, Kind: mcpServerKind, Name: "weather", UID: testMcpServerUID}}
	sent := dyn.Actions()[0].(k8stesting.CreateActionImpl).GetObject().(*unstructured.Unstructured)
	assert.Equal(t, owner, sent.GetOwnerReferences(), "the create of the ConfigMap carries the owner")

	configMap, err := dyn.Resource(configMapGVR).Namespace("team-ns").Get(context.Background(), "weather-settings", metav1.GetOptions{})
	require.NoError(t, err)
	data, _, err := unstructured.NestedStringMap(configMap.Object, "data")
	require.NoError(t, err)
	assert.Equal(t, map[string]string{"units": "metric"}, data)
	assert.Equal(t, map[string]string{"opendatahub.io/dashboard": "true"}, configMap.GetLabels())
	assert.Equal(t, owner, configMap.GetOwnerReferences())
}

func TestCreateMcpDeployConfigMapShared(t *testing.T) {
	dyn := newFakeMcpDynamicClient()
	server := createTestMcpServer(t, dyn)

	err := createMcpDeployConfigMap(context.Background(), dyn, nil, server, testMcpDeployConfigMap(t), mcpDeployConfigMapOptions{shared: true})
	require.NoError(t, err)
	assert.Equal(t, []string{"create configmaps"}, clientActions(dyn))

	sent := dyn.Actions()[0].(k8stesting.CreateActionImpl).GetObject().(*unstructured.Unstructured)
	_, found, err := unstructured.NestedFieldNoCopy(sent.Object, "metadata", "ownerReferences")
	require.NoError(t, err)
	assert.False(t, found, "the create of the ConfigMap carries no ownerReferences")
}

func TestCreateMcpDeployConfigMapSharedFailureDeletesTheServer(t *testing.T) {
	dyn := newFakeMcpDynamicClient()
	server := createTestMcpServer(t, dyn)
	failCall(dyn, "create", configMapGVR, errors.New("connection reset"))

	err := createMcpDeployConfigMap(context.Background(), dyn, nil, server, testMcpDeployConfigMap(t), mcpDeployConfigMapOptions{shared: true})
	require.Error(t, err)
	assert.Equal(t, []string{"create configmaps", "delete mcpservers"}, clientActions(dyn))
	_, getErr := dyn.Tracker().Get(mcpServerGVR, "team-ns", "weather")
	assert.True(t, apierrors.IsNotFound(getErr), "MCPServer afterwards: %v", getErr)
}

func TestCreateMcpDeployConfigMapThatMayExist(t *testing.T) {
	tests := []struct {
		name  string
		setup func(dyn *dynamicfake.FakeDynamicClient)
	}{
		{name: "the name is taken", setup: func(*dynamicfake.FakeDynamicClient) {}},
		{
			name: "the name is taken and the MCPServer could not be deleted: no delete is tried",
			setup: func(dyn *dynamicfake.FakeDynamicClient) {
				failCall(dyn, "delete", mcpServerGVR, errors.New("connection reset"))
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dyn := newFakeMcpDynamicClient()
			server := createTestMcpServer(t, dyn)
			existing, err := newMcpDeployConfigMap("team-ns", "weather-settings", map[string]string{"units": "imperial"})
			require.NoError(t, err)
			require.NoError(t, dyn.Tracker().Create(configMapGVR, existing.DeepCopy(), "team-ns"))
			tt.setup(dyn)

			err = createMcpDeployConfigMap(context.Background(), dyn, nil, server, testMcpDeployConfigMap(t), mcpDeployConfigMapOptions{mayExist: true})
			require.NoError(t, err)
			assert.Equal(t, []string{"create configmaps"}, clientActions(dyn), "no read, update or delete")

			after, err := dyn.Tracker().Get(configMapGVR, "team-ns", "weather-settings")
			require.NoError(t, err)
			assert.Equal(t, existing, after, "the ConfigMap that was there is left as it was")
			_, err = dyn.Tracker().Get(mcpServerGVR, "team-ns", "weather")
			assert.NoError(t, err, "the MCPServer stays")
		})
	}
}

func TestCreateMcpDeployConfigMapThatMayExistIsCreated(t *testing.T) {
	dyn := newFakeMcpDynamicClient()
	server := createTestMcpServer(t, dyn)

	err := createMcpDeployConfigMap(context.Background(), dyn, nil, server, testMcpDeployConfigMap(t), mcpDeployConfigMapOptions{mayExist: true})
	require.NoError(t, err)
	assert.Equal(t, []string{"create configmaps"}, clientActions(dyn))

	configMap, err := dyn.Resource(configMapGVR).Namespace("team-ns").Get(context.Background(), "weather-settings", metav1.GetOptions{})
	require.NoError(t, err)
	assert.Equal(t, []metav1.OwnerReference{{APIVersion: mcpServerAPIVersion, Kind: mcpServerKind, Name: "weather", UID: testMcpServerUID}}, configMap.GetOwnerReferences())
}

func TestMcpDeployConfigMapError(t *testing.T) {
	refused := apierrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, "weather-settings", errors.New("exceeded quota"))
	nameTaken := fmt.Errorf("%w: %q in namespace %q", ErrMcpDeployConfigMapExists, "weather-settings", "team-ns")
	tests := []struct {
		name           string
		cause          error
		wantForbid     bool
		wantNameTaken  bool
		wantServerKept bool
	}{
		{name: "refused", cause: fmt.Errorf("failed to create ConfigMap: %w", refused), wantForbid: true},
		{name: "name taken", cause: nameTaken, wantNameTaken: true},
		{name: "refused and the MCPServer was kept", cause: &McpServerKeptError{Cause: refused}, wantForbid: true, wantServerKept: true},
		{name: "name taken and the MCPServer was kept", cause: &McpServerKeptError{Cause: nameTaken}, wantNameTaken: true, wantServerKept: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var err error = &McpDeployConfigMapError{Kind: testConfigMapKind, Name: "weather-settings", Cause: tt.cause}

			assert.Equal(t, tt.cause.Error(), err.Error(), "no text is added")
			assert.Equal(t, tt.wantForbid, apierrors.IsForbidden(err))
			assert.Equal(t, tt.wantNameTaken, errors.Is(err, ErrMcpDeployConfigMapExists))
			var kept *McpServerKeptError
			assert.Equal(t, tt.wantServerKept, errors.As(err, &kept))
		})
	}
}

func TestCreateMcpDeployConfigMapDeletesTheServerAfterTheRequestIsOver(t *testing.T) {
	tests := []struct {
		name    string
		ctx     func() (context.Context, context.CancelFunc)
		wantErr error
	}{
		{
			name: "the request was cancelled",
			ctx: func() (context.Context, context.CancelFunc) {
				ctx, cancel := context.WithCancel(context.Background())
				cancel()
				return ctx, cancel
			},
			wantErr: context.Canceled,
		},
		{
			name: "the deadline of the request has passed",
			ctx: func() (context.Context, context.CancelFunc) {
				return context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
			},
			wantErr: context.DeadlineExceeded,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fake := newFakeMcpDynamicClient()
			server := createTestMcpServer(t, fake)
			dyn := &contextAwareClient{Interface: fake}
			ctx, cancel := tt.ctx()
			defer cancel()

			err := createMcpDeployConfigMap(ctx, dyn, nil, server, testMcpDeployConfigMap(t), mcpDeployConfigMapOptions{})
			require.ErrorIs(t, err, tt.wantErr)
			var kept *McpServerKeptError
			assert.False(t, errors.As(err, &kept), "%v", err)

			assert.Equal(t, []string{"delete mcpservers"}, clientActions(fake))
			_, getErr := fake.Tracker().Get(mcpServerGVR, "team-ns", "weather")
			assert.True(t, apierrors.IsNotFound(getErr), "MCPServer afterwards: %v", getErr)
		})
	}
}

func TestCreateMcpDeployConfigMapDeleteHasItsOwnTimeLimit(t *testing.T) {
	type contextKey struct{}
	fake := newFakeMcpDynamicClient()
	server := createTestMcpServer(t, fake)
	failCall(fake, "create", configMapGVR, errors.New("connection reset"))
	dyn := &contextAwareClient{Interface: fake}
	ctx := context.WithValue(context.Background(), contextKey{}, "request value")

	before := time.Now()
	err := createMcpDeployConfigMap(ctx, dyn, nil, server, testMcpDeployConfigMap(t), mcpDeployConfigMapOptions{})
	after := time.Now()
	require.Error(t, err)

	require.Len(t, dyn.deleteContexts, 1)
	deleteCtx := dyn.deleteContexts[0]
	assert.Equal(t, "request value", deleteCtx.Value(contextKey{}))
	deadline, ok := deleteCtx.Deadline()
	require.True(t, ok, "the request's context has no deadline, the delete's has")
	assert.False(t, deadline.Before(before.Add(mcpServerUndoTimeout)), "deadline %v", deadline)
	assert.False(t, deadline.After(after.Add(mcpServerUndoTimeout)), "deadline %v", deadline)
	assert.ErrorIs(t, deleteCtx.Err(), context.Canceled, "the delete's context is released afterwards")
	assert.NoError(t, ctx.Err())
}

func TestCreateMcpDeployConfigMapFailures(t *testing.T) {
	quota := apierrors.NewForbidden(schema.GroupResource{Resource: "configmaps"}, "", errors.New("exceeded quota"))
	others := func(t *testing.T, dyn *dynamicfake.FakeDynamicClient) {
		require.NoError(t, dyn.Tracker().Create(configMapGVR, testMcpDeployConfigMap(t), "team-ns"))
	}

	tests := []struct {
		name           string
		setup          func(t *testing.T, dyn *dynamicfake.FakeDynamicClient)
		wantErr        string
		wantForbid     bool
		wantNameTaken  bool
		wantServerKept bool
		wantServer     bool
		wantConfigMap  bool
	}{
		{
			name: "ConfigMap refused: the MCPServer is deleted and the ConfigMap error is returned",
			setup: func(_ *testing.T, dyn *dynamicfake.FakeDynamicClient) {
				failCall(dyn, "create", configMapGVR, quota)
			},
			wantErr:    `failed to create ConfigMap "weather-settings"`,
			wantForbid: true,
		},
		{
			name: "ConfigMap create gets no answer: the MCPServer is deleted",
			setup: func(_ *testing.T, dyn *dynamicfake.FakeDynamicClient) {
				failCall(dyn, "create", configMapGVR, errors.New("connection reset"))
			},
			wantErr: `failed to create ConfigMap "weather-settings": connection reset`,
		},
		{
			name:          "ConfigMap name taken: the MCPServer is deleted and someone else's ConfigMap is left alone",
			setup:         others,
			wantNameTaken: true,
			wantConfigMap: true,
		},
		{
			name: "ConfigMap refused and the MCPServer can't be deleted: the server stays and the error says so",
			setup: func(_ *testing.T, dyn *dynamicfake.FakeDynamicClient) {
				failCall(dyn, "create", configMapGVR, quota)
				failCall(dyn, "delete", mcpServerGVR, apierrors.NewForbidden(schema.GroupResource{Resource: "mcpservers"}, "weather", errors.New("denied")))
			},
			wantErr:        `failed to create ConfigMap "weather-settings"`,
			wantForbid:     true,
			wantServerKept: true,
			wantServer:     true,
		},
		{
			name: "ConfigMap name taken and the MCPServer can't be deleted: still a taken name",
			setup: func(t *testing.T, dyn *dynamicfake.FakeDynamicClient) {
				others(t, dyn)
				failCall(dyn, "delete", mcpServerGVR, errors.New("connection reset"))
			},
			wantNameTaken:  true,
			wantServerKept: true,
			wantServer:     true,
			wantConfigMap:  true,
		},
		{
			name: "ConfigMap refused and the MCPServer is already gone: only the ConfigMap error is returned",
			setup: func(_ *testing.T, dyn *dynamicfake.FakeDynamicClient) {
				dyn.PrependReactor("create", configMapGVR.Resource, func(k8stesting.Action) (bool, runtime.Object, error) {
					if err := dyn.Tracker().Delete(mcpServerGVR, "team-ns", "weather"); err != nil {
						return true, nil, err
					}
					return true, nil, quota
				})
			},
			wantForbid: true,
		},
		{
			// The fake client does not compare UIDs, so the API server's answer is given here.
			name: "ConfigMap refused and the server of that name has another UID: it is not this request's, so only the ConfigMap error is returned",
			setup: func(_ *testing.T, dyn *dynamicfake.FakeDynamicClient) {
				failCall(dyn, "create", configMapGVR, quota)
				failCall(dyn, "delete", mcpServerGVR, apierrors.NewConflict(schema.GroupResource{Resource: "mcpservers"}, "weather", errors.New("the UID in the precondition does not match")))
			},
			wantForbid: true,
			wantServer: true,
		},
	}

	for _, tt := range tests {
		for _, mayExist := range []bool{false, true} {
			if mayExist && tt.wantNameTaken {
				continue
			}
			name := tt.name
			if mayExist {
				name += " (the ConfigMap may exist)"
			}
			t.Run(name, func(t *testing.T) {
				dyn := newFakeMcpDynamicClient()
				server := createTestMcpServer(t, dyn)
				tt.setup(t, dyn)

				err := createMcpDeployConfigMap(context.Background(), dyn, nil, server, testMcpDeployConfigMap(t), mcpDeployConfigMapOptions{kind: testConfigMapKind, mayExist: mayExist})
				require.Error(t, err)
				var failed *McpDeployConfigMapError
				require.ErrorAs(t, err, &failed)
				assert.Equal(t, testConfigMapKind, failed.Kind)
				assert.Equal(t, "weather-settings", failed.Name)
				assert.Equal(t, tt.wantForbid, apierrors.IsForbidden(err), "a refusal keeps the Kubernetes status: %v", err)
				assert.Equal(t, tt.wantNameTaken, errors.Is(err, ErrMcpDeployConfigMapExists), "%v", err)
				if tt.wantErr != "" {
					assert.Contains(t, err.Error(), tt.wantErr)
				}
				var kept *McpServerKeptError
				assert.Equal(t, tt.wantServerKept, errors.As(err, &kept), "%v", err)

				require.Equal(t, []string{"create configmaps", "delete mcpservers"}, clientActions(dyn))
				del := dyn.Actions()[1].(k8stesting.DeleteActionImpl)
				assert.Equal(t, "weather", del.GetName())
				if assert.NotNil(t, del.DeleteOptions.Preconditions) && assert.NotNil(t, del.DeleteOptions.Preconditions.UID) {
					assert.Equal(t, testMcpServerUID, *del.DeleteOptions.Preconditions.UID)
				}

				_, getErr := dyn.Tracker().Get(mcpServerGVR, "team-ns", "weather")
				assert.Equal(t, tt.wantServer, getErr == nil, "MCPServer afterwards: %v", getErr)
				configMap, getErr := dyn.Resource(configMapGVR).Namespace("team-ns").Get(context.Background(), "weather-settings", metav1.GetOptions{})
				if !tt.wantConfigMap {
					assert.True(t, apierrors.IsNotFound(getErr), "ConfigMap afterwards: %v", getErr)
					return
				}
				require.NoError(t, getErr)
				assert.Empty(t, configMap.GetOwnerReferences(), "someone else's ConfigMap is left as it was")
			})
		}
	}
}
