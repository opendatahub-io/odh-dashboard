// eslint-disable-next-line no-relative-import-paths/no-relative-import-paths
import {
  McpDeployment,
  McpDeploymentList,
  McpDeploymentCondition,
  McpConditionType,
  McpConditionStatus,
  McpAcceptedReason,
  McpAvailableReason,
  McpVerifiedReason,
  MCPServerCR,
  McpDeployPrerequisitesStatus,
  McpPrerequisiteState,
  McpAccessState,
} from '../odh/types/mcpDeploymentTypes';

export const mockMcpAcceptedCondition = (
  overrides?: Partial<McpDeploymentCondition>,
): McpDeploymentCondition => ({
  type: McpConditionType.ACCEPTED,
  status: McpConditionStatus.TRUE,
  lastTransitionTime: '2026-03-10T14:31:00Z',
  reason: McpAcceptedReason.VALID,
  message: 'Configuration is valid',
  ...overrides,
});

export const mockMcpAvailableCondition = (
  overrides?: Partial<McpDeploymentCondition>,
): McpDeploymentCondition => ({
  type: McpConditionType.AVAILABLE,
  status: McpConditionStatus.TRUE,
  lastTransitionTime: '2026-03-10T14:31:00Z',
  reason: McpAvailableReason.AVAILABLE,
  ...overrides,
});

export const mockMcpUnavailableCondition = (
  overrides?: Partial<McpDeploymentCondition>,
): McpDeploymentCondition =>
  mockMcpAvailableCondition({
    status: McpConditionStatus.FALSE,
    reason: McpAvailableReason.WORKLOAD_UNAVAILABLE,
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

export const mockMcpNotVerifiedCondition = (): McpDeploymentCondition =>
  mockMcpVerifiedCondition({
    status: McpConditionStatus.UNKNOWN,
    reason: 'NotVerified',
    message: 'Handshake has not been attempted',
  });

export const mockReadyConditions = (): McpDeploymentCondition[] => [
  mockMcpAcceptedCondition(),
  mockMcpAvailableCondition({ message: 'MCP server is ready (1 of 1 instances healthy)' }),
  mockMcpVerifiedCondition(),
];

export const mockStartingConditions = (): McpDeploymentCondition[] => [
  mockMcpAcceptedCondition(),
  mockMcpUnavailableCondition({ message: 'Waiting for instances to become healthy' }),
  mockMcpNotVerifiedCondition(),
];

export const mockCrashLoopingConditions = (): McpDeploymentCondition[] => [
  mockMcpAcceptedCondition(),
  mockMcpUnavailableCondition({
    message: 'Container crashing: exit code 1, restarts: 65 (pod: slack-mcp-7c9d8b6f5-x2x4q)',
  }),
  mockMcpNotVerifiedCondition(),
];

export const mockConfigInvalidConditions = (message?: string): McpDeploymentCondition[] => [
  mockMcpAcceptedCondition({
    status: McpConditionStatus.FALSE,
    reason: McpAcceptedReason.INVALID,
    message,
  }),
  mockMcpUnavailableCondition({ reason: McpAvailableReason.CONFIGURATION_INVALID }),
  mockMcpNotVerifiedCondition(),
];

export const mockScaledToZeroConditions = (message?: string): McpDeploymentCondition[] => [
  mockMcpAcceptedCondition(),
  mockMcpAvailableCondition({ reason: McpAvailableReason.SCALED_TO_ZERO, message }),
  mockMcpNotVerifiedCondition(),
];

export const mockGatewayNotRegisteredConditions = (
  verified = mockMcpVerifiedCondition(),
  message = 'MCPGatewayExtension "mcp-gateway-extension" not found in namespace "test-project"',
): McpDeploymentCondition[] => [
  mockMcpAcceptedCondition(),
  mockMcpUnavailableCondition({ reason: McpAvailableReason.GATEWAY_NOT_REGISTERED, message }),
  verified,
];

export const mockGatewayStartingConditions = (): McpDeploymentCondition[] =>
  mockGatewayNotRegisteredConditions(
    mockMcpNotVerifiedCondition(),
    'Waiting for gateway integration controller to register binding; if this persists, verify that a controller for provider "kuadrant" is running',
  );

export const mockAuthRequiredConditions = (message?: string): McpDeploymentCondition[] => [
  mockMcpAcceptedCondition(),
  mockMcpAvailableCondition(),
  mockMcpVerifiedCondition({ reason: McpVerifiedReason.AUTH_SKIPPED, message }),
];

export const mockHandshakeFailedConditions = (message?: string): McpDeploymentCondition[] => [
  mockMcpAcceptedCondition(),
  mockMcpAvailableCondition(),
  mockMcpVerifiedCondition({
    status: McpConditionStatus.FALSE,
    reason: 'EndpointUnavailable',
    message,
  }),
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
  apiVersion: 'mcp.x-k8s.io/v1',
  kind: 'MCPServer',
  metadata: { name: 'kubernetes-mcp' },
  spec: {
    source: {
      type: 'ContainerImage',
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

export const mockMcpDeployPrerequisitesStatus = (
  overrides?: Partial<McpDeployPrerequisitesStatus>,
): McpDeployPrerequisitesStatus => ({
  serviceAccounts: [{ name: 'mcp-viewer', state: McpPrerequisiteState.MISSING }],
  configMaps: [{ name: 'openshift-mcp-server-config', state: McpPrerequisiteState.MISSING }],
  secrets: [],
  configMapCreateAccess: McpAccessState.ALLOWED,
  ...overrides,
});

export const mockMcpPrerequisiteConfigMap = {
  name: 'server-config',
  description: 'Settings',
  keys: [{ key: 'config.toml', description: 'Config', defaultContent: 'port = "8080"\n' }],
};

export const mockMcpPrerequisiteSecret = {
  name: 'db-credentials',
  description: 'kubectl create secret generic db-credentials --from-literal=user=<USER>',
  keys: [{ key: 'user', description: 'User', required: true }],
};

const mockMcpPrerequisiteVariable = (name: string, required = false) => ({
  name,
  description: `About ${name}`,
  required,
});

export const mockMariadbMcpPrerequisites = {
  secrets: [
    {
      name: 'mariadb-credentials',
      description:
        'kubectl create secret generic mariadb-credentials --from-literal=db-user=<DB_USER> --from-literal=db-host=db.example.com',
      keys: [{ key: 'db-user', description: 'User', required: true }],
    },
  ],
  environmentVariables: [
    mockMcpPrerequisiteVariable('DB_NAME'),
    mockMcpPrerequisiteVariable('DB_HOST', true),
    mockMcpPrerequisiteVariable('DB_PORT'),
    mockMcpPrerequisiteVariable('ALLOWED_HOSTS', true),
  ],
};
