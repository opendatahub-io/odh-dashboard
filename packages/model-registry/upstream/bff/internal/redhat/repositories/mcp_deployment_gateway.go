package repositories

import (
	"strings"

	"github.com/kubeflow/hub/ui/bff/internal/models"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

const (
	// The kuadrant provider of the MCP lifecycle operator reads these keys from the
	// ConfigMap named by spec.gateway.configRef.
	mcpGatewayProvider              = "kuadrant"
	mcpGatewayExtensionNameKey      = "extension-name"
	mcpGatewayExtensionNamespaceKey = "extension-namespace"
	mcpGatewaySectionNameKey        = "section-name"
	mcpGatewayConfigMapInfix        = "-gateway-"
)

// McpGatewayConfigMapKind is the ConfigMap that holds the gateway configuration of an MCP server.
const McpGatewayConfigMapKind McpDeployConfigMapKind = "gateway"

// mcpGatewayConfigMapName returns "<server>-gateway-<suffix>", shortening the server name
// so the result stays a valid object name.
func mcpGatewayConfigMapName(serverName, suffix string) string {
	maxPrefix := maxK8sNameLength - len(mcpGatewayConfigMapInfix) - len(suffix)
	if len(serverName) > maxPrefix {
		serverName = strings.TrimRight(serverName[:maxPrefix], "-")
	}
	return serverName + mcpGatewayConfigMapInfix + suffix
}

func buildMcpGatewayConfigMap(namespace, name string, ref models.McpDeploymentGatewayRef) (*unstructured.Unstructured, error) {
	return newMcpDeployConfigMap(namespace, name, map[string]string{
		mcpGatewayExtensionNameKey:      ref.ExtensionName,
		mcpGatewayExtensionNamespaceKey: ref.ExtensionNamespace,
		mcpGatewaySectionNameKey:        ref.Listener,
	})
}
