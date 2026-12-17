import { McpDeployReadinessReason } from '~/odh/types/mcpDeploymentTypes';

export enum McpGatewayStateType {
  NOT_APPLICABLE = 'not-applicable',
  CHECKING = 'checking',
  BLOCKED = 'blocked',
  SELECTABLE = 'selectable',
}

export enum McpGatewayBlockedReasonType {
  UNAVAILABLE = 'unavailable',
  FORBIDDEN = 'forbidden',
  CHECK_FAILED = 'check-failed',
}

export const GATEWAY_LABEL = 'MCP gateway';
export const LISTENER_LABEL = 'Listener';
export const LISTENERS_LABEL = 'Listeners';
export const NAMESPACE_LABEL = 'Namespace';

export const GATEWAY_HELP_TEXT =
  'The MCP server is registered with this MCP gateway. Deploying it requires at least one MCP gateway on this cluster.';
export const LISTENER_HELP_TEXT =
  "The listener on this gateway that the MCP server's route attaches to. The server gets its own hostname under the listener's domain.";

export const SELECT_GATEWAY_PLACEHOLDER = 'Select a gateway';
export const SELECT_LISTENER_PLACEHOLDER = 'Select a listener';
export const SELECT_GATEWAY_FIRST_PLACEHOLDER = 'Select a gateway first';

export const MCP_GATEWAY_CHECKING_TEXT = 'Checking MCP gateways...';
export const MCP_GATEWAY_SELECTION_LOST_TEXT =
  'The selected gateway became unavailable, so the selection was cleared. Select a gateway to continue.';
export const MCP_LISTENER_SELECTION_LOST_TEXT =
  'The selected listener became unavailable, so the selection was cleared. Select a listener to continue.';

export const UNAVAILABLE_TEXT: Record<McpDeployReadinessReason, { value: string; helper: string }> =
  {
    [McpDeployReadinessReason.NO_GATEWAY_AVAILABLE]: {
      value: 'No MCP gateway available on this cluster',
      helper: 'Contact your administrator to make an MCP gateway available.',
    },
    [McpDeployReadinessReason.NO_WILDCARD_LISTENER]: {
      value: 'No MCP gateway with a wildcard listener on this cluster',
      helper:
        'No MCP gateway on this cluster has a listener with a wildcard hostname. Contact your administrator.',
    },
    [McpDeployReadinessReason.OPERATOR_NOT_READY]: {
      value: 'MCP lifecycle operator is not ready',
      helper:
        'This is checked again automatically. If it does not change, contact your administrator.',
    },
    [McpDeployReadinessReason.GATEWAY_STATUS_UNAVAILABLE]: {
      value: 'MCP gateway availability could not be determined',
      helper:
        'This is checked again automatically. If it does not change, contact your administrator.',
    },
  };

export const NO_PERMISSION_VALUE_TEXT = 'No permission to deploy in this project';
export const NO_PERMISSION_TEXT =
  "You don't have permission to deploy this MCP server in this project.";
export const CONTACT_ADMINISTRATOR_TEXT = 'Contact your administrator.';
export const SELECT_ANOTHER_PROJECT_TEXT = 'Select another project or contact your administrator.';

export const CHECK_FAILED_TEXT = {
  value: 'Unable to check whether this MCP server can be deployed',
  helper: 'The check is repeated automatically. If it keeps failing, contact your administrator.',
};

export const joinBlockedGatewayText = (text: { value: string; helper: string }): string =>
  `${text.value}. ${text.helper}`;

export const MCP_GATEWAY_CHECK_FAILED_TEXT = joinBlockedGatewayText(CHECK_FAILED_TEXT);
