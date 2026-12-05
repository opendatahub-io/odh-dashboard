/**
 * MCP deploy Segment event names and property types.
 *
 * Naming convention follows "What-noun Past-Tensed-verb".
 * Fire these using `useUserInteraction()` from `~/concepts/userInteraction`.
 */
import type { McpGatewayFieldState } from '~/odh/utils/mcpGatewaySelection';

export enum McpDeployTrackingEvent {
  GATEWAY_STATE_VIEWED = 'MCP Deploy Gateway State Viewed',
}

export type GatewayStateViewedProperties = {
  /** The MCP gateway field state shown in the deploy modal: single, multiple, unavailable or error. */
  state: McpGatewayFieldState;
  /** Readiness reason when no gateway can be used. */
  reason?: string;
  gatewayCount: number;
  source: 'catalog' | 'registry';
};
