import {
  McpConditionStatus,
  McpConditionType,
  McpAvailableReason,
  McpVerifiedReason,
} from '~/odh/types/mcpDeploymentTypes';
import {
  getCondition,
  getMcpServerPhase,
  isConditionTrue,
  isMcpServerRunning,
  McpServerPhase,
} from '~/odh/utils/mcpServerConditions';
import {
  mockAuthRequiredConditions,
  mockConfigInvalidConditions,
  mockCrashLoopingConditions,
  mockGatewayNotRegisteredConditions,
  mockGatewayStartingConditions,
  mockHandshakeFailedConditions,
  mockMcpAcceptedCondition,
  mockMcpAvailableCondition,
  mockMcpNotVerifiedCondition,
  mockMcpUnavailableCondition,
  mockMcpVerifiedCondition,
  mockReadyConditions,
  mockScaledToZeroConditions,
  mockStartingConditions,
} from '~/__mocks__/mockMcpDeployment';

const { FALSE, UNKNOWN } = McpConditionStatus;
const { ACCEPTED, AVAILABLE, VERIFIED } = McpConditionType;

const accepted = mockMcpAcceptedCondition();
const available = mockMcpAvailableCondition();
const verified = mockMcpVerifiedCondition();
const notVerified = mockMcpNotVerifiedCondition();

describe('getCondition', () => {
  it('should return the condition of the given type', () => {
    expect(getCondition([accepted, available], AVAILABLE)).toBe(available);
  });

  it('should return undefined when no condition has the given type', () => {
    expect(getCondition([accepted], AVAILABLE)).toBeUndefined();
    expect(getCondition([], ACCEPTED)).toBeUndefined();
  });
});

describe('isConditionTrue', () => {
  it('should return true when the condition status is True', () => {
    expect(isConditionTrue(available)).toBe(true);
  });

  it('should return false when the condition status is False or Unknown', () => {
    expect(isConditionTrue(mockMcpUnavailableCondition())).toBe(false);
    expect(isConditionTrue(notVerified)).toBe(false);
  });

  it('should return false when the condition is undefined', () => {
    expect(isConditionTrue(undefined)).toBe(false);
  });
});

