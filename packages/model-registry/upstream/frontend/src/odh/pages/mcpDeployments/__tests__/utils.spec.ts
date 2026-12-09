import {
  McpConditionType,
  McpConditionStatus,
  McpAvailableReason,
} from '~/odh/types/mcpDeploymentTypes';
import {
  getConnectionUrl,
  getDeploymentDisplayName,
  getMcpServerSortKey,
  getRegisteredVersionSortKey,
  getStatusInfo,
  getStatusSortWeight,
} from '~/odh/pages/mcpDeployments/utils';
import { getCondition } from '~/odh/utils/mcpServerConditions';
import {
  mockAuthRequiredConditions,
  mockConfigInvalidConditions,
  mockGatewayNotRegisteredConditions,
  mockGatewayStartingConditions,
  mockHandshakeFailedConditions,
  mockMcpAcceptedCondition,
  mockMcpAvailableCondition,
  mockMcpNotVerifiedCondition,
  mockMcpUnavailableCondition,
  mockMcpVerifiedCondition,
  mockScaledToZeroConditions,
} from '~/__mocks__/mockMcpDeployment';
import {
  createMockDeployment,
  createReadyConditions,
  createInitializingConditions,
  createFailedConditions,
} from './mcpDeploymentTestUtils';

const { FALSE, UNKNOWN } = McpConditionStatus;
const { ACCEPTED, AVAILABLE, VERIFIED } = McpConditionType;
const ADDRESS = { url: 'http://ocp.example.svc:8080/mcp' };

const accepted = mockMcpAcceptedCondition();
const available = mockMcpAvailableCondition();
const verified = mockMcpVerifiedCondition();
const notVerified = mockMcpNotVerifiedCondition();

describe('getDeploymentDisplayName', () => {
  it('should return displayName when set', () => {
    const deployment = createMockDeployment({
      displayName: 'My Kubernetes Server',
    });
    expect(getDeploymentDisplayName(deployment)).toBe('My Kubernetes Server');
  });

  it('should fall back to name when displayName is not set', () => {
    const deployment = createMockDeployment({ name: 'kubernetes-mcp' });
    expect(getDeploymentDisplayName(deployment)).toBe('kubernetes-mcp');
  });

  it('should fall back to name when displayName is empty string', () => {
    const deployment = createMockDeployment({
      displayName: '',
      name: 'kubernetes-mcp',
    });
    expect(getDeploymentDisplayName(deployment)).toBe('kubernetes-mcp');
  });
});

describe('getConnectionUrl', () => {
  it.each([
    ['running', createReadyConditions()],
    ['running and asks for authentication', mockAuthRequiredConditions()],
  ])('should return the address URL for a server that is %s', (_, conditions) => {
    expect(getConnectionUrl(createMockDeployment({ conditions, address: ADDRESS }))).toBe(
      ADDRESS.url,
    );
  });

  it('should return undefined when no address URL is set', () => {
    const deployment = createMockDeployment({
      conditions: createReadyConditions(),
    });
    expect(getConnectionUrl(deployment)).toBeUndefined();
  });

  it.each([
    ['has no conditions', []],
    ['is starting', createInitializingConditions()],
    ['is crash looping', createFailedConditions()],
    ['failed the handshake', mockHandshakeFailedConditions()],
    ['is not registered by its gateway yet', mockGatewayNotRegisteredConditions()],
    ['is scaled to zero', mockScaledToZeroConditions()],
  ])('should return undefined for a server that %s', (_, conditions) => {
    expect(
      getConnectionUrl(createMockDeployment({ conditions, address: ADDRESS })),
    ).toBeUndefined();
  });
});

