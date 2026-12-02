package repositories

import (
	"context"
	"fmt"
	"strings"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/client-go/dynamic"
)

type mcpServerOutcome int

const (
	// The create was not sent or was refused: this request has no server to remove.
	mcpServerNotCreated mcpServerOutcome = iota
	// The create failed without an answer, for example by timing out. A server of that name
	// is this request's only if it refers to this request's gateway ConfigMap.
	mcpServerUnconfirmed
	// The create returned the server.
	mcpServerCreated
)

// mcpCreateRollback says what a failed create may have left in the namespace.
type mcpCreateRollback struct {
	namespace            string
	serverName           string
	server               mcpServerOutcome
	gatewayConfigMapName string
}

// McpLeftoverObject is an object a failed create made and could not remove.
type McpLeftoverObject struct {
	Kind      string `json:"kind"`
	Name      string `json:"name"`
	Namespace string `json:"namespace"`
	// Unconfirmed is true when the object may exist but that could not be checked.
	Unconfirmed bool `json:"unconfirmed,omitempty"`
}

func (l McpLeftoverObject) String() string {
	if l.Unconfirmed {
		return fmt.Sprintf("%s %q may have been created in namespace %q", l.Kind, l.Name, l.Namespace)
	}
	return fmt.Sprintf("%s %q was left in namespace %q", l.Kind, l.Name, l.Namespace)
}

// McpCreateLeftoverError is a failed create that could not remove everything it made.
type McpCreateLeftoverError struct {
	Cause     error
	Leftovers []McpLeftoverObject
}

func (e *McpCreateLeftoverError) Error() string {
	parts := []string{e.Cause.Error()}
	for _, l := range e.Leftovers {
		parts = append(parts, l.String())
	}
	return strings.Join(parts, "; ")
}

func (e *McpCreateLeftoverError) Unwrap() error { return e.Cause }

// rollbackCreate removes what a failed create left behind and belongs to that deployment
// alone: its gateway ConfigMap and its MCPServer. What it could not remove comes back in a
// McpCreateLeftoverError.
//
// If an unconfirmed server can't be looked up, the ConfigMap is left in place too, because
// removing it from under a server that does use it would break that server.
//
// Each call gets a time limit of its own. The create's context may be the very thing that
// expired, and a rollback that inherits it would fail at once and remove nothing.
func (r *McpDeploymentRepository) rollbackCreate(dyn dynamic.Interface, made mcpCreateRollback, cause error) error {
	call := func(fn func(ctx context.Context) error) error {
		ctx, cancel := context.WithTimeout(context.Background(), mcpRollbackTimeout)
		defer cancel()
		return fn(ctx)
	}
	var leftovers []McpLeftoverObject
	server := McpLeftoverObject{Kind: mcpServerKind, Name: made.serverName, Namespace: made.namespace}
	configMap := McpLeftoverObject{Kind: "ConfigMap", Name: made.gatewayConfigMapName, Namespace: made.namespace}

	removeServer := made.server == mcpServerCreated
	removeConfigMap := made.gatewayConfigMapName != ""
	if made.server == mcpServerUnconfirmed {
		lookupErr := call(func(ctx context.Context) error {
			found, getErr := dyn.Resource(mcpServerGVR).Namespace(made.namespace).Get(ctx, made.serverName, metav1.GetOptions{})
			if apierrors.IsNotFound(getErr) {
				return nil
			}
			if getErr != nil {
				return getErr
			}
			configRef, _, _ := unstructured.NestedString(found.Object, "spec", "gateway", "configRef")
			removeServer = configRef == made.gatewayConfigMapName
			return nil
		})
		if lookupErr != nil {
			r.logger.Error("failed to check for an MCPServer after MCP deployment creation failed",
				"name", made.serverName, "namespace", made.namespace, "error", lookupErr)
			if removeConfigMap {
				removeConfigMap = false
				leftovers = append(leftovers, configMap)
			}
			server.Unconfirmed = true
			leftovers = append(leftovers, server)
		}
	}

	if removeServer {
		deleteErr := call(func(ctx context.Context) error {
			return dyn.Resource(mcpServerGVR).Namespace(made.namespace).Delete(ctx, made.serverName, metav1.DeleteOptions{})
		})
		if deleteErr != nil && !apierrors.IsNotFound(deleteErr) {
			r.logger.Error("failed to roll back MCPServer after MCP deployment creation failed",
				"name", made.serverName, "namespace", made.namespace, "error", deleteErr)
			leftovers = append(leftovers, server)
			// Its gateway ConfigMap stays as well: the server that is still there uses it.
			if removeConfigMap {
				removeConfigMap = false
				leftovers = append(leftovers, configMap)
			}
		}
	}
	if removeConfigMap {
		deleteErr := call(func(ctx context.Context) error {
			return dyn.Resource(configMapGVR).Namespace(made.namespace).Delete(ctx, made.gatewayConfigMapName, metav1.DeleteOptions{})
		})
		if deleteErr != nil && !apierrors.IsNotFound(deleteErr) {
			r.logger.Error("failed to roll back gateway ConfigMap after MCP deployment creation failed",
				"name", made.gatewayConfigMapName, "namespace", made.namespace, "error", deleteErr)
			leftovers = append(leftovers, configMap)
		}
	}
	if len(leftovers) == 0 {
		return cause
	}
	return &McpCreateLeftoverError{Cause: cause, Leftovers: leftovers}
}
