import {
  type McpDeployment,
  type McpDeploymentCondition,
  type MCPServerCR,
  McpConditionType,
  McpConditionStatus,
  McpVerifiedReason,
  McpAcceptedReason,
  McpReadyReason,
} from '@odh-dashboard/model-registry/types/mcpDeploymentTypes';
import {
  mockCrashLoopingConditions,
  mockLegacyReadyConditions,
  mockMcpAvailableCondition,
  mockMcpVerifiedCondition,
  mockStartingConditions,
} from '@odh-dashboard/model-registry/mocks/mockMcpDeployment';

const acceptedValid = (): McpDeploymentCondition => ({
  type: McpConditionType.ACCEPTED,
  status: McpConditionStatus.TRUE,
  reason: McpAcceptedReason.VALID,
});

const notVerified = (): McpDeploymentCondition =>
  mockMcpVerifiedCondition({ status: McpConditionStatus.UNKNOWN, reason: 'NotVerified' });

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
  conditions: [acceptedValid(), mockMcpAvailableCondition(), mockMcpVerifiedCondition()],
  address: { url: 'http://kubernetes-mcp.test-project.svc:8080/sse' },
  ...overrides,
});

export const mockRunningDeployment = (overrides?: Partial<McpDeployment>): McpDeployment =>
  mockMcpDeployment({
    name: 'kubernetes-mcp',
    displayName: 'Kubernetes MCP',
    serverName: 'Kubernetes',
    uid: 'uid-1',
    yaml: 'config:\n  port: 8080\n  path: /sse\n',
    ...overrides,
  });

export const mockPendingDeployment = (overrides?: Partial<McpDeployment>): McpDeployment =>
  mockMcpDeployment({
    name: 'github-mcp',
    displayName: 'GitHub MCP',
    serverName: 'GitHub',
    uid: 'uid-2',
    creationTimestamp: '2026-03-11T10:00:00Z',
    image: 'quay.io/mcp-servers/github:2.1.0',
    conditions: [],
    address: undefined,
    ...overrides,
  });

export const mockFailedDeployment = (overrides?: Partial<McpDeployment>): McpDeployment =>
  mockMcpDeployment({
    name: 'slack-mcp',
    displayName: undefined,
    serverName: 'Slack',
    uid: 'uid-3',
    creationTimestamp: '2026-03-12T08:00:00Z',
    image: 'quay.io/mcp-servers/slack:1.0.0',
    conditions: mockCrashLoopingConditions(),
    address: undefined,
    ...overrides,
  });

export const mockInitializingDeployment = (overrides?: Partial<McpDeployment>): McpDeployment =>
  mockMcpDeployment({
    name: 'init-mcp',
    displayName: 'Init MCP',
    serverName: 'Init',
    uid: 'uid-4',
    creationTimestamp: '2026-03-13T09:00:00Z',
    image: 'quay.io/mcp-servers/init:1.0.0',
    conditions: mockStartingConditions(),
    address: undefined,
    ...overrides,
  });

export const mockConfigInvalidDeployment = (overrides?: Partial<McpDeployment>): McpDeployment =>
  mockMcpDeployment({
    name: 'invalid-mcp',
    displayName: 'Invalid MCP',
    serverName: 'Invalid',
    uid: 'uid-5',
    creationTimestamp: '2026-03-14T09:00:00Z',
    image: 'quay.io/mcp-servers/invalid:1.0.0',
    conditions: [
      {
        type: McpConditionType.ACCEPTED,
        status: McpConditionStatus.FALSE,
        reason: McpAcceptedReason.INVALID,
        message: 'Invalid port configuration.',
      },
    ],
    address: undefined,
    ...overrides,
  });

