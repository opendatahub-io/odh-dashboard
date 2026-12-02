/**
 * MCP deploy Segment event names and property types.
 *
 * Naming convention follows "What-noun Past-Tensed-verb".
 * Fire these using `useUserInteraction()` from `~/concepts/userInteraction`.
 */
export enum McpDeployTrackingEvent {
  GATEWAY_STATE_VIEWED = 'MCP Deploy Gateway State Viewed',
}

export type TrackedGatewayState = 'single' | 'multiple' | 'unavailable' | 'error' | 'forbidden';

export type GatewayStateViewedProperties = {
  state: TrackedGatewayState;
  /** Readiness reason when no gateway can be used. */
  reason?: string;
  gatewayCount: number;
  source: 'catalog' | 'registry';
};
