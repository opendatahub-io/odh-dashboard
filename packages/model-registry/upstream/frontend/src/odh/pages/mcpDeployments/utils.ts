import type { K8sResourceCommon } from '@odh-dashboard/k8s-core';
import {
  McpDeployment,
  McpDeploymentCondition,
  McpConditionType,
  McpConditionStatus,
  McpReadyReason,
  McpVerifiedReason,
} from '~/odh/types/mcpDeploymentTypes';

/** Adapts a McpDeployment to the minimal shape ResourceNameTooltip needs. */
export const convertMcpDeploymentToK8sResource = (
  deployment: McpDeployment,
): K8sResourceCommon => ({
  apiVersion: 'mcp.x-k8s.io/v1beta1',
  kind: 'MCPServer',
  metadata: { name: deployment.name },
});

export const getCondition = (
  conditions: McpDeploymentCondition[],
  type: McpConditionType,
): McpDeploymentCondition | undefined => conditions.find((c) => c.type === type);

export const isConditionTrue = (condition: McpDeploymentCondition | undefined): boolean =>
  condition?.status === McpConditionStatus.TRUE;

/**
 * The server's overall readiness as a v1alpha1 Ready condition, and the one rule for whether
 * a server is running, used by the deployments table and by the deploy modal alike.
 *
 * v1beta1 MCPServers report Available and Verified instead of Ready. A server is ready once
 * its workload is available and the MCP handshake is verified. Available alone is not enough:
 * the operator only attempts the handshake after that, and it may still fail.
 */
export const getReadyCondition = (
  conditions: McpDeploymentCondition[],
): McpDeploymentCondition | undefined => {
  const ready = getCondition(conditions, McpConditionType.READY);
  if (ready) {
    return ready;
  }
  const available = getCondition(conditions, McpConditionType.AVAILABLE);
  const verified = getCondition(conditions, McpConditionType.VERIFIED);
  if (available && !isConditionTrue(available)) {
    return { ...available, type: McpConditionType.READY };
  }
  // A server scaled to zero has no pods and is never handshaken, so its Available condition
  // stands as it is, whatever a handshake from before the scale-down left in Verified.
  if (available?.reason === McpReadyReason.SCALED_TO_ZERO) {
    return { ...available, type: McpConditionType.READY };
  }
  if (verified?.status === McpConditionStatus.FALSE) {
    return {
      ...verified,
      type: McpConditionType.READY,
      reason: McpReadyReason.MCP_ENDPOINT_UNAVAILABLE,
    };
  }
  if (isConditionTrue(verified)) {
    return {
      ...(available ?? verified),
      type: McpConditionType.READY,
      status: McpConditionStatus.TRUE,
      reason: McpReadyReason.AVAILABLE,
    };
  }
  // Available, with the handshake's result still to come.
  if (isConditionTrue(available)) {
    return {
      ...available,
      type: McpConditionType.READY,
      status: McpConditionStatus.FALSE,
      reason: McpReadyReason.INITIALIZING,
      message: 'The server is available. Waiting for the MCP handshake.',
    };
  }
  return undefined;
};

/**
 * The handshake condition when the operator reports it as passed without having tried it,
 * because the server asked for authentication first.
 */
export const getSkippedHandshake = (
  conditions: McpDeploymentCondition[],
): McpDeploymentCondition | undefined => {
  const verified = getCondition(conditions, McpConditionType.VERIFIED);
  return isConditionTrue(verified) && verified?.reason === McpVerifiedReason.AUTH_SKIPPED
    ? verified
    : undefined;
};

/** Whether the server is up and has answered the MCP handshake. */
export const isMcpServerRunning = (conditions: McpDeploymentCondition[]): boolean => {
  const ready = getReadyCondition(conditions);
  return isConditionTrue(ready) && ready?.reason !== McpReadyReason.SCALED_TO_ZERO;
};

export const getConnectionUrl = (deployment: McpDeployment): string | undefined =>
  isMcpServerRunning(deployment.conditions) ? deployment.address?.url : undefined;

export const getDeploymentDisplayName = (deployment: McpDeployment): string =>
  deployment.displayName || deployment.name;

/** Sort/filter key for the "MCP server" column. */
export const getMcpServerSortKey = (deployment: McpDeployment): string =>
  deployment.registryServerDisplayName || deployment.registryServer || deployment.serverName || '';

/** Sort key for the "Registered version" column. */
export const getRegisteredVersionSortKey = (deployment: McpDeployment): string =>
  deployment.registryServer ? deployment.registryVersion || '' : '';

export type McpDeploymentStatusInfo = {
  label: string;
  /** `neutral` is a plain grey label, for a state that is neither good news nor a problem. */
  status: 'success' | 'danger' | 'warning' | 'info' | 'neutral';
  popoverBody: string;
};

/**
 * How long a server may be unavailable before the table says so. The operator reports a pod
 * that is still starting the same way as one that has failed.
 */
