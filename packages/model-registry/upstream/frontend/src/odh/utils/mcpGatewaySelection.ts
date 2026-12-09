import {
  McpAvailableGateway,
  McpDeployReadinessAnswer,
  McpDeployReadinessReason,
  McpDeploymentGatewayRef,
} from '~/odh/types/mcpDeploymentTypes';
import { isMcpDeployForbidden } from '~/odh/utils/mcpDeployErrors';

export type McpGatewaySelection = {
  extensionName: string;
  extensionNamespace: string;
  listener?: string;
};

export type McpGatewayLostSelection = 'gateway' | 'listener';

export type McpGatewayChoice = {
  selection?: McpGatewaySelection;
  lost?: McpGatewayLostSelection;
};

export type McpGatewayBlockedReason =
  | { type: 'unavailable'; reason: McpDeployReadinessReason }
  // message is the BFF's sentence about the permission that is missing, when it names one.
  | { type: 'forbidden'; message?: string }
  | { type: 'check-failed' };

export type McpGatewayState =
  // The image needs no gateway, or nothing is checked: edit mode, no project or no image.
  | { type: 'not-applicable' }
  // isGatewayExpected: an earlier answer for this image already required a gateway.
  | { type: 'checking'; isGatewayExpected: boolean }
  | { type: 'blocked'; reason: McpGatewayBlockedReason }
  | ({ type: 'selectable'; gateways: McpAvailableGateway[] } & McpGatewayChoice);

export type McpGatewayCheck = {
  readiness: McpDeployReadinessAnswer | null;
  loaded: boolean;
  error?: Error;
};

export const MCP_GATEWAY_CHECKING_TEXT = 'Checking MCP gateways...';
export const MCP_GATEWAY_SELECTION_LOST_TEXT =
  'The selected gateway became unavailable, so the selection was cleared. Select a gateway to continue.';
export const MCP_LISTENER_SELECTION_LOST_TEXT =
  'The selected listener became unavailable, so the selection was cleared. Select a listener to continue.';

