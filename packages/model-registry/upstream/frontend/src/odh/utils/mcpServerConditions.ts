import {
  McpConditionStatus,
  McpConditionType,
  McpDeploymentCondition,
  McpReadyReason,
  McpVerifiedReason,
} from '~/odh/types/mcpDeploymentTypes';

export const getCondition = (
  conditions: McpDeploymentCondition[],
  type: McpConditionType,
): McpDeploymentCondition | undefined => conditions.find((c) => c.type === type);

export const isConditionTrue = (condition: McpDeploymentCondition | undefined): boolean =>
  condition?.status === McpConditionStatus.TRUE;

type McpWorkloadPhase =
  | {
      phase:
        | 'scaledToZero'
        | 'unavailable'
        | 'configInvalid'
        | 'initializing'
        | 'notReady'
        | 'handshakeFailed'
        | 'running'
        | 'runningUnverified';
      /** The operator's condition behind the phase, as reported. */
      condition: McpDeploymentCondition;
    }
  | { phase: 'handshakePending' | 'pending' | 'unknown' };

export type McpServerPhase =
  | { phase: 'rejected'; condition: McpDeploymentCondition }
  | McpWorkloadPhase;

// The operator's wording for a workload still progressing. No other message counts as progress.
const WAITING_FOR_INSTANCES = 'Waiting for instances to become healthy';
const PROCESSING_SPEC_UPDATE = 'Deployment is processing spec update';

// Decided by status and message alone: the reason beside these sentences differs by release.
const isProgressing = (workload: McpDeploymentCondition): boolean =>
  !isConditionTrue(workload) &&
  (workload.message === WAITING_FOR_INSTANCES || workload.message === PROCESSING_SPEC_UPDATE);

const isWorkloadUp = (workload: McpDeploymentCondition): boolean =>
  isConditionTrue(workload) && workload.reason !== McpReadyReason.SCALED_TO_ZERO;

const getDownPhase = (workload: McpDeploymentCondition): McpWorkloadPhase => {
  if (isProgressing(workload)) {
    return { phase: 'initializing', condition: workload };
  }
  switch (workload.reason) {
    case McpReadyReason.SCALED_TO_ZERO:
      return { phase: 'scaledToZero', condition: workload };
    case McpReadyReason.CONFIGURATION_INVALID:
      return { phase: 'configInvalid', condition: workload };
    case McpReadyReason.INITIALIZING:
      return { phase: 'initializing', condition: workload };
    case McpReadyReason.DEPLOYMENT_UNAVAILABLE:
    case McpReadyReason.WORKLOAD_UNAVAILABLE:
    case McpReadyReason.SERVICE_UNAVAILABLE:
      return { phase: 'unavailable', condition: workload };
    default:
      return {
        phase: workload.status === McpConditionStatus.FALSE ? 'unavailable' : 'notReady',
        condition: workload,
      };
  }
};

const getUpPhase = (
  workload: McpDeploymentCondition,
  verified: McpDeploymentCondition | undefined,
): McpWorkloadPhase =>
  verified && isConditionTrue(verified) && verified.reason === McpVerifiedReason.AUTH_SKIPPED
    ? { phase: 'runningUnverified', condition: verified }
    : { phase: 'running', condition: workload };

/** v1alpha1 only: one Ready condition stands for the workload and the handshake together. */
const getReadyPhase = (
  ready: McpDeploymentCondition,
  verified: McpDeploymentCondition | undefined,
): McpWorkloadPhase => (isWorkloadUp(ready) ? getUpPhase(ready, verified) : getDownPhase(ready));

const getWorkloadPhase = (conditions: McpDeploymentCondition[]): McpWorkloadPhase => {
  const ready = getCondition(conditions, McpConditionType.READY);
  const available = getCondition(conditions, McpConditionType.AVAILABLE);
  const verified = getCondition(conditions, McpConditionType.VERIFIED);
  if (ready) {
    return getReadyPhase(ready, verified);
  }
  // Scaled to zero stands, whatever a handshake from before the scale-down left in Verified.
  if (available && !isWorkloadUp(available)) {
    return getDownPhase(available);
  }
  if (verified?.status === McpConditionStatus.FALSE) {
    return { phase: 'handshakeFailed', condition: verified };
  }
  if (verified && isConditionTrue(verified)) {
    return getUpPhase(available ?? verified, verified);
  }
  if (available) {
    return { phase: 'handshakePending' };
  }
  return { phase: conditions.length === 0 ? 'pending' : 'unknown' };
};

export const getMcpServerPhase = (conditions: McpDeploymentCondition[]): McpServerPhase => {
  const accepted = getCondition(conditions, McpConditionType.ACCEPTED);
  return accepted && !isConditionTrue(accepted)
    ? { phase: 'rejected', condition: accepted }
    : getWorkloadPhase(conditions);
};

/** Whether the server is up and its MCP handshake passed or was skipped. */
export const isMcpServerRunning = (conditions: McpDeploymentCondition[]): boolean => {
  // The workload's phase, not the server's: a rejected server may still be up.
  const { phase } = getWorkloadPhase(conditions);
  return phase === 'running' || phase === 'runningUnverified';
};
