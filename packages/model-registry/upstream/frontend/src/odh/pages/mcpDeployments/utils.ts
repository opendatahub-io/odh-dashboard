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
  // Available, with the handshake's result still to come. A server scaled to zero is never
  // handshaken, so its Available condition stands as it is.
  if (isConditionTrue(available) && available?.reason !== McpReadyReason.SCALED_TO_ZERO) {
    return {
      ...available,
      type: McpConditionType.READY,
      status: McpConditionStatus.FALSE,
      reason: McpReadyReason.INITIALIZING,
      message: 'The server is available. Waiting for the MCP handshake.',
    };
  }
  return available ? { ...available, type: McpConditionType.READY } : undefined;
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

export const getConnectionUrl = (deployment: McpDeployment): string | undefined => {
  const ready = getReadyCondition(deployment.conditions);
  if (!isConditionTrue(ready)) {
    return undefined;
  }
  return deployment.address?.url;
};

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

export const getStatusInfo = (conditions: McpDeploymentCondition[]): McpDeploymentStatusInfo => {
  const accepted = getCondition(conditions, McpConditionType.ACCEPTED);
  const ready = getReadyCondition(conditions);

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
        'The server is running and asks for authentication, so the MCP handshake was not checked.',
    };
  }

  if (ready && isConditionTrue(ready)) {
    return {
      label: 'Available',
      status: 'success',
      popoverBody: ready.message || 'The MCP server is ready and serving requests.',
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

export const getStatusSortWeight = (conditions: McpDeploymentCondition[]): number =>
  STATUS_SORT_WEIGHTS[getStatusInfo(conditions).status];
