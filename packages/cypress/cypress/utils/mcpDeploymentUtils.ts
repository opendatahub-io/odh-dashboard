import type {
  McpDeployment,
  McpDeploymentProgress,
} from '@odh-dashboard/model-registry/types/mcpDeploymentTypes';
import {
  mockAuthRequiredConditions,
  mockConfigInvalidConditions,
  mockCrashLoopingConditions,
  mockHandshakeFailedConditions,
  mockMcpDeployment,
  mockScaledToZeroConditions,
  mockStartingConditions,
} from '@odh-dashboard/model-registry/mocks/mockMcpDeployment';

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
    conditions: mockConfigInvalidConditions('Invalid port configuration.'),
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
    conditions: mockScaledToZeroConditions(),
    address: undefined,
    ...overrides,
  });

export const mockAuthRequiredDeployment = (overrides?: Partial<McpDeployment>): McpDeployment =>
  mockMcpDeployment({
    name: 'auth-required-mcp',
    displayName: 'Auth required MCP',
    serverName: 'Auth required',
    uid: 'uid-8',
    creationTimestamp: '2026-03-18T09:00:00Z',
    image: 'quay.io/mcp-servers/auth-required:1.0.0',
    conditions: mockAuthRequiredConditions(),
    address: { url: 'http://auth-required-mcp.test-project.svc:8080/sse' },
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
    conditions: mockHandshakeFailedConditions(),
    address: { url: 'http://handshake-failed-mcp.test-project.svc:8080/sse' },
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

export const mockMcpDeploymentProgress = (
  overrides?: Partial<McpDeploymentProgress>,
): McpDeploymentProgress => ({
  hasGateway: false,
  eventsReadable: true,
  events: [
    { type: 'Normal', reason: 'SuccessfulCreate', kind: 'ReplicaSet', name: 'my-server-6f4c' },
    { type: 'Normal', reason: 'Scheduled', kind: 'Pod', name: 'my-server-6f4c-lslnw' },
    { type: 'Normal', reason: 'Pulling', kind: 'Pod', name: 'my-server-6f4c-lslnw' },
  ],
  ...overrides,
});
