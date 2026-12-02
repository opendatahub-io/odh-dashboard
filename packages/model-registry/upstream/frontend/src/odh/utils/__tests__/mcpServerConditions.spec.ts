import {
  McpAcceptedReason,
  McpConditionStatus,
  McpConditionType,
  McpDeploymentCondition,
  McpReadyReason,
  McpVerifiedReason,
} from '~/odh/types/mcpDeploymentTypes';
import {
  getCondition,
  getMcpServerPhase,
  isConditionTrue,
  isMcpServerRunning,
} from '~/odh/utils/mcpServerConditions';
import {
  mockMcpAcceptedCondition,
  mockMcpAvailableCondition,
  mockMcpCondition,
  mockMcpVerifiedCondition,
} from '~/__mocks__/mockMcpDeployment';

const { TRUE, FALSE, UNKNOWN } = McpConditionStatus;

const accepted = mockMcpAcceptedCondition();
const rejected = mockMcpAcceptedCondition({ status: FALSE, reason: McpAcceptedReason.INVALID });
const available = mockMcpAvailableCondition();
const scaledToZero = mockMcpAvailableCondition({ reason: McpReadyReason.SCALED_TO_ZERO });
const verified = mockMcpVerifiedCondition();
const notVerified = mockMcpVerifiedCondition({ status: UNKNOWN, reason: 'NotVerified' });
const skipped = mockMcpVerifiedCondition({ reason: McpVerifiedReason.AUTH_SKIPPED });
const failed = mockMcpVerifiedCondition({ status: FALSE, reason: 'EndpointUnavailable' });
const legacyReady = mockMcpCondition({ type: McpConditionType.READY });

describe('getCondition', () => {
  it('should return the condition of the given type', () => {
    expect(getCondition([accepted, available], McpConditionType.AVAILABLE)).toBe(available);
  });

  it('should return undefined when no condition has the given type', () => {
    expect(getCondition([accepted], McpConditionType.AVAILABLE)).toBeUndefined();
    expect(getCondition([], McpConditionType.ACCEPTED)).toBeUndefined();
  });
});

describe('isConditionTrue', () => {
  it('should return true when the condition status is True', () => {
    expect(isConditionTrue(available)).toBe(true);
  });

  it('should return false when the condition status is False or Unknown', () => {
    expect(isConditionTrue(failed)).toBe(false);
    expect(isConditionTrue(notVerified)).toBe(false);
  });

  it('should return false when the condition is undefined', () => {
    expect(isConditionTrue(undefined)).toBe(false);
  });
});

