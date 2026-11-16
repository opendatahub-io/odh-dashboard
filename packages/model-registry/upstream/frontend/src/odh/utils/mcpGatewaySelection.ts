import {
  McpAvailableGateway,
  McpDeployReadinessReason,
  McpDeploymentGatewayRef,
  McpGatewayListener,
  McpServerDeployReadiness,
} from '~/odh/types/mcpDeploymentTypes';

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
  UNAVAILABLE = 'unavailable',
  SINGLE = 'single',
  MULTIPLE = 'multiple',
}

export const MCP_GATEWAY_CHECK_ERROR_TEXT = 'Unable to check MCP gateway availability';
export const MCP_GATEWAY_CHECK_ERROR_HELPER_TEXT =
  'Unable to check the deployment prerequisites for this MCP server. Try again later.';

const UNAVAILABLE_TEXT: Record<McpDeployReadinessReason, { value: string; helper: string }> = {
  [McpDeployReadinessReason.NO_GATEWAY_AVAILABLE]: {
    value: 'No MCP gateway available on this cluster',
    helper: 'Contact a cluster administrator to make an MCP gateway available.',
  },
  [McpDeployReadinessReason.OPERATOR_NOT_READY]: {
    value: 'MCP lifecycle operator is not ready',
    helper: 'Try again later or contact your cluster administrator.',
  },
  [McpDeployReadinessReason.GATEWAY_STATUS_UNAVAILABLE]: {
    value: 'MCP gateway availability could not be determined',
    helper: 'Try again later or contact your cluster administrator.',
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
  if (error) {
    return McpGatewayFieldState.ERROR;
  }
  if (!loaded || !readiness) {
    return McpGatewayFieldState.LOADING;
  }
  if (!readiness.gatewayRequired) {
    return McpGatewayFieldState.NOT_REQUIRED;
  }
  const gateways = readiness.gateways ?? [];
  if (!readiness.deployable || gateways.length === 0) {
    return McpGatewayFieldState.UNAVAILABLE;
  }
  return gateways.length === 1 ? McpGatewayFieldState.SINGLE : McpGatewayFieldState.MULTIPLE;
};

export const isWildcardListener = (listener: McpGatewayListener): boolean =>
  listener.hostname.startsWith('*.');

/**
 * Listeners a server's route can use. Wildcard listeners give each server its own hostname;
 * a direct listener carries only one server, so it is offered only when there is no wildcard.
 */
export const getSelectableListeners = (gateway: McpAvailableGateway): McpGatewayListener[] => {
  const wildcard = gateway.gateway.listeners.filter(isWildcardListener);
  return wildcard.length > 0 ? wildcard : gateway.gateway.listeners;
};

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

/** The Gateway's own name; the extension that registers servers with it is not shown. */
export const getGatewayDisplayName = (gateway: McpAvailableGateway): string =>
  `${gateway.gateway.name} (${gateway.gateway.namespace})`;

/** Second line of a gateway option: its namespace, and its listener when there is only one. */
export const getGatewayOptionDescription = (gateway: McpAvailableGateway): string => {
  const listeners = getSelectableListeners(gateway);
  const namespace = `Namespace: ${gateway.gateway.namespace}`;
  return listeners.length === 1
    ? `${namespace} · Listener: ${listeners[0].name} (${listeners[0].hostname})`
    : `${namespace} · ${listeners.length} listeners`;
};

export const getListenerOptionDescription = (listener: McpGatewayListener): string =>
  isWildcardListener(listener) ? listener.hostname : `${listener.hostname} · one server only`;