export const mockScaledToZeroDeployment = (overrides?: Partial<McpDeployment>): McpDeployment =>
  mockMcpDeployment({
    name: 'scaled-mcp',
    displayName: 'Scaled MCP',
    serverName: 'Scaled',
    uid: 'uid-6',
    creationTimestamp: '2026-03-15T09:00:00Z',
    image: 'quay.io/mcp-servers/scaled:1.0.0',
    conditions: [
      acceptedValid(),
      mockMcpAvailableCondition({ reason: McpReadyReason.SCALED_TO_ZERO }),
      mockMcpVerifiedCondition(),
    ],
    address: undefined,
    ...overrides,
  });

export const mockHandshakePendingDeployment = (overrides?: Partial<McpDeployment>): McpDeployment =>
  mockMcpDeployment({
    name: 'handshake-pending-mcp',
    displayName: 'Handshake pending MCP',
    serverName: 'Handshake pending',
    uid: 'uid-7',
    creationTimestamp: '2026-03-17T09:00:00Z',
    image: 'quay.io/mcp-servers/handshake-pending:1.0.0',
    conditions: [acceptedValid(), mockMcpAvailableCondition(), notVerified()],
    address: { url: 'http://handshake-pending-mcp.test-project.svc:8080/sse' },
    ...overrides,
  });

export const mockHandshakeSkippedDeployment = (overrides?: Partial<McpDeployment>): McpDeployment =>
  mockMcpDeployment({
    name: 'handshake-skipped-mcp',
    displayName: 'Handshake skipped MCP',
    serverName: 'Handshake skipped',
    uid: 'uid-8',
    creationTimestamp: '2026-03-18T09:00:00Z',
    image: 'quay.io/mcp-servers/handshake-skipped:1.0.0',
    conditions: [
      acceptedValid(),
      mockMcpAvailableCondition(),
      mockMcpVerifiedCondition({ reason: McpVerifiedReason.AUTH_SKIPPED }),
    ],
    address: { url: 'http://handshake-skipped-mcp.test-project.svc:8080/sse' },
    ...overrides,
  });

export const mockHandshakeFailedDeployment = (overrides?: Partial<McpDeployment>): McpDeployment =>
  mockMcpDeployment({
    name: 'handshake-failed-mcp',
    displayName: 'Handshake failed MCP',
    serverName: 'Handshake failed',
    uid: 'uid-9',
    creationTimestamp: '2026-03-20T09:00:00Z',
    image: 'quay.io/mcp-servers/handshake-failed:1.0.0',
    conditions: [
      acceptedValid(),
      mockMcpAvailableCondition(),
      mockMcpVerifiedCondition({
        status: McpConditionStatus.FALSE,
        reason: 'EndpointUnavailable',
      }),
    ],
    address: { url: 'http://handshake-failed-mcp.test-project.svc:8080/sse' },
    ...overrides,
  });

/** A v1alpha1 server: one Ready condition in place of Available and Verified. */
export const mockLegacyReadyDeployment = (overrides?: Partial<McpDeployment>): McpDeployment =>
  mockMcpDeployment({
    name: 'legacy-ready-mcp',
    displayName: 'Legacy Ready MCP',
    serverName: 'Legacy Ready',
    uid: 'uid-10',
    creationTimestamp: '2026-03-19T09:00:00Z',
    image: 'quay.io/mcp-servers/legacy-ready:1.0.0',
    conditions: mockLegacyReadyConditions(),
    address: { url: 'http://legacy-ready-mcp.test-project.svc:8080/sse' },
    ...overrides,
  });

export const mockAllDeployments = (): McpDeployment[] => [
  mockRunningDeployment(),
  mockPendingDeployment(),
  mockFailedDeployment(),
  mockInitializingDeployment(),
  mockConfigInvalidDeployment(),
  mockScaledToZeroDeployment(),
];

export const mockDeploymentListResponse = (
  deployments: McpDeployment[] = mockAllDeployments(),
): { data: { items: McpDeployment[]; size: number } } => ({
  data: { items: deployments, size: deployments.length },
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