describe('getMcpServerPhase', () => {
  it('should return pending when no conditions are reported', () => {
    expect(getMcpServerPhase([])).toEqual({ phase: 'pending' });
  });

  it('should return unknown when nothing is reported about the workload or the handshake', () => {
    expect(getMcpServerPhase([accepted])).toEqual({ phase: 'unknown' });
    expect(getMcpServerPhase([accepted, notVerified])).toEqual({ phase: 'unknown' });
  });

  it('should return rejected with the Accepted condition, whatever else is reported', () => {
    expect(getMcpServerPhase([rejected, available, verified])).toEqual({
      phase: 'rejected',
      condition: rejected,
    });
  });

  it('should return running with the Available condition when the handshake is verified', () => {
    expect(getMcpServerPhase([accepted, available, verified])).toEqual({
      phase: 'running',
      condition: available,
    });
  });

  it('should return running with the Verified condition when only Verified is reported', () => {
    expect(getMcpServerPhase([accepted, verified])).toEqual({
      phase: 'running',
      condition: verified,
    });
  });

  it('should return runningUnverified with the Verified condition when the handshake was skipped', () => {
    expect(getMcpServerPhase([accepted, available, skipped])).toEqual({
      phase: 'runningUnverified',
      condition: skipped,
    });
  });

  it('should return handshakePending when the workload is available and the handshake has no result', () => {
    expect(getMcpServerPhase([accepted, available])).toEqual({ phase: 'handshakePending' });
    expect(getMcpServerPhase([accepted, available, notVerified])).toEqual({
      phase: 'handshakePending',
    });
  });

  it.each(['EndpointUnavailable', McpVerifiedReason.AUTH_SKIPPED])(
    'should return handshakeFailed with the Verified condition when Verified is False with reason %s',
    (reason) => {
      const condition = mockMcpVerifiedCondition({ status: FALSE, reason });
      expect(getMcpServerPhase([accepted, available, condition])).toEqual({
        phase: 'handshakeFailed',
        condition,
      });
    },
  );

  it.each([
    [McpReadyReason.WORKLOAD_UNAVAILABLE, 'unavailable'],
    [McpReadyReason.SERVICE_UNAVAILABLE, 'unavailable'],
    [McpReadyReason.DEPLOYMENT_UNAVAILABLE, 'unavailable'],
    [McpReadyReason.CONFIGURATION_INVALID, 'configInvalid'],
    [McpReadyReason.INITIALIZING, 'initializing'],
    [McpReadyReason.SCALED_TO_ZERO, 'scaledToZero'],
    ['SomeOtherReason', 'unavailable'],
    [undefined, 'unavailable'],
  ])(
    'should map an Available condition that is False with reason %s to %s, whatever Verified holds',
    (reason, phase) => {
      const condition = mockMcpAvailableCondition({ status: FALSE, reason });
      expect(getMcpServerPhase([accepted, condition])).toEqual({ phase, condition });
      expect(getMcpServerPhase([accepted, condition, verified])).toEqual({ phase, condition });
    },
  );

  it('should treat an Available condition with status Unknown as not available', () => {
    const condition = mockMcpAvailableCondition({
      status: UNKNOWN,
      reason: McpReadyReason.WORKLOAD_UNAVAILABLE,
    });
    expect(getMcpServerPhase([accepted, condition])).toEqual({ phase: 'unavailable', condition });
  });

  it.each(['SomeOtherReason', undefined])(
    'should return notReady for an Available condition that is Unknown with reason %s',
    (reason) => {
      const condition = mockMcpAvailableCondition({ status: UNKNOWN, reason });
      expect(getMcpServerPhase([accepted, condition])).toEqual({ phase: 'notReady', condition });
    },
  );

  it('should return initializing for an Available condition that is Unknown with reason Initializing', () => {
    const condition = mockMcpAvailableCondition({
      status: UNKNOWN,
      reason: McpReadyReason.INITIALIZING,
      message: 'Waiting for Deployment to report status',
    });
    expect(getMcpServerPhase([accepted, condition, notVerified])).toEqual({
      phase: 'initializing',
      condition,
    });
  });

  describe.each([
    ['an Available', McpConditionType.AVAILABLE],
    ['a legacy v1alpha1 Ready', McpConditionType.READY],
  ])('for %s condition that is not True', (_, type) => {
    const down = (overrides: Partial<McpDeploymentCondition>) =>
      mockMcpCondition({
        type,
        status: FALSE,
        reason: McpReadyReason.WORKLOAD_UNAVAILABLE,
        ...overrides,
      });

    describe.each([
      'Waiting for instances to become healthy',
      'Deployment is processing spec update',
    ])('with the message "%s"', (message) => {
      it.each([
        McpReadyReason.WORKLOAD_UNAVAILABLE,
        McpReadyReason.DEPLOYMENT_UNAVAILABLE,
        'SomeOtherReason',
        undefined,
      ])('should return initializing when the reason is %s', (reason) => {
        const condition = down({ message, reason });
        expect(getMcpServerPhase([accepted, condition, notVerified])).toEqual({
          phase: 'initializing',
          condition,
        });
      });

      it('should return initializing when the status is Unknown', () => {
        const condition = down({ message, status: UNKNOWN });
        expect(getMcpServerPhase([accepted, condition, notVerified])).toEqual({
          phase: 'initializing',
          condition,
        });
      });
    });

    it.each([
      ['a crash', 'Container crashing: exit code 1, restarts: 65 (pod: slack-mcp-7c9d8b6f5-x2x4q)'],
      ['no message', undefined],
      ['an empty message', ''],
      ['more text after the sentence', 'Waiting for instances to become healthy (0 of 1 ready)'],
      ['more text before the sentence', 'Timed out. Waiting for instances to become healthy'],
      ['the sentence with a full stop', 'Waiting for instances to become healthy.'],
      ['the sentence with a trailing space', 'Deployment is processing spec update '],
      ['the sentence in another case', 'waiting for instances to become healthy'],
    ])('should return unavailable when the message is %s', (__, message) => {
      for (const reason of [
        McpReadyReason.WORKLOAD_UNAVAILABLE,
        McpReadyReason.DEPLOYMENT_UNAVAILABLE,
        'SomeOtherReason',
      ]) {
        const condition = down({ message, reason });
        expect(getMcpServerPhase([accepted, condition, notVerified])).toEqual({
          phase: 'unavailable',
          condition,
        });
      }
    });
  });

  it('should not read a waiting message on a condition that is True as initializing', () => {
    const condition = mockMcpAvailableCondition({
      message: 'Waiting for instances to become healthy',
    });
    expect(getMcpServerPhase([accepted, condition, verified])).toEqual({
      phase: 'running',
      condition,
    });
  });

  it.each([
    ['no handshake result', notVerified],
    ['a handshake verified before the scale-down', verified],
    ['a handshake skipped before the scale-down', skipped],
    ['a handshake that failed before the scale-down', failed],
  ])('should return scaledToZero for an Available condition scaled to zero with %s', (_, rest) => {
    expect(getMcpServerPhase([accepted, scaledToZero, rest])).toEqual({
      phase: 'scaledToZero',
      condition: scaledToZero,
    });
  });

  it.each([
    [TRUE, McpReadyReason.AVAILABLE, 'running'],
    [TRUE, McpReadyReason.SCALED_TO_ZERO, 'scaledToZero'],
    [FALSE, McpReadyReason.DEPLOYMENT_UNAVAILABLE, 'unavailable'],
    [FALSE, McpReadyReason.CONFIGURATION_INVALID, 'configInvalid'],
    [FALSE, McpReadyReason.INITIALIZING, 'initializing'],
    [FALSE, 'SomeOtherReason', 'unavailable'],
    [UNKNOWN, 'SomeOtherReason', 'notReady'],
  ])(
    'should map a legacy v1alpha1 Ready condition that is %s with reason %s to %s',
    (status, reason, phase) => {
      const condition = mockMcpCondition({ type: McpConditionType.READY, status, reason });
      expect(getMcpServerPhase([accepted, condition])).toEqual({ phase, condition });
    },
  );

  it('should prefer a legacy v1alpha1 Ready condition over Available and Verified', () => {
    const unavailable = mockMcpAvailableCondition({
      status: FALSE,
      reason: McpReadyReason.WORKLOAD_UNAVAILABLE,
    });
    expect(getMcpServerPhase([accepted, legacyReady, unavailable])).toEqual({
      phase: 'running',
      condition: legacyReady,
    });
  });
});

