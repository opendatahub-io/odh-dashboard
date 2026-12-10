package repositories

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
)

const (
	ConfigMapsResource     = "configmaps"
	dashboardResourceLabel = "opendatahub.io/dashboard"
)

const mcpServerUndoTimeout = 15 * time.Second

var configMapGVR = schema.GroupVersionResource{Version: "v1", Resource: ConfigMapsResource}

var ErrMcpDeployConfigMapExists = errors.New("ConfigMap already exists")

type McpDeployConfigMapKind string

type McpDeployConfigMapError struct {
	Kind  McpDeployConfigMapKind
	Name  string
	Cause error
}

func (e *McpDeployConfigMapError) Error() string { return e.Cause.Error() }

func (e *McpDeployConfigMapError) Unwrap() error { return e.Cause }

type McpServerKeptError struct {
	Cause error
}

func (e *McpServerKeptError) Error() string {
	return e.Cause.Error() + " (the MCPServer could not be deleted)"
}

func (e *McpServerKeptError) Unwrap() error { return e.Cause }

func newMcpDeployConfigMap(namespace, name string, data map[string]string) (*unstructured.Unstructured, error) {
	object, err := runtime.DefaultUnstructuredConverter.ToUnstructured(&corev1.ConfigMap{
		TypeMeta: metav1.TypeMeta{APIVersion: "v1", Kind: "ConfigMap"},
		ObjectMeta: metav1.ObjectMeta{
			Name:      name,
			Namespace: namespace,
			Labels:    map[string]string{dashboardResourceLabel: "true"},
		},
		Data: data,
	})
	if err != nil {
		return nil, fmt.Errorf("failed to convert ConfigMap %q to unstructured: %w", name, err)
	}
	return &unstructured.Unstructured{Object: object}, nil
}

type mcpDeployConfigMapOptions struct {
	kind     McpDeployConfigMapKind
	mayExist bool
	shared   bool
}

// Also deletes server when the ConfigMap cannot be created.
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
	if !options.shared {
		configMap.SetOwnerReferences([]metav1.OwnerReference{{
			APIVersion: mcpServerAPIVersion,
			Kind:       mcpServerKind,
			Name:       server.GetName(),
			UID:        server.GetUID(),
		}})
	}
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
