export enum McpDeployTrackingEvent {
  GATEWAY_STATE_VIEWED = 'MCP Deploy Gateway State Viewed',
}

export enum TrackedGatewayState {
  SINGLE = 'single',
  MULTIPLE = 'multiple',
  UNAVAILABLE = 'unavailable',
  ERROR = 'error',
  FORBIDDEN = 'forbidden',
}

export type GatewayStateViewedProperties = {
  state: TrackedGatewayState;
  reason?: string;
  gatewayCount: number;
  source: 'catalog' | 'registry';
};
