import type { K8sResourceCommon } from '@odh-dashboard/k8s-core';
import { McpDeployment, McpDeploymentCondition } from '~/odh/types/mcpDeploymentTypes';
import {
  getMcpServerPhase,
  isMcpServerRunning,
  McpServerPhase,
} from '~/odh/utils/mcpServerConditions';

/** Adapts a McpDeployment to the minimal shape ResourceNameTooltip needs. */
export const convertMcpDeploymentToK8sResource = (
  deployment: McpDeployment,
): K8sResourceCommon => ({
  apiVersion: 'mcp.x-k8s.io/v1',
  kind: 'MCPServer',
  metadata: { name: deployment.name },
});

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
  status: 'success' | 'danger' | 'warning' | 'info' | 'neutral';
  popoverBody: string;
};

const STARTING_UP = 'This MCP server is starting up and will be available shortly.';

const initializing = (message?: string): McpDeploymentStatusInfo => ({
  label: 'Initializing',
  status: 'info',
  popoverBody: message || STARTING_UP,
});

export const getStatusInfo = (conditions: McpDeploymentCondition[]): McpDeploymentStatusInfo => {
  const phase = getMcpServerPhase(conditions);
  switch (phase.phase) {
    case McpServerPhase.REJECTED:
    case McpServerPhase.CONFIG_INVALID:
      return {
        label: 'Configuration invalid',
        status: 'danger',
        popoverBody: phase.condition.message || 'The server configuration is invalid.',
      };
    case McpServerPhase.SCALED_TO_ZERO:
      return {
        label: 'Scaled to zero',
        status: 'info',
        popoverBody: phase.condition.message || 'This MCP server has been scaled to zero replicas.',
      };
    case McpServerPhase.RUNNING_UNVERIFIED:
      return {
        label: 'Available, not verified',
        status: 'neutral',
        popoverBody:
          phase.condition.message ||
          'The MCP handshake could not be verified because the server asks for authentication.',
      };
    case McpServerPhase.RUNNING:
      return {
        label: 'Available',
        status: 'success',
        popoverBody: phase.condition.message || 'The MCP server is ready and serving requests.',
      };
    case McpServerPhase.UNAVAILABLE:
      return {
        label: 'Unavailable',
        status: 'danger',
        popoverBody: phase.condition.message || 'The server deployment is unavailable.',
      };
    case McpServerPhase.HANDSHAKE_FAILED:
    case McpServerPhase.NOT_READY:
      return {
        label: 'Not ready',
        status: 'warning',
        popoverBody: phase.condition.message || 'The MCP server is not ready.',
      };
    case McpServerPhase.INITIALIZING:
      return initializing(phase.condition.message);
    case McpServerPhase.HANDSHAKE_PENDING:
      return initializing('The server is available. Waiting for the MCP handshake.');
    case McpServerPhase.PENDING:
      return { label: 'Pending', status: 'info', popoverBody: STARTING_UP };
    case McpServerPhase.UNKNOWN:
      return {
        label: 'Unknown',
        status: 'info',
        popoverBody: 'The status of this MCP server is unknown.',
      };
  }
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
