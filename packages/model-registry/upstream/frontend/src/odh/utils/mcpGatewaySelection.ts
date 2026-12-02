import {
  McpAvailableGateway,
  McpDeployReadinessReason,
  McpDeploymentGatewayRef,
  McpGatewayListener,
  McpServerDeployReadiness,
} from '~/odh/types/mcpDeploymentTypes';
import { McpDeployForbiddenError } from '~/odh/utils/mcpDeployErrors';

/** The MCP gateway and listener picked in the deploy modal. */
export type McpGatewaySelection = {
  extensionName: string;
  extensionNamespace: string;
  listener?: string;
};

export enum McpGatewayFieldState {
  /** The image needs no MCP gateway; the field is not shown. */
  NOT_REQUIRED = 'not-required',
  LOADING = 'loading',
  ERROR = 'error',
  /** The user may not create MCP servers in the selected project. */
  FORBIDDEN = 'forbidden',
  UNAVAILABLE = 'unavailable',
  SINGLE = 'single',
  MULTIPLE = 'multiple',
}

export const MCP_GATEWAY_FORBIDDEN_TEXT = 'No permission to deploy in this project';
export const MCP_GATEWAY_FORBIDDEN_HELPER_TEXT =
  "You don't have permission to create MCP servers in this project. Select another project or contact your administrator.";
export const MCP_GATEWAY_SELECTION_LOST_TEXT =
  'The gateway you selected is no longer available. Check the selection before deploying.';
export const MCP_LISTENER_SELECTION_LOST_TEXT =
  'The listener you selected is no longer available. Check the selection before deploying.';
export const MCP_GATEWAY_CHECK_ERROR_TEXT = 'Unable to check MCP gateway availability';
export const MCP_GATEWAY_CHECK_ERROR_HELPER_TEXT = 'Try again later.';

const UNAVAILABLE_TEXT: Record<McpDeployReadinessReason, { value: string; helper: string }> = {
  [McpDeployReadinessReason.NO_GATEWAY_AVAILABLE]: {
    value: 'No MCP gateway available on this cluster',
    helper: 'Contact your administrator to make an MCP gateway available.',
  },
  [McpDeployReadinessReason.NO_WILDCARD_LISTENER]: {
    value: 'No MCP gateway with a wildcard listener on this cluster',
    helper:
      'An MCP gateway is available, but none of its listeners has a wildcard hostname. Contact your administrator.',
  },
  [McpDeployReadinessReason.OPERATOR_NOT_READY]: {
    value: 'MCP lifecycle operator is not ready',
    helper: 'Try again later or contact your administrator.',
  },
  [McpDeployReadinessReason.GATEWAY_STATUS_UNAVAILABLE]: {
    value: 'MCP gateway availability could not be determined',
    helper: 'Try again later or contact your administrator.',
  },
};

// The reason comes from the BFF as JSON; fall back for values this UI doesn't know yet.
const isReadinessReason = (reason?: string): reason is McpDeployReadinessReason =>
  !!reason && Object.values<string>(McpDeployReadinessReason).includes(reason);

/** What the MCP gateway field shows when no gateway can be used. */
export const getUnavailableGatewayText = (reason?: string): { value: string; helper: string } =>
  isReadinessReason(reason)
    ? UNAVAILABLE_TEXT[reason]
    : UNAVAILABLE_TEXT[McpDeployReadinessReason.GATEWAY_STATUS_UNAVAILABLE];

export const getGatewayFieldState = (
  readiness: McpServerDeployReadiness | null,
  loaded: boolean,
  error: Error | undefined,
): McpGatewayFieldState => {
  if (error instanceof McpDeployForbiddenError) {
    return McpGatewayFieldState.FORBIDDEN;
  }
  // A re-check that fails keeps the last answer: one failed request is no reason to take the
  // field away, and the create checks the gateway again.
  if (error && !(loaded && readiness)) {
    return McpGatewayFieldState.ERROR;
  }
  if (!loaded || !readiness) {
    return McpGatewayFieldState.LOADING;
  }
  if (!readiness.gatewayRequired) {
    return McpGatewayFieldState.NOT_REQUIRED;
  }
  const gateways = getUsableGateways(readiness);
  if (!readiness.deployable || gateways.length === 0) {
    return McpGatewayFieldState.UNAVAILABLE;
  }
  return gateways.length === 1 ? McpGatewayFieldState.SINGLE : McpGatewayFieldState.MULTIPLE;
};

