// eslint-disable-next-line no-relative-import-paths/no-relative-import-paths
import {
  McpDeployment,
  McpDeploymentList,
  McpDeploymentCondition,
  McpConditionType,
  McpConditionStatus,
  McpAcceptedReason,
  McpReadyReason,
  MCPServerCR,
  McpAvailableGateway,
  McpGatewayListener,
  McpServerDeployReadiness,
} from '../odh/types/mcpDeploymentTypes';

export const mockMcpCondition = (
  overrides?: Partial<McpDeploymentCondition>,
): McpDeploymentCondition => ({
  type: McpConditionType.READY,
  status: McpConditionStatus.TRUE,
  lastTransitionTime: '2026-03-10T14:31:00Z',
  reason: McpReadyReason.AVAILABLE,
  message: 'The MCP server is ready and serving requests.',
  ...overrides,
});

export const mockMcpAcceptedCondition = (
  overrides?: Partial<McpDeploymentCondition>,
): McpDeploymentCondition => ({
  type: McpConditionType.ACCEPTED,
  status: McpConditionStatus.TRUE,
  lastTransitionTime: '2026-03-10T14:31:00Z',
  reason: McpAcceptedReason.VALID,
  ...overrides,
});

export const mockMcpAvailableCondition = (
  overrides?: Partial<McpDeploymentCondition>,
): McpDeploymentCondition => ({
  type: McpConditionType.AVAILABLE,
  status: McpConditionStatus.TRUE,
  lastTransitionTime: '2026-03-10T14:31:00Z',
  reason: McpReadyReason.AVAILABLE,
  ...overrides,
});

export const mockMcpVerifiedCondition = (
  overrides?: Partial<McpDeploymentCondition>,
): McpDeploymentCondition => ({
  type: McpConditionType.VERIFIED,
  status: McpConditionStatus.TRUE,
  lastTransitionTime: '2026-03-10T14:31:00Z',
  reason: 'Verified',
  ...overrides,
});

export const mockReadyConditions = (): McpDeploymentCondition[] => [
  mockMcpAcceptedCondition({ message: 'Configuration is valid.' }),
  mockMcpAvailableCondition({ message: 'The MCP server is ready and serving requests.' }),
  mockMcpVerifiedCondition(),
];

const mockNotVerifiedCondition = (): McpDeploymentCondition =>
  mockMcpVerifiedCondition({
    status: McpConditionStatus.UNKNOWN,
    reason: 'NotVerified',
    message: 'Handshake has not been attempted',
  });

/** A starting server, as the operator reports it until its instances are healthy. */
export const mockStartingConditions = (): McpDeploymentCondition[] => [
  mockMcpAcceptedCondition({ message: 'Configuration is valid' }),
  mockMcpAvailableCondition({
    status: McpConditionStatus.FALSE,
    reason: McpReadyReason.WORKLOAD_UNAVAILABLE,
    message: 'Waiting for instances to become healthy',
  }),
  mockNotVerifiedCondition(),
];

export const mockCrashLoopingConditions = (): McpDeploymentCondition[] => [
  mockMcpAcceptedCondition({ message: 'Configuration is valid' }),
  mockMcpAvailableCondition({
    status: McpConditionStatus.FALSE,
    reason: McpReadyReason.WORKLOAD_UNAVAILABLE,
    message: 'Container crashing: exit code 1, restarts: 65 (pod: slack-mcp-7c9d8b6f5-x2x4q)',
  }),
  mockNotVerifiedCondition(),
];

/** v1alpha1: one Ready condition in place of Available and Verified. */
export const mockLegacyReadyConditions = (): McpDeploymentCondition[] => [
  mockMcpAcceptedCondition({ message: 'Configuration is valid.' }),
  mockMcpCondition({ type: McpConditionType.READY }),
];

export const mockMcpDeployment = (overrides?: Partial<McpDeployment>): McpDeployment => ({
  name: 'kubernetes-mcp',
  displayName: 'Kubernetes MCP',
  serverName: 'Kubernetes',
  namespace: 'test-project',
  uid: 'test-uid-1234',
  creationTimestamp: '2026-03-10T14:30:00Z',
  image: 'quay.io/mcp-servers/kubernetes:1.0.0',
  port: 8080,
  path: '/sse',
  conditions: mockReadyConditions(),
  address: { url: 'http://kubernetes-mcp.test-project.svc:8080/sse' },
  ...overrides,
});

export const mockMcpServerCR = (overrides?: Partial<MCPServerCR>): MCPServerCR => ({
  apiVersion: 'mcp.x-k8s.io/v1beta1',
  kind: 'MCPServer',
  metadata: { name: 'kubernetes-mcp' },
  spec: {
    source: {
      type: 'containerImage',
      containerImage: { ref: 'ghcr.io/kubernetes/mcp-server:latest' },
    },
    config: { port: 8080, path: '/sse' },
  },
  ...overrides,
});

export const mockMcpDeploymentList = (partial?: Partial<McpDeploymentList>): McpDeploymentList => ({
  items: [mockMcpDeployment()],
  size: 1,
  ...partial,
});

export const mockMcpGatewayListener = (
  overrides?: Partial<McpGatewayListener>,
): McpGatewayListener => ({
  name: 'mcps',
  hostname: '*.mcp.example.com',
  ...overrides,
});

export const mockMcpAvailableGateway = ({
  extensionName = 'mcp-gateway-extension',
  extensionNamespace = 'gateway-system',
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
