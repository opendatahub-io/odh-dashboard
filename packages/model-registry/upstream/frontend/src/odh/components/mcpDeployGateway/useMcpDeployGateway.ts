import React from 'react';
import { useUserInteraction } from '~/concepts/userInteraction';
import useMcpImageDeployReadiness from '~/odh/hooks/useMcpImageDeployReadiness';
import {
  GatewayStateViewedProperties,
  McpDeployTrackingEvent,
  TrackedGatewayState,
} from '~/odh/tracking/mcpDeployTracking';
import {
  McpGatewayBlockedReasonType,
  McpGatewayStateType,
} from '~/odh/components/mcpDeployGateway/const';
import {
  chooseGateway,
  getGatewayState,
  isGatewayRequired,
  isGatewaySetupMissing,
  McpGatewayChoice,
  McpGatewaySelection,
  McpGatewayState,
  reconcileGatewayChoice,
} from './utils';

export type McpDeployGateway = {
  state: McpGatewayState;
  select: (selection: McpGatewaySelection) => void;
  refresh: () => void;
};

const NO_CHOICE: McpGatewayChoice = {};

const TRACKED_BLOCKED_REASON: Record<McpGatewayBlockedReasonType, TrackedGatewayState> = {
  [McpGatewayBlockedReasonType.UNAVAILABLE]: TrackedGatewayState.UNAVAILABLE,
  [McpGatewayBlockedReasonType.FORBIDDEN]: TrackedGatewayState.FORBIDDEN,
  [McpGatewayBlockedReasonType.CHECK_FAILED]: TrackedGatewayState.ERROR,
};

const toTrackedState = (state: McpGatewayState): TrackedGatewayState | undefined => {
  if (state.type === McpGatewayStateType.SELECTABLE) {
    if (state.isCheckFailed) {
      return TrackedGatewayState.ERROR;
    }
    return state.gateways.length === 1 ? TrackedGatewayState.SINGLE : TrackedGatewayState.MULTIPLE;
  }
  if (state.type !== McpGatewayStateType.BLOCKED) {
    return undefined;
  }
  return TRACKED_BLOCKED_REASON[state.reason.type];
};

const useMcpDeployGateway = (
  namespace: string | undefined,
  image: string | undefined,
  source: GatewayStateViewedProperties['source'],
): McpDeployGateway => {
  const [choice, setChoice] = React.useState(NO_CHOICE);
  const [readiness, loaded, error, refresh] = useMcpImageDeployReadiness(namespace, image);
  const isChecked = !!namespace && !!image;
  // Whether a gateway is needed depends on the image alone, not on the project.
  const [gatedImage, setGatedImage] = React.useState<string>();
  const state = React.useMemo(
    () =>
      getGatewayState(
        isChecked ? { readiness, loaded, error } : undefined,
        choice,
        !!image && image === gatedImage,
      ),
    [isChecked, readiness, loaded, error, choice, image, gatedImage],
  );
  if (isGatewayRequired(state) && gatedImage !== image) {
    setGatedImage(image);
  }
  const gateways = state.type === McpGatewayStateType.SELECTABLE ? state.gateways : undefined;
  // An answer that no gateway is usable is an empty list, not a missing one.
  const usableGateways =
    gateways ??
    (state.type === McpGatewayStateType.BLOCKED && isGatewaySetupMissing(state.reason)
      ? []
      : undefined);

  // Kept in state, not derived: a loss must outlast the gateway list that caused it.
  const keptChoice = usableGateways ? reconcileGatewayChoice(choice, usableGateways) : choice;
  if (keptChoice !== choice) {
    setChoice(keptChoice);
  }

  const select = React.useCallback(
    (selection: McpGatewaySelection) => setChoice(chooseGateway(selection, gateways ?? [])),
    [gateways],
  );

  const { trackSimpleEvent } = useUserInteraction();
  const trackedStatesRef = React.useRef(new Set<string>());
  const trackedState = toTrackedState(state);
  // A failed check counts no gateways, also while those of the last answer stay on offer.
  const gatewayCount =
    trackedState === TrackedGatewayState.ERROR || !gateways ? 0 : gateways.length;
  const unavailableReason =
    state.type === McpGatewayStateType.BLOCKED &&
    state.reason.type === McpGatewayBlockedReasonType.UNAVAILABLE
      ? state.reason.reason
      : undefined;
  React.useEffect(() => {
    if (!trackedState) {
      return;
    }
    const key = `${trackedState}:${unavailableReason ?? ''}`;
    if (trackedStatesRef.current.has(key)) {
      return;
    }
    trackedStatesRef.current.add(key);
    const properties: GatewayStateViewedProperties = {
      state: trackedState,
      reason: unavailableReason,
      gatewayCount,
      source,
    };
    trackSimpleEvent(McpDeployTrackingEvent.GATEWAY_STATE_VIEWED, properties);
  }, [trackedState, unavailableReason, gatewayCount, source, trackSimpleEvent]);

  return React.useMemo(() => ({ state, select, refresh }), [state, select, refresh]);
};

export default useMcpDeployGateway;