describe('getStatusInfo', () => {
  it.each([
    ['Available', 'success', 'a running server', createReadyConditions(), AVAILABLE],
    [
      'Available, not verified',
      'neutral',
      'a server that asks for authentication',
      mockAuthRequiredConditions(
        'Endpoint reachable but MCP protocol not verified: requires authentication',
      ),
      VERIFIED,
    ],
    ['Initializing', 'info', 'a starting server', createInitializingConditions(), AVAILABLE],
    [
      'Initializing',
      'info',
      'a starting server its gateway has not registered yet',
      mockGatewayStartingConditions(),
      AVAILABLE,
    ],
    ['Unavailable', 'danger', 'a crash looping server', createFailedConditions(), AVAILABLE],
    [
      'Not ready',
      'warning',
      'a server that failed the handshake',
      mockHandshakeFailedConditions('Handshake failed'),
      VERIFIED,
    ],
    [
      'Not ready',
      'warning',
      'a server its gateway has not registered yet',
      mockGatewayNotRegisteredConditions(),
      AVAILABLE,
    ],
    [
      'Not ready',
      'warning',
      'a server its gateway has not registered that failed the handshake',
      mockGatewayNotRegisteredConditions(
        mockMcpVerifiedCondition({
          status: FALSE,
          reason: 'EndpointUnavailable',
          message: 'Handshake failed',
        }),
      ),
      VERIFIED,
    ],
    [
      'Configuration invalid',
      'danger',
      'a rejected server',
      mockConfigInvalidConditions('Bad config.'),
      ACCEPTED,
    ],
    [
      'Scaled to zero',
      'info',
      'a server scaled to zero',
      mockScaledToZeroConditions('Scaled to zero'),
      AVAILABLE,
    ],
  ])(
    "should return %s (%s) with the operator's message for %s",
    (label, status, _, conditions, type) => {
      const message = getCondition(conditions, type)?.message;
      expect(message).toBeTruthy();
      expect(getStatusInfo(conditions)).toEqual({ label, status, popoverBody: message });
    },
  );

  it.each([
    ['Pending', 'info', 'This MCP server is starting up and will be available shortly.', []],
    ['Unknown', 'info', 'The status of this MCP server is unknown.', [accepted]],
    [
      'Initializing',
      'info',
      'This MCP server is starting up and will be available shortly.',
      [
        accepted,
        mockMcpAvailableCondition({ status: UNKNOWN, reason: McpAvailableReason.INITIALIZING }),
      ],
    ],
    [
      'Initializing',
      'info',
      'The server is available. Waiting for the MCP handshake.',
      [accepted, available, notVerified],
    ],
    [
      'Available',
      'success',
      'The MCP server is ready and serving requests.',
      [accepted, available, verified],
    ],
    [
      'Available, not verified',
      'neutral',
      'The MCP handshake could not be verified because the server asks for authentication.',
      mockAuthRequiredConditions(),
    ],
    [
      'Unavailable',
      'danger',
      'The server deployment is unavailable.',
      [accepted, mockMcpUnavailableCondition()],
    ],
    ['Not ready', 'warning', 'The MCP server is not ready.', mockHandshakeFailedConditions()],
    [
      'Configuration invalid',
      'danger',
      'The server configuration is invalid.',
      [accepted, mockMcpUnavailableCondition({ reason: McpAvailableReason.CONFIGURATION_INVALID })],
    ],
    [
      'Scaled to zero',
      'info',
      'This MCP server has been scaled to zero replicas.',
      mockScaledToZeroConditions(),
    ],
  ])(
    'should return %s (%s) with its own text "%s" when the operator gives no message to show',
    (label, status, popoverBody, conditions) => {
      expect(getStatusInfo(conditions)).toEqual({ label, status, popoverBody });
    },
  );

  it('should ignore the conditions that do not describe the workload or the handshake', () => {
    const conditions = createReadyConditions();
    const others = ['PolicyEnforced', 'NetworkPolicyRestricted', 'GatewayRegistered'].map(
      (type) => ({ type, status: FALSE, message: 'Some message' }),
    );
    expect(getStatusInfo([...conditions, ...others])).toEqual(getStatusInfo(conditions));
  });
});

describe('getMcpServerSortKey', () => {
  it('should prefer the resolved registry display name', () => {
    const deployment = createMockDeployment({
      registryServer: 'io.github.example/kubernetes-mcp',
      registryServerDisplayName: 'Kubernetes MCP',
      serverName: 'should-be-ignored',
    });
    expect(getMcpServerSortKey(deployment)).toBe('Kubernetes MCP');
  });

  it('should fall back to the raw registry server name when no display name is resolved', () => {
    const deployment = createMockDeployment({
      registryServer: 'io.github.example/kubernetes-mcp',
    });
    expect(getMcpServerSortKey(deployment)).toBe('io.github.example/kubernetes-mcp');
  });

  it('should fall back to the catalog serverName when no registry server is set', () => {
    const deployment = createMockDeployment({ serverName: 'kubernetes-mcp-server' });
    expect(getMcpServerSortKey(deployment)).toBe('kubernetes-mcp-server');
  });

  it('should return an empty string when neither registry nor catalog server is set', () => {
    expect(getMcpServerSortKey(createMockDeployment())).toBe('');
  });
});

describe('getRegisteredVersionSortKey', () => {
  it('should return the registry version when a registry server is set', () => {
    const deployment = createMockDeployment({
      registryServer: 'io.github.example/kubernetes-mcp',
      registryVersion: '1.0.0',
    });
    expect(getRegisteredVersionSortKey(deployment)).toBe('1.0.0');
  });

  it('should return an empty string for a catalog-sourced deployment', () => {
    const deployment = createMockDeployment({ serverName: 'kubernetes-mcp-server' });
    expect(getRegisteredVersionSortKey(deployment)).toBe('');
  });

  it('should return an empty string when neither registry nor catalog server is set', () => {
    expect(getRegisteredVersionSortKey(createMockDeployment())).toBe('');
  });
});

describe('getStatusSortWeight', () => {
  it('should give lowest weight (first) to danger statuses', () => {
    expect(getStatusSortWeight(createFailedConditions())).toBe(0);
  });

  it('should place warning statuses after danger', () => {
    expect(getStatusSortWeight(mockHandshakeFailedConditions())).toBe(1);
  });

  it('should place info statuses in the middle', () => {
    expect(getStatusSortWeight(createInitializingConditions())).toBe(2);
  });

  it('should give highest weight (last) to success statuses', () => {
    expect(getStatusSortWeight(createReadyConditions())).toBe(4);
  });

  it('should place the neutral status before success', () => {
    expect(getStatusSortWeight(mockAuthRequiredConditions())).toBe(3);
    expect(getStatusSortWeight(mockAuthRequiredConditions())).toBeLessThan(
      getStatusSortWeight(createReadyConditions()),
    );
  });
});
