import {
  McpConditionType,
  McpConditionStatus,
  McpAcceptedReason,
  McpReadyReason,
  McpVerifiedReason,
  McpDeploymentCondition,
} from '~/odh/types/mcpDeploymentTypes';
import {
  getConnectionUrl,
  getDeploymentDisplayName,
  getMcpServerSortKey,
  getRegisteredVersionSortKey,
  getStatusInfo,
  getStatusSortWeight,
} from '~/odh/pages/mcpDeployments/utils';
import {
  mockLegacyReadyConditions,
  mockMcpAcceptedCondition,
  mockMcpAvailableCondition,
  mockMcpCondition,
  mockMcpVerifiedCondition,
} from '~/__mocks__/mockMcpDeployment';
import {
  createMockDeployment,
  createReadyConditions,
  createInitializingConditions,
  createFailedConditions,
} from './mcpDeploymentTestUtils';

const { TRUE, FALSE, UNKNOWN } = McpConditionStatus;
const URL = 'http://ocp.example.svc:8080/mcp';

const accepted = mockMcpAcceptedCondition();
const rejected = mockMcpAcceptedCondition({
  status: FALSE,
  reason: McpAcceptedReason.INVALID,
  message: 'Bad config.',
});
const available = mockMcpAvailableCondition();
const verified = mockMcpVerifiedCondition();
const notVerified = mockMcpVerifiedCondition({ status: UNKNOWN, reason: 'NotVerified' });
const scaledToZero = mockMcpAvailableCondition({
  reason: McpReadyReason.SCALED_TO_ZERO,
  message: 'Scaled to zero',
});
const skippedHandshake = mockMcpVerifiedCondition({
  reason: McpVerifiedReason.AUTH_SKIPPED,
  message: 'Requires authentication',
});
const unavailable = (overrides?: Partial<McpDeploymentCondition>): McpDeploymentCondition[] => [
  accepted,
  mockMcpAvailableCondition({
    status: FALSE,
    reason: McpReadyReason.WORKLOAD_UNAVAILABLE,
    message: 'No healthy instances (0 of 1 ready)',
    ...overrides,
  }),
  notVerified,
];
const failedHandshake = (overrides?: Partial<McpDeploymentCondition>): McpDeploymentCondition[] => [
  accepted,
  available,
  mockMcpVerifiedCondition({
    status: FALSE,
    reason: 'EndpointUnavailable',
    message: 'Handshake failed',
    ...overrides,
  }),
];
const legacyReady = (overrides?: Partial<McpDeploymentCondition>): McpDeploymentCondition[] => [
  accepted,
  mockMcpCondition({ type: McpConditionType.READY, message: 'Ready message', ...overrides }),
];
const messageOf = (conditions: McpDeploymentCondition[], type: McpConditionType) =>
  conditions.find((condition) => condition.type === type)?.message;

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
  it('should return the address URL for a running server', () => {
    const deployment = createMockDeployment({
      conditions: createReadyConditions(),
      address: { url: 'https://kubernetes-mcp.example.com:8080' },
    });
    expect(getConnectionUrl(deployment)).toBe('https://kubernetes-mcp.example.com:8080');
  });

  it('should return undefined when no address URL is set', () => {
    const deployment = createMockDeployment({
      conditions: createReadyConditions(),
    });
    expect(getConnectionUrl(deployment)).toBeUndefined();
  });

  it.each([
    ['running with the handshake skipped', [accepted, available, skippedHandshake]],
    ['a legacy v1alpha1 server that is Ready', mockLegacyReadyConditions()],
  ])('should return the address URL for a server that is %s', (_, conditions) => {
    expect(getConnectionUrl(createMockDeployment({ conditions, address: { url: URL } }))).toBe(URL);
  });

  it.each([
    ['has no conditions', []],
    ['is starting', createInitializingConditions()],
    ['is crash looping', createFailedConditions()],
    ['has not answered the handshake yet', [accepted, available, notVerified]],
    ['failed the handshake', failedHandshake()],
    ['is scaled to zero', [accepted, scaledToZero, verified]],
    [
      'is a legacy v1alpha1 server scaled to zero',
      legacyReady({ reason: McpReadyReason.SCALED_TO_ZERO }),
    ],
  ])('should return undefined for a server that %s', (_, conditions) => {
    expect(
      getConnectionUrl(createMockDeployment({ conditions, address: { url: URL } })),
    ).toBeUndefined();
  });
});

