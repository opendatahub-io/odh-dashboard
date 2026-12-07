import {
  McpConditionStatus,
  McpConditionType,
  McpDeploymentCondition,
  McpAvailableReason,
  McpVerifiedReason,
} from '~/odh/types/mcpDeploymentTypes';

export const getCondition = (
  conditions: McpDeploymentCondition[],
  type: McpConditionType,
): McpDeploymentCondition | undefined => conditions.find((c) => c.type === type);

export const isConditionTrue = (condition: McpDeploymentCondition | undefined): boolean =>
  condition?.status === McpConditionStatus.TRUE;

export enum McpServerPhase {
  REJECTED = 'rejected',
  SCALED_TO_ZERO = 'scaledToZero',
  UNAVAILABLE = 'unavailable',
  CONFIG_INVALID = 'configInvalid',
  INITIALIZING = 'initializing',
  NOT_READY = 'notReady',
  HANDSHAKE_FAILED = 'handshakeFailed',
  RUNNING = 'running',
  RUNNING_UNVERIFIED = 'runningUnverified',
  HANDSHAKE_PENDING = 'handshakePending',
  PENDING = 'pending',
  UNKNOWN = 'unknown',
}

type McpServerPhaseWithoutCondition =
  | McpServerPhase.HANDSHAKE_PENDING
  | McpServerPhase.PENDING
  | McpServerPhase.UNKNOWN;

export type McpServerPhaseInfo =
  | {
      phase: Exclude<McpServerPhase, McpServerPhaseWithoutCondition>;
      condition: McpDeploymentCondition;
    }
  | { phase: McpServerPhaseWithoutCondition };

// The operator's wording for a workload still progressing. No other message counts as progress.
const WAITING_FOR_INSTANCES = 'Waiting for instances to become healthy';
const PROCESSING_SPEC_UPDATE = 'Deployment is processing spec update';

const isProgressing = (available: McpDeploymentCondition): boolean =>
  !isConditionTrue(available) &&
  available.reason === McpAvailableReason.WORKLOAD_UNAVAILABLE &&
  (available.message === WAITING_FOR_INSTANCES || available.message === PROCESSING_SPEC_UPDATE);

const isWorkloadUp = (available: McpDeploymentCondition): boolean =>
  isConditionTrue(available) && available.reason !== McpAvailableReason.SCALED_TO_ZERO;

const getDownPhase = (
  available: McpDeploymentCondition,
  verified: McpDeploymentCondition | undefined,
): McpServerPhaseInfo => {
  if (isProgressing(available)) {
    return { phase: McpServerPhase.INITIALIZING, condition: available };
  }
  switch (available.reason) {
    case McpAvailableReason.SCALED_TO_ZERO:
      return { phase: McpServerPhase.SCALED_TO_ZERO, condition: available };
    case McpAvailableReason.CONFIGURATION_INVALID:
      return { phase: McpServerPhase.CONFIG_INVALID, condition: available };
    case McpAvailableReason.INITIALIZING:
      return { phase: McpServerPhase.INITIALIZING, condition: available };
    case McpAvailableReason.GATEWAY_NOT_REGISTERED:
      if (verified?.status === McpConditionStatus.FALSE) {
        return { phase: McpServerPhase.HANDSHAKE_FAILED, condition: verified };
      }
      // The operator reports this reason for a moment at the start of every gateway-bound server.
      return {
        phase:
          !verified || verified.status === McpConditionStatus.UNKNOWN
            ? McpServerPhase.INITIALIZING
            : McpServerPhase.NOT_READY,
        condition: available,
      };
    default:
      return {
        phase:
          available.status === McpConditionStatus.FALSE
            ? McpServerPhase.UNAVAILABLE
            : McpServerPhase.NOT_READY,
        condition: available,
      };
  }
};

export const getMcpServerPhase = (conditions: McpDeploymentCondition[]): McpServerPhaseInfo => {
  const accepted = getCondition(conditions, McpConditionType.ACCEPTED);
  const available = getCondition(conditions, McpConditionType.AVAILABLE);
  const verified = getCondition(conditions, McpConditionType.VERIFIED);
  if (accepted?.status === McpConditionStatus.FALSE) {
    return { phase: McpServerPhase.REJECTED, condition: accepted };
  }
  if (available && !isWorkloadUp(available)) {
    return getDownPhase(available, verified);
  }
  if (verified?.status === McpConditionStatus.FALSE) {
    return { phase: McpServerPhase.HANDSHAKE_FAILED, condition: verified };
  }
  if (available && isConditionTrue(available) && verified && isConditionTrue(verified)) {
    return verified.reason === McpVerifiedReason.AUTH_SKIPPED
      ? { phase: McpServerPhase.RUNNING_UNVERIFIED, condition: verified }
      : { phase: McpServerPhase.RUNNING, condition: available };
  }
  if (available) {
    return { phase: McpServerPhase.HANDSHAKE_PENDING };
  }
  return { phase: conditions.length === 0 ? McpServerPhase.PENDING : McpServerPhase.UNKNOWN };
};

export const isMcpServerRunning = (conditions: McpDeploymentCondition[]): boolean => {
  const { phase } = getMcpServerPhase(conditions);
  return phase === McpServerPhase.RUNNING || phase === McpServerPhase.RUNNING_UNVERIFIED;
};
