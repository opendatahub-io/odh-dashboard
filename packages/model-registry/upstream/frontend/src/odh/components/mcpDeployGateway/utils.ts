import {
  McpAvailableGateway,
  McpDeployReadinessAnswer,
  McpDeployReadinessReason,
  McpDeploymentGatewayRef,
} from '~/odh/types/mcpDeploymentTypes';
import { isMcpDeployForbidden } from '~/odh/utils/mcpDeployErrors';
import {
  CHECK_FAILED_TEXT,
  CONTACT_ADMINISTRATOR_TEXT,
  joinBlockedGatewayText,
  LISTENER_LABEL,
  LISTENERS_LABEL,
  MCP_GATEWAY_CHECK_FAILED_TEXT,
  MCP_GATEWAY_SELECTION_LOST_TEXT,
  MCP_LISTENER_SELECTION_LOST_TEXT,
  McpGatewayBlockedReasonType,
  McpGatewayStateType,
  NAMESPACE_LABEL,
  NO_PERMISSION_TEXT,
  NO_PERMISSION_VALUE_TEXT,
  SELECT_ANOTHER_PROJECT_TEXT,
  UNAVAILABLE_TEXT,
} from '~/odh/components/mcpDeployGateway/const';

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
  | { type: McpGatewayBlockedReasonType.UNAVAILABLE; reason: McpDeployReadinessReason }
  | { type: McpGatewayBlockedReasonType.FORBIDDEN; message?: string }
  | { type: McpGatewayBlockedReasonType.CHECK_FAILED };

export type McpGatewayState =
  | { type: McpGatewayStateType.NOT_APPLICABLE }
  | { type: McpGatewayStateType.CHECKING; isGatewayExpected: boolean }
  | { type: McpGatewayStateType.BLOCKED; reason: McpGatewayBlockedReason }
  | ({
      type: McpGatewayStateType.SELECTABLE;
      gateways: McpAvailableGateway[];
      isCheckFailed?: boolean;
    } & McpGatewayChoice);

export type McpGatewayCheck = {
  readiness: McpDeployReadinessAnswer | null;
  loaded: boolean;
  error?: Error;
};

export const getBlockedGatewayText = (
  reason: McpGatewayBlockedReason,
  isProjectFixed: boolean,
): { value: string; helper: string } => {
  switch (reason.type) {
    case McpGatewayBlockedReasonType.UNAVAILABLE:
      return UNAVAILABLE_TEXT[reason.reason];
    case McpGatewayBlockedReasonType.FORBIDDEN:
      return {
        value: NO_PERMISSION_VALUE_TEXT,
        helper: `${reason.message || NO_PERMISSION_TEXT} ${
          isProjectFixed ? CONTACT_ADMINISTRATOR_TEXT : SELECT_ANOTHER_PROJECT_TEXT
        }`,
      };
    case McpGatewayBlockedReasonType.CHECK_FAILED:
      return CHECK_FAILED_TEXT;
  }
};

export const isGatewaySetupMissing = (reason: McpGatewayBlockedReason): boolean =>
  reason.type === McpGatewayBlockedReasonType.UNAVAILABLE &&
  (reason.reason === McpDeployReadinessReason.NO_GATEWAY_AVAILABLE ||
    reason.reason === McpDeployReadinessReason.NO_WILDCARD_LISTENER);

export const getGatewayAnnouncement = (state: McpGatewayState, isProjectFixed: boolean): string => {
  if (state.type === McpGatewayStateType.BLOCKED) {
    return joinBlockedGatewayText(getBlockedGatewayText(state.reason, isProjectFixed));
  }
  if (state.type === McpGatewayStateType.SELECTABLE && state.isCheckFailed) {
    return MCP_GATEWAY_CHECK_FAILED_TEXT;
  }
  if (state.type === McpGatewayStateType.SELECTABLE && state.lost) {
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

// A lost gateway or listener is never replaced, even when only one is left.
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

const NOT_APPLICABLE: McpGatewayState = { type: McpGatewayStateType.NOT_APPLICABLE };

export const getGatewayState = (
  check: McpGatewayCheck | undefined,
  choice: McpGatewayChoice,
  isGatewayExpected = false,
): McpGatewayState => {
  if (!check) {
    return NOT_APPLICABLE;
  }
  const { readiness, loaded, error } = check;
  if (error && !(loaded && readiness)) {
    return {
      type: McpGatewayStateType.BLOCKED,
      reason: { type: McpGatewayBlockedReasonType.CHECK_FAILED },
    };
  }
  if (!loaded || !readiness) {
    return { type: McpGatewayStateType.CHECKING, isGatewayExpected };
  }
  if (isMcpDeployForbidden(readiness)) {
    return {
      type: McpGatewayStateType.BLOCKED,
      reason: {
        type: McpGatewayBlockedReasonType.FORBIDDEN,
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
      type: McpGatewayStateType.BLOCKED,
      reason: {
        type: McpGatewayBlockedReasonType.UNAVAILABLE,
        reason: toReadinessReason(readiness.reason),
      },
    };
  }
  // A re-check that fails marks only the gateways on offer. Any other answer stands.
  return {
    type: McpGatewayStateType.SELECTABLE,
    gateways,
    ...reconcileGatewayChoice(choice, gateways),
    ...(error ? { isCheckFailed: true } : {}),
  };
};

export const getGatewayRef = (state: McpGatewayState): McpDeploymentGatewayRef | undefined =>
  state.type === McpGatewayStateType.SELECTABLE && state.selection?.listener
    ? {
        extensionName: state.selection.extensionName,
        extensionNamespace: state.selection.extensionNamespace,
        listener: state.selection.listener,
      }
    : undefined;

// Forbidden counts: permissions are only checked for an image that needs a gateway.
export const isGatewayRequired = (state: McpGatewayState): boolean =>
  state.type === McpGatewayStateType.SELECTABLE ||
  (state.type === McpGatewayStateType.BLOCKED &&
    state.reason.type !== McpGatewayBlockedReasonType.CHECK_FAILED);

export const canDeployWithGateway = (state: McpGatewayState): boolean =>
  state.type === McpGatewayStateType.NOT_APPLICABLE ||
  (state.type === McpGatewayStateType.SELECTABLE && !state.isCheckFailed && !!getGatewayRef(state));

export const getGatewayKey = (gateway: McpAvailableGateway): string =>
  `${gateway.extensionNamespace}/${gateway.extensionName}`;

export const getGatewayOptionDescription = (gateway: McpAvailableGateway): string => {
  const { listeners } = gateway.gateway;
  const namespace = `${NAMESPACE_LABEL}: ${gateway.gateway.namespace}`;
  return listeners.length === 1
    ? `${namespace}. ${LISTENER_LABEL}: ${listeners[0].name} (${listeners[0].hostname}).`
    : `${namespace}. ${LISTENERS_LABEL}: ${listeners.length}.`;
};
