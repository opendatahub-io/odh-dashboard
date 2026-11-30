import type { K8sResourceCommon } from '@odh-dashboard/k8s-core';
import {
  McpDeployment,
  McpDeploymentCondition,
  McpConditionType,
  McpConditionStatus,
  McpReadyReason,
} from '~/odh/types/mcpDeploymentTypes';

/** Adapts a McpDeployment to the minimal shape ResourceNameTooltip needs. */
export const convertMcpDeploymentToK8sResource = (
  deployment: McpDeployment,
): K8sResourceCommon => ({
  apiVersion: 'mcp.x-k8s.io/v1alpha1',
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
 * The server's overall readiness as a v1alpha1 Ready condition. v1beta1 MCPServers report
 * Available and Verified instead, so Ready is rebuilt from them the way the MCP lifecycle
 * operator converts v1beta1 status to v1alpha1.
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
  return available ? { ...available, type: McpConditionType.READY } : undefined;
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
  status: 'success' | 'danger' | 'warning' | 'info';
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
  success: 3,
};

export const getStatusSortWeight = (conditions: McpDeploymentCondition[]): number =>
  STATUS_SORT_WEIGHTS[getStatusInfo(conditions).status];
