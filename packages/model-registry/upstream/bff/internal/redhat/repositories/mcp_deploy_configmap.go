package repositories

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
)

const (
	ConfigMapsResource     = "configmaps"
	dashboardResourceLabel = "opendatahub.io/dashboard"
)

// mcpServerUndoTimeout limits the delete of the MCPServer after its ConfigMap could not be created.
const mcpServerUndoTimeout = 15 * time.Second

var configMapGVR = schema.GroupVersionResource{Version: "v1", Resource: ConfigMapsResource}

// ErrMcpDeployConfigMapExists means the name of a ConfigMap that a deploy creates is taken.
var ErrMcpDeployConfigMapExists = errors.New("ConfigMap already exists")

// McpDeployConfigMapKind says which of the ConfigMaps of a deploy one is.
type McpDeployConfigMapKind string

// McpDeployConfigMapError is every error of createMcpDeployConfigMap. It adds no text of its own.
type McpDeployConfigMapError struct {
	Kind  McpDeployConfigMapKind
	Name  string
	Cause error
}

func (e *McpDeployConfigMapError) Error() string { return e.Cause.Error() }

func (e *McpDeployConfigMapError) Unwrap() error { return e.Cause }

// McpServerKeptError is a failed create of a deploy's ConfigMap whose MCPServer could not be deleted.
type McpServerKeptError struct {
	Cause error
}

func (e *McpServerKeptError) Error() string {
	return e.Cause.Error() + " (the MCPServer could not be deleted)"
}

func (e *McpServerKeptError) Unwrap() error { return e.Cause }

// newMcpDeployConfigMap builds a ConfigMap that a deploy creates for its MCPServer.
func newMcpDeployConfigMap(namespace, name string, data map[string]string) *unstructured.Unstructured {
	content := make(map[string]interface{}, len(data))
	for key, value := range data {
		content[key] = value
	}
	return &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": "v1",
		"kind":       "ConfigMap",
		"metadata": map[string]interface{}{
			"name":      name,
			"namespace": namespace,
			"labels":    map[string]interface{}{dashboardResourceLabel: "true"},
		},
		"data": content,
	}}
}

// mcpDeployConfigMapOptions are the per-call choices; the zero value is a ConfigMap that must not exist yet.
type mcpDeployConfigMapOptions struct {
	// kind is passed on in the error.
	kind McpDeployConfigMapKind
	// mayExist makes a ConfigMap of that name already being there a success. It is left as it is.
	mayExist bool
}

// createMcpDeployConfigMap creates configMap owned by server and deletes server again when that fails.
func createMcpDeployConfigMap(
	ctx context.Context,
	dyn dynamic.Interface,
	logger *slog.Logger,
	server, configMap *unstructured.Unstructured,
	options mcpDeployConfigMapOptions,
) error {
	namespace, name := configMap.GetNamespace(), configMap.GetName()
	failed := func(cause error) error {
		return &McpDeployConfigMapError{Kind: options.kind, Name: name, Cause: cause}
	}
	configMap.SetOwnerReferences([]metav1.OwnerReference{{
		APIVersion: mcpServerAPIVersion,
		Kind:       mcpServerKind,
		Name:       server.GetName(),
		UID:        server.GetUID(),
	}})
	_, err := dyn.Resource(configMapGVR).Namespace(namespace).Create(ctx, configMap, metav1.CreateOptions{})
	if err == nil || (options.mayExist && apierrors.IsAlreadyExists(err)) {
		return nil
	}
	createErr := fmt.Errorf("failed to create ConfigMap %q: %w", name, err)
	if apierrors.IsAlreadyExists(err) {
		createErr = fmt.Errorf("%w: %q in namespace %q", ErrMcpDeployConfigMapExists, name, namespace)
	}

	// The request may be over by now, and the server must still go.
	deleteCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), mcpServerUndoTimeout)
	defer cancel()
	uid := server.GetUID()
	deleteErr := dyn.Resource(mcpServerGVR).Namespace(namespace).Delete(deleteCtx, server.GetName(), metav1.DeleteOptions{
		Preconditions: &metav1.Preconditions{UID: &uid},
	})
	// A conflict means the UID did not match, so the server this request made is gone.
	if deleteErr == nil || apierrors.IsNotFound(deleteErr) || apierrors.IsConflict(deleteErr) {
		return failed(createErr)
	}
	if logger != nil {
		logger.Error("failed to delete the MCPServer after its ConfigMap could not be created",
			"name", server.GetName(), "namespace", namespace, "error", deleteErr)
	}
	return failed(&McpServerKeptError{Cause: createErr})
}