describe('isMcpServerRunning', () => {
  it('should return true when the workload is available and the handshake is verified', () => {
    expect(isMcpServerRunning([accepted, available, verified])).toBe(true);
  });

  it('should return true when the handshake was skipped for authentication', () => {
    expect(isMcpServerRunning([accepted, available, skipped])).toBe(true);
  });

  it('should return true for a legacy v1alpha1 Ready condition that is True', () => {
    expect(isMcpServerRunning([accepted, legacyReady])).toBe(true);
  });

  it.each([
    ['nothing is reported', []],
    ['the handshake has no result yet', [accepted, available, notVerified]],
    ['the handshake failed', [accepted, available, failed]],
    [
      'the workload is unavailable',
      [
        accepted,
        mockMcpAvailableCondition({ status: FALSE, reason: McpReadyReason.WORKLOAD_UNAVAILABLE }),
        verified,
      ],
    ],
    ['the server is scaled to zero', [accepted, scaledToZero, verified]],
    [
      'a legacy v1alpha1 Ready condition is scaled to zero',
      [
        accepted,
        mockMcpCondition({ type: McpConditionType.READY, reason: McpReadyReason.SCALED_TO_ZERO }),
      ],
    ],
    [
      'a legacy v1alpha1 Ready condition is False',
      [
        accepted,
        mockMcpCondition({
          type: McpConditionType.READY,
          status: FALSE,
          reason: McpReadyReason.INITIALIZING,
        }),
      ],
    ],
  ])('should return false when %s', (_, conditions) => {
    expect(isMcpServerRunning(conditions)).toBe(false);
  });

  it('should stay true for a running workload whose configuration is no longer accepted', () => {
    expect(isMcpServerRunning([rejected, available, verified])).toBe(true);
  });
});
