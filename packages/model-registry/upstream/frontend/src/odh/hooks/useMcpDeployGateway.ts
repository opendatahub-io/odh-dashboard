import React from 'react';
import { useUserInteraction } from '~/concepts/userInteraction';
import useMcpImageDeployReadiness from '~/odh/hooks/useMcpImageDeployReadiness';
import {
  GatewayStateViewedProperties,
  McpDeployTrackingEvent,
} from '~/odh/tracking/mcpDeployTracking';
import type {
  McpDeploymentGatewayRef,
  McpServerDeployReadiness,
} from '~/odh/types/mcpDeploymentTypes';
import {
  getGatewayFieldState,
  getUsableGateways,
  isGatewaySelectionLost,
  isListenerSelectionLost,
  McpGatewayFieldState,
  McpGatewaySelection,
  reconcileGatewaySelection,
  toGatewayRef,
} from '~/odh/utils/mcpGatewaySelection';

const TRACKED_GATEWAY_STATES: ReadonlySet<McpGatewayFieldState> = new Set([
  McpGatewayFieldState.SINGLE,
  McpGatewayFieldState.MULTIPLE,
  McpGatewayFieldState.UNAVAILABLE,
  McpGatewayFieldState.ERROR,
  McpGatewayFieldState.FORBIDDEN,
]);

export type McpDeployGateway = {
  state: McpGatewayFieldState;
  readiness: McpServerDeployReadiness | null;
  /** What is selected now, which differs from the user's choice once that choice is gone. */
  selection: McpGatewaySelection | undefined;
  /** What to deploy with; undefined when the image needs no gateway or none is chosen yet. */
  gatewayRef: McpDeploymentGatewayRef | undefined;
  /** Deploying has to wait for the check, a usable gateway or a choice. */
  isBlocking: boolean;
  isSelectionLost: boolean;
  isListenerLost: boolean;
  select: (selection: McpGatewaySelection) => void;
  /** The user has seen that the selection changed and accepts what is selected now. */
  acceptSelection: () => void;
};

/**
 * The MCP gateway an image deployed to a project has to use, and the user's choice among the
 * usable ones. Nothing is checked until both the project and the image are given.
 */
const useMcpDeployGateway = (
  namespace: string | undefined,
  image: string | undefined,
  source: GatewayStateViewedProperties['source'],
): McpDeployGateway => {
  const [chosen, setChosen] = React.useState<McpGatewaySelection>();
  const [readiness, readinessLoaded, readinessError] = useMcpImageDeployReadiness(namespace, image);
  const isChecked = !!namespace && !!image;
  const state = isChecked
    ? getGatewayFieldState(readiness, readinessLoaded, readinessError)
    : McpGatewayFieldState.LOADING;
  const gateways = React.useMemo(() => getUsableGateways(readiness), [readiness]);
  const selection = React.useMemo(
    () => reconcileGatewaySelection(chosen, gateways),
    [chosen, gateways],
  );
  const acceptSelection = React.useCallback(() => setChosen(selection), [selection]);
  const hasUsableGateway =
    state === McpGatewayFieldState.SINGLE || state === McpGatewayFieldState.MULTIPLE;
  const gatewayRef = React.useMemo(
    () => (hasUsableGateway ? toGatewayRef(selection) : undefined),
    [hasUsableGateway, selection],
  );
  const isBlocking =
    (state === McpGatewayFieldState.LOADING && isChecked) ||
    state === McpGatewayFieldState.ERROR ||
    state === McpGatewayFieldState.FORBIDDEN ||
    state === McpGatewayFieldState.UNAVAILABLE ||
    (hasUsableGateway && !gatewayRef);

  const { trackSimpleEvent } = useUserInteraction();
  const trackedStatesRef = React.useRef(new Set<string>());
  const gatewayCount = gateways.length;
  const unavailableReason =
    state === McpGatewayFieldState.UNAVAILABLE ? readiness?.reason : undefined;
  React.useEffect(() => {
    if (!TRACKED_GATEWAY_STATES.has(state)) {
      return;
    }
    const key = `${state}:${unavailableReason ?? ''}`;
    if (trackedStatesRef.current.has(key)) {
      return;
    }
    trackedStatesRef.current.add(key);
    const properties: GatewayStateViewedProperties = {
      state,
      reason: unavailableReason,
      gatewayCount,
      source,
    };
    trackSimpleEvent(McpDeployTrackingEvent.GATEWAY_STATE_VIEWED, properties);
  }, [state, unavailableReason, gatewayCount, source, trackSimpleEvent]);

  const isSelectionLost = isGatewaySelectionLost(chosen, gateways);
  const isListenerLost = isListenerSelectionLost(chosen, gateways);
  return React.useMemo(
    () => ({
      state,
      readiness,
      selection,
      gatewayRef,
      isBlocking,
      isSelectionLost,
      isListenerLost,
      select: setChosen,
      acceptSelection,
    }),
    [
      state,
      readiness,
      selection,
      gatewayRef,
      isBlocking,
      isSelectionLost,
      isListenerLost,
      acceptSelection,
    ],
  );
};

export default useMcpDeployGateway;