describe('getStatusInfo', () => {
  it('should return Available for a running server', () => {
    expect(getStatusInfo(createReadyConditions())).toEqual({
      label: 'Available',
      status: 'success',
      popoverBody: 'The MCP server is ready and serving requests.',
    });
  });

  it("should return Initializing with the operator's message for a starting server", () => {
    const conditions = createInitializingConditions();
    expect(getStatusInfo(conditions)).toEqual({
      label: 'Initializing',
      status: 'info',
      popoverBody: messageOf(conditions, McpConditionType.AVAILABLE),
    });
  });

  it('should return Initializing with the starting text when the operator gives no message', () => {
    expect(
      getStatusInfo([
        accepted,
        mockMcpAvailableCondition({ status: UNKNOWN, reason: McpReadyReason.INITIALIZING }),
      ]),
    ).toEqual({
      label: 'Initializing',
      status: 'info',
      popoverBody: 'This MCP server is starting up and will be available shortly.',
    });
  });

  it("should return Unavailable with the operator's message for a crash looping server", () => {
    const conditions = createFailedConditions();
    expect(getStatusInfo(conditions)).toEqual({
      label: 'Unavailable',
      status: 'danger',
      popoverBody: messageOf(conditions, McpConditionType.AVAILABLE),
    });
  });

  it('should return Unavailable with its own text when the operator gives no message', () => {
    expect(getStatusInfo(unavailable({ message: undefined }))).toEqual({
      label: 'Unavailable',
      status: 'danger',
      popoverBody: 'The server deployment is unavailable.',
    });
  });

  it('should return Configuration invalid for Accepted=False with Invalid reason', () => {
    expect(getStatusInfo([rejected])).toEqual({
      label: 'Configuration invalid',
      status: 'danger',
      popoverBody: 'Bad config.',
    });
  });

  it('should prioritize Accepted=False over the workload condition', () => {
    const result = getStatusInfo([rejected, ...createInitializingConditions().slice(1)]);
    expect(result.label).toBe('Configuration invalid');
    expect(result.popoverBody).toBe('Bad config.');
  });

  it('should return Pending when there are no conditions', () => {
    const result = getStatusInfo([]);
    expect(result.label).toBe('Pending');
    expect(result.status).toBe('info');
  });

  it('should return Unknown when nothing is reported about the workload', () => {
    const expected = {
      label: 'Unknown',
      status: 'info',
      popoverBody: 'The status of this MCP server is unknown.',
    };
    expect(getStatusInfo([accepted])).toEqual(expected);
    expect(getStatusInfo([accepted, notVerified])).toEqual(expected);
  });

  it('should return Available, not verified when the handshake was skipped for authentication', () => {
    expect(getStatusInfo([accepted, available, skippedHandshake])).toEqual({
      label: 'Available, not verified',
      status: 'neutral',
      popoverBody: 'Requires authentication',
    });
    expect(
      getStatusInfo([
        accepted,
        available,
        mockMcpVerifiedCondition({ reason: McpVerifiedReason.AUTH_SKIPPED }),
      ]).popoverBody,
    ).toBe('The server is running and asks for authentication, so the MCP handshake was skipped.');
  });

  it('should return Initializing while the server is available and the handshake has no result', () => {
    const expected = {
      label: 'Initializing',
      status: 'info',
      popoverBody: 'The server is available. Waiting for the MCP handshake.',
    };
    expect(
      getStatusInfo([accepted, mockMcpAvailableCondition({ message: 'Ready (1 of 1)' })]),
    ).toEqual(expected);
    expect(
      getStatusInfo([accepted, available, { ...notVerified, message: 'Not attempted' }]),
    ).toEqual(expected);
  });

  it.each(['EndpointUnavailable', McpVerifiedReason.AUTH_SKIPPED])(
    'should return Not ready when Verified is False with reason %s',
    (reason) => {
      expect(getStatusInfo(failedHandshake({ reason }))).toEqual({
        label: 'Not ready',
        status: 'warning',
        popoverBody: 'Handshake failed',
      });
    },
  );

  it('should return Available from a Verified condition reported on its own', () => {
    expect(
      getStatusInfo([accepted, mockMcpVerifiedCondition({ message: 'Handshake succeeded' })]),
    ).toEqual({ label: 'Available', status: 'success', popoverBody: 'Handshake succeeded' });
  });

  it('should return Configuration invalid from the Available condition', () => {
    expect(getStatusInfo(unavailable({ reason: McpReadyReason.CONFIGURATION_INVALID }))).toEqual({
      label: 'Configuration invalid',
      status: 'danger',
      popoverBody: 'No healthy instances (0 of 1 ready)',
    });
  });

  it('should return Unavailable for an Available condition that is False with an unrecognised reason', () => {
    expect(getStatusInfo(unavailable({ reason: 'SomeOtherReason' }))).toEqual({
      label: 'Unavailable',
      status: 'danger',
      popoverBody: 'No healthy instances (0 of 1 ready)',
    });
  });

  it('should return Not ready for an Available condition that is Unknown with an unrecognised reason', () => {
    expect(
      getStatusInfo(
        unavailable({ status: UNKNOWN, reason: 'SomeOtherReason', message: undefined }),
      ),
    ).toEqual({
      label: 'Not ready',
      status: 'warning',
      popoverBody: 'The MCP server is not ready.',
    });
  });

  it.each([
    ['no handshake result', notVerified],
    ['a handshake verified before the scale-down', verified],
    ['a handshake skipped before the scale-down', skippedHandshake],
    ['a handshake that failed before the scale-down', failedHandshake()[2]],
  ])(
    'should return Scaled to zero for an Available condition scaled to zero with %s',
    (_, rest) => {
      expect(getStatusInfo([accepted, scaledToZero, rest])).toEqual({
        label: 'Scaled to zero',
        status: 'info',
        popoverBody: 'Scaled to zero',
      });
    },
  );

  it.each([
    [TRUE, McpReadyReason.AVAILABLE, 'Available', 'success'],
    [TRUE, McpReadyReason.SCALED_TO_ZERO, 'Scaled to zero', 'info'],
    [FALSE, McpReadyReason.INITIALIZING, 'Initializing', 'info'],
    [FALSE, McpReadyReason.DEPLOYMENT_UNAVAILABLE, 'Unavailable', 'danger'],
    [FALSE, McpReadyReason.CONFIGURATION_INVALID, 'Configuration invalid', 'danger'],
    [FALSE, 'SomeOtherReason', 'Unavailable', 'danger'],
    [UNKNOWN, 'SomeOtherReason', 'Not ready', 'warning'],
  ])(
    'should read a legacy v1alpha1 Ready condition that is %s with reason %s as %s',
    (status, reason, label, colour) => {
      expect(getStatusInfo(legacyReady({ status, reason }))).toEqual({
        label,
        status: colour,
        popoverBody: 'Ready message',
      });
    },
  );

  it('should return Initializing for a starting legacy v1alpha1 server', () => {
    const message = messageOf(createInitializingConditions(), McpConditionType.AVAILABLE);
    expect(
      getStatusInfo(
        legacyReady({ status: FALSE, reason: McpReadyReason.DEPLOYMENT_UNAVAILABLE, message }),
      ),
    ).toEqual({ label: 'Initializing', status: 'info', popoverBody: message });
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
    expect(getStatusSortWeight(failedHandshake())).toBe(1);
  });

  it('should place info statuses in the middle', () => {
    expect(getStatusSortWeight(createInitializingConditions())).toBe(2);
  });

  it('should give highest weight (last) to success statuses', () => {
    expect(getStatusSortWeight(createReadyConditions())).toBe(3);
  });

  it('should give the neutral status the same weight as success', () => {
    expect(getStatusSortWeight([accepted, available, skippedHandshake])).toBe(3);
  });
});