describe('getMcpServerPhase', () => {
  it('should return pending when no conditions are reported', () => {
    expect(getMcpServerPhase([])).toEqual({ phase: McpServerPhase.PENDING });
  });

  it.each([
    [McpServerPhase.RUNNING, AVAILABLE, 'a healthy server', mockReadyConditions()],
    [McpServerPhase.INITIALIZING, AVAILABLE, 'a starting server', mockStartingConditions()],
    [McpServerPhase.UNAVAILABLE, AVAILABLE, 'a crash looping server', mockCrashLoopingConditions()],
    [McpServerPhase.REJECTED, ACCEPTED, 'a rejected configuration', mockConfigInvalidConditions()],
    [
      McpServerPhase.SCALED_TO_ZERO,
      AVAILABLE,
      'a server scaled to zero',
      mockScaledToZeroConditions(),
    ],
    [
      McpServerPhase.RUNNING_UNVERIFIED,
      VERIFIED,
      'a server that asks for authentication',
      mockAuthRequiredConditions(),
    ],
    [
      McpServerPhase.HANDSHAKE_FAILED,
      VERIFIED,
      'a server that failed the handshake',
      mockHandshakeFailedConditions(),
    ],
  ])('should return %s with the %s condition for %s', (phase, type, _, conditions) => {
    const condition = getCondition(conditions, type);
    expect(condition).toBeDefined();
    expect(getMcpServerPhase(conditions)).toEqual({ phase, condition });
  });

  it.each([
    [
      McpServerPhase.INITIALIZING,
      AVAILABLE,
      'has not been checked yet',
      mockGatewayStartingConditions(),
    ],
    [
      McpServerPhase.NOT_READY,
      AVAILABLE,
      'passed the handshake',
      mockGatewayNotRegisteredConditions(),
    ],
    [
      McpServerPhase.HANDSHAKE_FAILED,
      VERIFIED,
      'failed the handshake',
      mockGatewayNotRegisteredConditions(
        mockMcpVerifiedCondition({ status: FALSE, reason: 'EndpointUnavailable' }),
      ),
    ],
  ])(
    'should return %s with the %s condition for a server its gateway has not registered that %s',
    (phase, type, _, conditions) => {
      expect(getCondition(conditions, AVAILABLE)?.reason).toBe(
        McpAvailableReason.GATEWAY_NOT_REGISTERED,
      );
      const condition = getCondition(conditions, type);
      expect(condition).toBeDefined();
      expect(getMcpServerPhase(conditions)).toEqual({ phase, condition });
    },
  );

  it('should return initializing for an Available condition that is Unknown with reason Initializing', () => {
    const condition = mockMcpAvailableCondition({
      status: UNKNOWN,
      reason: McpAvailableReason.INITIALIZING,
      message: 'Waiting for Deployment to report status',
    });
    expect(getMcpServerPhase([accepted, condition, notVerified])).toEqual({
      phase: McpServerPhase.INITIALIZING,
      condition,
    });
  });

  it.each([
    [McpAvailableReason.WORKLOAD_UNAVAILABLE, McpServerPhase.UNAVAILABLE],
    [McpAvailableReason.CONFIGURATION_INVALID, McpServerPhase.CONFIG_INVALID],
    [McpAvailableReason.INITIALIZING, McpServerPhase.INITIALIZING],
    ['SomeOtherReason', McpServerPhase.UNAVAILABLE],
    [undefined, McpServerPhase.UNAVAILABLE],
  ])('should map an Available condition that is False with reason %s to %s', (reason, phase) => {
    const condition = mockMcpUnavailableCondition({ reason });
    expect(getMcpServerPhase([accepted, condition, notVerified])).toEqual({ phase, condition });
  });

  describe.each([
    'Waiting for instances to become healthy',
    'Deployment is processing spec update',
  ])('for an Available condition that is False with the message "%s"', (message) => {
    it('should return initializing when the reason is WorkloadUnavailable', () => {
      const condition = mockMcpUnavailableCondition({
        message,
        reason: McpAvailableReason.WORKLOAD_UNAVAILABLE,
      });
      expect(getMcpServerPhase([accepted, condition, notVerified])).toEqual({
        phase: McpServerPhase.INITIALIZING,
        condition,
      });
    });

    it.each(['SomeOtherReason', undefined])(
      'should return unavailable when the reason is %s',
      (reason) => {
        const condition = mockMcpUnavailableCondition({ message, reason });
        expect(getMcpServerPhase([accepted, condition, notVerified])).toEqual({
          phase: McpServerPhase.UNAVAILABLE,
          condition,
        });
      },
    );
  });

  it.each([
    ['a crash', 'Container crashing: exit code 1, restarts: 65 (pod: slack-mcp-7c9d8b6f5-x2x4q)'],
    ['missing', undefined],
    ['the sentence with more text after it', 'Waiting for instances to become healthy (0 of 1)'],
    ['the sentence with a full stop', 'Waiting for instances to become healthy.'],
    ['the sentence in another case', 'waiting for instances to become healthy'],
  ])('should return unavailable when the message is %s', (_, message) => {
    const condition = mockMcpUnavailableCondition({ message });
    expect(getMcpServerPhase([accepted, condition, notVerified])).toEqual({
      phase: McpServerPhase.UNAVAILABLE,
      condition,
    });
  });

  describe('for an Accepted condition that is Unknown', () => {
    const acceptedUnknown = mockMcpAcceptedCondition({ status: UNKNOWN });

    it('should return unknown when no other condition is reported', () => {
      expect(getMcpServerPhase([acceptedUnknown])).toEqual({ phase: McpServerPhase.UNKNOWN });
    });

    it('should return initializing when the workload is waiting for instances to become healthy', () => {
      const condition = mockMcpUnavailableCondition({
        message: 'Waiting for instances to become healthy',
        reason: McpAvailableReason.WORKLOAD_UNAVAILABLE,
      });
      expect(getMcpServerPhase([acceptedUnknown, condition])).toEqual({
        phase: McpServerPhase.INITIALIZING,
        condition,
      });
    });

    it('should return running when Available and Verified are True', () => {
      expect(getMcpServerPhase([acceptedUnknown, available, verified])).toEqual({
        phase: McpServerPhase.RUNNING,
        condition: available,
      });
    });
  });

  it('should return rejected with the Accepted condition when Accepted is False', () => {
    const condition = mockMcpAcceptedCondition({ status: FALSE });
    expect(getMcpServerPhase([condition, available, verified])).toEqual({
      phase: McpServerPhase.REJECTED,
      condition,
    });
  });

  describe('unexpected input', () => {
    it('should return unknown when nothing is reported about the workload or the handshake', () => {
      expect(getMcpServerPhase([accepted])).toEqual({ phase: McpServerPhase.UNKNOWN });
    });

    it('should return handshakePending when the workload is available and the handshake has no result', () => {
      expect(getMcpServerPhase([accepted, available, notVerified])).toEqual({
        phase: McpServerPhase.HANDSHAKE_PENDING,
      });
    });

    it('should return unknown when Verified is True without Available', () => {
      expect(getMcpServerPhase([accepted, verified])).toEqual({ phase: McpServerPhase.UNKNOWN });
    });

    it('should return unknown when Verified is True with reason AuthSkipped without Available', () => {
      const authSkipped = mockMcpVerifiedCondition({ reason: McpVerifiedReason.AUTH_SKIPPED });
      expect(getMcpServerPhase([accepted, authSkipped])).toEqual({ phase: McpServerPhase.UNKNOWN });
    });

    it('should return initializing for a server its gateway has not registered when Verified is not reported', () => {
      const [, condition] = mockGatewayNotRegisteredConditions();
      expect(getMcpServerPhase([accepted, condition])).toEqual({
        phase: McpServerPhase.INITIALIZING,
        condition,
      });
    });

    it('should return notReady for an Available condition that is Unknown with an unrecognised reason', () => {
      const condition = mockMcpUnavailableCondition({ status: UNKNOWN, reason: 'SomeOtherReason' });
      expect(getMcpServerPhase([accepted, condition])).toEqual({
        phase: McpServerPhase.NOT_READY,
        condition,
      });
    });
  });
});

describe('isMcpServerRunning', () => {
  it.each([
    ['is healthy', mockReadyConditions()],
    ['asks for authentication', mockAuthRequiredConditions()],
  ])('should return true for a server that %s', (_, conditions) => {
    expect(isMcpServerRunning(conditions)).toBe(true);
  });

  it.each([
    ['has no conditions', []],
    ['is rejected', mockConfigInvalidConditions()],
    ['is crash looping', mockCrashLoopingConditions()],
    ['is not registered by its gateway yet', mockGatewayNotRegisteredConditions()],
    ['is scaled to zero', mockScaledToZeroConditions()],
    ['failed the handshake', mockHandshakeFailedConditions()],
  ])('should return false for a server that %s', (_, conditions) => {
    expect(isMcpServerRunning(conditions)).toBe(false);
  });
});