const UNAVAILABLE_TEXT: Record<McpDeployReadinessReason, { value: string; helper: string }> = {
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

const NO_PERMISSION_TEXT = "You don't have permission to deploy this MCP server in this project.";

export const getBlockedGatewayText = (
  reason: McpGatewayBlockedReason,
  isProjectFixed: boolean,
): { value: string; helper: string } => {
  switch (reason.type) {
    case 'unavailable':
      return UNAVAILABLE_TEXT[reason.reason];
    case 'forbidden':
      return {
        value: 'No permission to deploy in this project',
        helper: `${reason.message || NO_PERMISSION_TEXT} ${
          isProjectFixed
            ? 'Contact your administrator.'
            : 'Select another project or contact your administrator.'
        }`,
      };
    case 'check-failed':
      return {
        value: 'Unable to check whether this MCP server can be deployed',
        helper:
          'The check is repeated automatically. If it keeps failing, contact your administrator.',
      };
  }
};

// The reasons a gateway that is set up would remove.
export const isGatewaySetupMissing = (reason: McpGatewayBlockedReason): boolean =>
  reason.type === 'unavailable' &&
  (reason.reason === McpDeployReadinessReason.NO_GATEWAY_AVAILABLE ||
    reason.reason === McpDeployReadinessReason.NO_WILDCARD_LISTENER);

/** What a screen reader is told when it changes: why deploying is blocked, or what was lost. */
export const getGatewayAnnouncement = (state: McpGatewayState, isProjectFixed: boolean): string => {
  if (state.type === 'blocked') {
    const text = getBlockedGatewayText(state.reason, isProjectFixed);
    return `${text.value}. ${text.helper}`;
  }
  if (state.type === 'selectable' && state.lost) {
    return state.lost === 'gateway'
      ? MCP_GATEWAY_SELECTION_LOST_TEXT
      : MCP_LISTENER_SELECTION_LOST_TEXT;
  }
  return '';
};

// The reason comes from the BFF as JSON; fall back for values this UI doesn't know yet.
const toReadinessReason = (reason?: string): McpDeployReadinessReason =>
  Object.values(McpDeployReadinessReason).find((known) => known === reason) ??
  McpDeployReadinessReason.GATEWAY_STATUS_UNAVAILABLE;

export const findGateway = (
  gateways: McpAvailableGateway[],
  selection: McpGatewaySelection | undefined,
): McpAvailableGateway | undefined =>
  selection
    ? gateways.find(
        (g) =>
          g.extensionName === selection.extensionName &&
          g.extensionNamespace === selection.extensionNamespace,
      )
    : undefined;

const hasListener = (gateway: McpAvailableGateway, listener: string): boolean =>
  gateway.gateway.listeners.some((l) => l.name === listener);

const selectGateway = (gateway: McpAvailableGateway): McpGatewaySelection => ({
  extensionName: gateway.extensionName,
  extensionNamespace: gateway.extensionNamespace,
  listener: gateway.gateway.listeners.length === 1 ? gateway.gateway.listeners[0].name : undefined,
});

export const chooseGateway = (
  selection: McpGatewaySelection,
  gateways: McpAvailableGateway[],
): McpGatewayChoice => {
  const gateway = findGateway(gateways, selection);
  return {
    selection: gateway && !selection.listener ? selectGateway(gateway) : selection,
  };
};

// Only an untouched choice is filled in. A lost gateway or listener is never replaced.
export const reconcileGatewayChoice = (
  choice: McpGatewayChoice,
  gateways: McpAvailableGateway[],
): McpGatewayChoice => {
  const { selection, lost } = choice;
  if (!selection) {
    return !lost && gateways.length === 1 ? { selection: selectGateway(gateways[0]) } : choice;
  }
  const gateway = findGateway(gateways, selection);
  if (!gateway) {
    return { lost: 'gateway' };
  }
  if (selection.listener && !hasListener(gateway, selection.listener)) {
    return {
      selection: {
        extensionName: selection.extensionName,
        extensionNamespace: selection.extensionNamespace,
      },
      lost: 'listener',
    };
  }
  return choice;
};

const NOT_APPLICABLE: McpGatewayState = { type: 'not-applicable' };

export const getGatewayState = (
  check: McpGatewayCheck | undefined,
  choice: McpGatewayChoice,
  isGatewayExpected = false,
): McpGatewayState => {
  if (!check) {
    return NOT_APPLICABLE;
  }
  const { readiness, loaded, error } = check;
  // A re-check that fails keeps the last answer. The create checks the gateway again.
  if (error && !(loaded && readiness)) {
    return { type: 'blocked', reason: { type: 'check-failed' } };
  }
  if (!loaded || !readiness) {
    return { type: 'checking', isGatewayExpected };
  }
  if (isMcpDeployForbidden(readiness)) {
    return {
      type: 'blocked',
      reason: {
        type: 'forbidden',
        message: readiness.missingPermission ? readiness.message : undefined,
      },
    };
  }
  if (!readiness.gatewayRequired) {
    return NOT_APPLICABLE;
  }
  const gateways = readiness.gateways ?? [];
  if (!readiness.deployable || gateways.length === 0) {
    return {
      type: 'blocked',
      reason: { type: 'unavailable', reason: toReadinessReason(readiness.reason) },
    };
  }
  return { type: 'selectable', gateways, ...reconcileGatewayChoice(choice, gateways) };
};

export const getGatewayRef = (state: McpGatewayState): McpDeploymentGatewayRef | undefined =>
  state.type === 'selectable' && state.selection?.listener
    ? {
        extensionName: state.selection.extensionName,
        extensionNamespace: state.selection.extensionNamespace,
        listener: state.selection.listener,
      }
    : undefined;

// Forbidden counts: permissions are only checked for an image that needs a gateway.
export const isGatewayRequired = (state: McpGatewayState): boolean =>
  state.type === 'selectable' || (state.type === 'blocked' && state.reason.type !== 'check-failed');

export const canDeployWithGateway = (state: McpGatewayState): boolean =>
  state.type === 'not-applicable' || !!getGatewayRef(state);

export const getGatewayKey = (gateway: McpAvailableGateway): string =>
  `${gateway.extensionNamespace}/${gateway.extensionName}`;

export const getGatewayOptionDescription = (gateway: McpAvailableGateway): string => {
  const { listeners } = gateway.gateway;
  const namespace = `Namespace: ${gateway.gateway.namespace}`;
  return listeners.length === 1
    ? `${namespace}. Listener: ${listeners[0].name} (${listeners[0].hostname}).`
    : `${namespace}. Listeners: ${listeners.length}.`;
};
