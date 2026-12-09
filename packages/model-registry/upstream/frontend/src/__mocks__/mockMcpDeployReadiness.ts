// eslint-disable-next-line no-relative-import-paths/no-relative-import-paths
import {
  McpAvailableGateway,
  McpDeployReadinessReason,
  McpGatewayListener,
  McpServerDeployReadiness,
} from '../odh/types/mcpDeploymentTypes';

export const mockMcpGatewayListener = (
  overrides?: Partial<McpGatewayListener>,
): McpGatewayListener => ({
  name: 'mcps',
  hostname: '*.mcp.example.com',
  ...overrides,
});

export const mockMcpAvailableGateway = ({
  extensionName = 'mcp-gateway-extension',
  extensionNamespace = 'mcp-system',
  gatewayName = 'mcp-gateway',
  gatewayNamespace = 'gateway-system',
  listeners = [mockMcpGatewayListener()],
}: {
  extensionName?: string;
  extensionNamespace?: string;
  gatewayName?: string;
  gatewayNamespace?: string;
  listeners?: McpGatewayListener[];
} = {}): McpAvailableGateway => ({
  extensionName,
  extensionNamespace,
  gateway: { name: gatewayName, namespace: gatewayNamespace, listeners },
});

// Defaults to an image that needs no MCP gateway.
export const mockMcpDeployReadiness = (
  overrides?: Partial<McpServerDeployReadiness>,
): McpServerDeployReadiness => ({
  gatewayRequired: false,
  deployable: true,
  ...overrides,
});

export const mockMcpGatedDeployReadiness = (
  gateways: McpAvailableGateway[] = [mockMcpAvailableGateway()],
): McpServerDeployReadiness => ({
  gatewayRequired: true,
  deployable: true,
  gateways,
});

export const mockMcpNoGatewayDeployReadiness = (): McpServerDeployReadiness => ({
  gatewayRequired: true,
  deployable: false,
  reason: McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
});