export const isWildcardListener = (listener: McpGatewayListener): boolean =>
  listener.hostname.startsWith('*.');

/** Listeners a server's route can use: only wildcard ones give each server its own hostname. */
export const getSelectableListeners = (gateway: McpAvailableGateway): McpGatewayListener[] =>
  gateway.gateway.listeners.filter(isWildcardListener);

/** Gateways with a listener a server can use. The BFF already leaves out the others. */
export const getUsableGateways = (
  readiness: McpServerDeployReadiness | null | undefined,
): McpAvailableGateway[] =>
  (readiness?.gateways ?? []).filter((gateway) => getSelectableListeners(gateway).length > 0);

/** The listener to use without asking, when there is only one to choose from. */
export const getDefaultListener = (
  gateway: McpAvailableGateway,
): McpGatewayListener | undefined => {
  const selectable = getSelectableListeners(gateway);
  return selectable.length === 1 ? selectable[0] : undefined;
};

export const findGateway = (
  gateways: McpAvailableGateway[],
  selection: McpGatewaySelection | undefined,
): McpAvailableGateway | undefined =>
  selection
    ? gateways.find(
        (g) => g.name === selection.extensionName && g.namespace === selection.extensionNamespace,
      )
    : undefined;

/**
 * Keeps the parts of a selection that still match the available gateways, picks what has
 * only one choice, and drops what no longer exists.
 */
export const reconcileGatewaySelection = (
  selection: McpGatewaySelection | undefined,
  gateways: McpAvailableGateway[],
): McpGatewaySelection | undefined => {
  const selected = findGateway(gateways, selection);
  const gateway = selected ?? (gateways.length === 1 ? gateways[0] : undefined);
  if (!gateway) {
    return undefined;
  }
  const keepListener =
    !!selected && getSelectableListeners(gateway).some((l) => l.name === selection?.listener);
  return {
    extensionName: gateway.name,
    extensionNamespace: gateway.namespace,
    listener: keepListener ? selection?.listener : getDefaultListener(gateway)?.name,
  };
};

/**
 * Whether the gateway the user chose has gone from the available ones. The reconciled
 * selection then falls back to a lone remaining gateway or to none, which the user should
 * be told about before deploying to a gateway they didn't pick.
 */
export const isGatewaySelectionLost = (
  selection: McpGatewaySelection | undefined,
  gateways: McpAvailableGateway[],
): boolean => !!selection && !findGateway(gateways, selection);

/**
 * Whether the listener the user chose has gone from its gateway, which is still available.
 * The reconciled selection then falls back to a lone remaining listener or to none.
 */
export const isListenerSelectionLost = (
  selection: McpGatewaySelection | undefined,
  gateways: McpAvailableGateway[],
): boolean => {
  const gateway = findGateway(gateways, selection);
  return (
    !!gateway &&
    !!selection?.listener &&
    !getSelectableListeners(gateway).some((l) => l.name === selection.listener)
  );
};

export const toGatewayRef = (
  selection: McpGatewaySelection | undefined,
): McpDeploymentGatewayRef | undefined =>
  selection?.listener
    ? {
        extensionName: selection.extensionName,
        extensionNamespace: selection.extensionNamespace,
        listener: selection.listener,
      }
    : undefined;

export const getGatewayKey = (gateway: McpAvailableGateway): string =>
  `${gateway.namespace}/${gateway.name}`;

/** Second line of a gateway option: its namespace, and its listener when there is only one. */
export const getGatewayOptionDescription = (gateway: McpAvailableGateway): string => {
  const listeners = getSelectableListeners(gateway);
  const namespace = `Namespace: ${gateway.gateway.namespace}`;
  return listeners.length === 1
    ? `${namespace} · Listener: ${listeners[0].name} (${listeners[0].hostname})`
    : `${namespace} · ${listeners.length} listeners`;
};
