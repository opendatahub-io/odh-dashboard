import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockAIHubNamespaceResponse } from '@odh-dashboard/k8s-core/__mocks__/mockAIHub';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockDsciStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDsciStatus';
import {
  type McpDeployment,
  type McpDeploymentCondition,
  type McpDeployPrerequisitesStatus,
  type McpDeploymentProgress,
  type MCPServerCR,
  McpConditionType,
  McpConditionStatus,
  McpVerifiedReason,
  McpAcceptedReason,
  McpReadyReason,
  McpPrerequisiteState,
} from '@odh-dashboard/model-registry/types/mcpDeploymentTypes';
import {
  mockCrashLoopingConditions,
  mockLegacyReadyConditions,
  mockMcpAvailableCondition,
  mockMcpVerifiedCondition,
  mockStartingConditions,
} from '@odh-dashboard/model-registry/mocks/mockMcpDeployment';
import { asProductAdminUser } from './mockUsers';
import { ProjectModel } from './models';

export const BFF_PREFIX = '/model-registry/api/v1';
export const MCP_DEPLOYMENTS_API = `${BFF_PREFIX}/mcp_deployments`;
const MODEL_REGISTRY_API_VERSION = 'v1';

export const initBaseIntercepts = (
  dscStatus: ReturnType<typeof mockDscStatus> = mockDscStatus({}),
): void => {
  asProductAdminUser();

  cy.interceptOdh(
    'GET /api/config',
    // mcpRegistry: gates the "Registered version" column (SupportedArea.MCP_REGISTRY).
    mockDashboardConfig({ mcpCatalog: true, mcpRegistry: true, disableModelRegistry: false }),
  );

  cy.interceptOdh('GET /api/dsc/status', dscStatus);
  cy.interceptOdh(
    'GET /api/aihub',
    mockAIHubNamespaceResponse({ instancesNamespace: 'odh-model-registries' }),
  );

  cy.interceptOdh('GET /api/dsci/status', mockDsciStatus({}));

  cy.interceptOdh(
    `GET /model-registry/api/:apiVersion/user`,
    { path: { apiVersion: MODEL_REGISTRY_API_VERSION } },
    { data: { userId: 'user@example.com', clusterAdmin: true } },
  );

  cy.intercept('GET', `${BFF_PREFIX}/namespaces*`, {
    body: { data: [{ name: 'test-project' }] },
  });

  cy.interceptK8sList(
    ProjectModel,
    mockK8sResourceList([
      mockProjectK8sResource({ k8sName: 'test-project', displayName: 'Test Project' }),
    ]),
  );

  // Catalog intercept is no longer needed for deployments since serverName
  // now stores the display name directly (no async catalog lookup).
};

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

/** Which prerequisites a project has; defaults to none of the OpenShift MCP server's. */
export const mockMcpDeployPrerequisitesStatus = (
  overrides?: Partial<McpDeployPrerequisitesStatus>,
): McpDeployPrerequisitesStatus => ({
  serviceAccounts: [{ name: 'mcp-viewer', state: McpPrerequisiteState.MISSING }],
  configMaps: [{ name: 'openshift-mcp-server-config', state: McpPrerequisiteState.MISSING }],
  secrets: [],
  ...overrides,
});

/** Startup details of a deployment; defaults to a pod that is pulling its image. */
export const mockMcpDeploymentProgress = (
  overrides?: Partial<McpDeploymentProgress>,
): McpDeploymentProgress => ({
  eventsReadable: true,
  events: [
    { type: 'Normal', reason: 'SuccessfulCreate', kind: 'ReplicaSet', name: 'my-server-6f4c' },
    { type: 'Normal', reason: 'Scheduled', kind: 'Pod', name: 'my-server-6f4c-lslnw' },
    { type: 'Normal', reason: 'Pulling', kind: 'Pod', name: 'my-server-6f4c-lslnw' },
  ],
  ...overrides,
});