export const MCP_UNAVAILABLE_GRACE = 15000;

const UNAVAILABLE_REASONS: string[] = [
  McpReadyReason.DEPLOYMENT_UNAVAILABLE,
  McpReadyReason.WORKLOAD_UNAVAILABLE,
  McpReadyReason.SERVICE_UNAVAILABLE,
];

export type McpStatusTiming = {
  /** Measured from when the condition's own transition time is missing. */
  creationTimestamp?: string;
  /** The current time in milliseconds. */
  now?: number;
};

/**
 * When an unavailable server stops being shown as starting, in milliseconds. Undefined when
 * the server is not unavailable, or when there is no time to measure from.
 */
export const getUnavailableGraceEnd = (
  conditions: McpDeploymentCondition[],
  creationTimestamp?: string,
): number | undefined => {
  const accepted = getCondition(conditions, McpConditionType.ACCEPTED);
  const ready = getReadyCondition(conditions);
  if (
    (accepted && !isConditionTrue(accepted)) ||
    !ready ||
    isConditionTrue(ready) ||
    !UNAVAILABLE_REASONS.includes(ready.reason ?? '')
  ) {
    return undefined;
  }
  // A server restarted by an edit becomes unavailable again long after it was created.
  const since = Date.parse(ready.lastTransitionTime ?? '') || Date.parse(creationTimestamp ?? '');
  return Number.isNaN(since) ? undefined : since + MCP_UNAVAILABLE_GRACE;
};

export const getStatusInfo = (
  conditions: McpDeploymentCondition[],
  { creationTimestamp, now = Date.now() }: McpStatusTiming = {},
): McpDeploymentStatusInfo => {
  const accepted = getCondition(conditions, McpConditionType.ACCEPTED);
  const ready = getReadyCondition(conditions);
  const graceEnd = getUnavailableGraceEnd(conditions, creationTimestamp);

  if (accepted && !isConditionTrue(accepted)) {
    return {
      label: 'Configuration invalid',
      status: 'danger',
      popoverBody: accepted.message || 'The server configuration is invalid.',
    };
  }

  if (ready?.reason === McpReadyReason.SCALED_TO_ZERO) {
    return {
      label: 'Scaled to zero',
      status: 'info',
      popoverBody: ready.message || 'This MCP server has been scaled to zero replicas.',
    };
  }

  const skippedHandshake = getSkippedHandshake(conditions);
  if (ready && isConditionTrue(ready) && skippedHandshake) {
    return {
      label: 'Available, not verified',
      status: 'neutral',
      popoverBody:
        skippedHandshake.message ||
        'The server is running and asks for authentication, so the MCP handshake was skipped.',
    };
  }

  if (ready && isConditionTrue(ready)) {
    return {
      label: 'Available',
      status: 'success',
      popoverBody: ready.message || 'The MCP server is ready and serving requests.',
    };
  }

  if (ready && graceEnd !== undefined && now < graceEnd) {
    return {
      label: 'Initializing',
      status: 'info',
      popoverBody: ready.message || 'This MCP server is starting up and will be available shortly.',
    };
  }

  if (ready) {
    switch (ready.reason) {
      case McpReadyReason.INITIALIZING:
        return {
          label: 'Initializing',
          status: 'info',
          popoverBody:
            ready.message || 'This MCP server is starting up and will be available shortly.',
        };
      case McpReadyReason.CONFIGURATION_INVALID:
        return {
          label: 'Configuration invalid',
          status: 'danger',
          popoverBody: ready.message || 'The server configuration is invalid.',
        };
      case McpReadyReason.DEPLOYMENT_UNAVAILABLE:
      case McpReadyReason.WORKLOAD_UNAVAILABLE:
      case McpReadyReason.SERVICE_UNAVAILABLE:
        return {
          label: 'Unavailable',
          status: 'danger',
          popoverBody: ready.message || 'The server deployment is unavailable.',
        };
      default:
        return {
          label: 'Not ready',
          status: 'warning',
          popoverBody: ready.message || 'The MCP server is not ready.',
        };
    }
  }

  if (conditions.length === 0) {
    return {
      label: 'Pending',
      status: 'info',
      popoverBody: 'This MCP server is starting up and will be available shortly.',
    };
  }

  return {
    label: 'Unknown',
    status: 'info',
    popoverBody: 'The status of this MCP server is unknown.',
  };
};

const STATUS_SORT_WEIGHTS: Record<McpDeploymentStatusInfo['status'], number> = {
  danger: 0,
  warning: 1,
  info: 2,
  neutral: 3,
  success: 3,
};

/** Takes the same timing as the label, so a row sorts by the status it shows. */
export const getStatusSortWeight = (
  conditions: McpDeploymentCondition[],
  timing?: McpStatusTiming,
): number => STATUS_SORT_WEIGHTS[getStatusInfo(conditions, timing).status];
