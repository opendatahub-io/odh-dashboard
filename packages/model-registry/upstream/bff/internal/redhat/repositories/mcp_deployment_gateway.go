package repositories

import (
	"strings"

	"github.com/kubeflow/hub/ui/bff/internal/models"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

const (
	// Keys the operator's kuadrant provider reads from the ConfigMap named by spec.gateway.configRef.
	mcpGatewayProvider              = "kuadrant"
	mcpGatewayExtensionNameKey      = "extension-name"
	mcpGatewayExtensionNamespaceKey = "extension-namespace"
	mcpGatewaySectionNameKey        = "section-name"
	mcpGatewayConfigMapInfix        = "-gateway-"
)

const McpGatewayConfigMapKind McpDeployConfigMapKind = "gateway"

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
