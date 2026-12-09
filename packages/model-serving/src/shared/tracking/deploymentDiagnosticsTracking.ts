import type { TrackEvent, TrackEventOptions } from '@odh-dashboard/analytics/types';
import { ModelDeploymentState } from '../types';

export const DeploymentDiagnosticsEvent = {
  EVENTS_TAB_SELECTED: 'Model Deploying Status Events Tab Selected',
  LOGS_TAB_SELECTED: 'Model Deploying Status Logs Tab Selected',
  EVENT_SEVERITY_FILTER_CHANGED: 'Model Serving Event Severity Filter Changed',
  EVENT_AUTO_REFRESH_TOGGLED: 'Model Serving Event Auto-refresh Toggled',
  LOG_SELECTOR_OPENED: 'Model Serving Log Selector Opened',
  LOG_TARGET_CHANGED: 'Model Serving Log Target Changed',
  LOG_INSTANCE_SELECTED: 'Model Serving Log Instance Selected',
  LOG_REFRESH_CLICKED: 'Model Serving Log Refresh Clicked',
  LOG_SNAPSHOT_DOWNLOAD_CLICKED: 'Model Serving Log Snapshot Download Clicked',
} as const;

type TabProperties = {
  deploymentKind: 'InferenceService' | 'LLMInferenceService' | 'unknown';
  primaryDeploymentStatus: ModelDeploymentState;
};
type LogInstance = 'current' | 'previous';
export type LogTargetSelector = 'pod' | 'container';
export type LogSelector = LogTargetSelector | 'instance';

export type DiagnosticsTrackingPayloads = {
  [DeploymentDiagnosticsEvent.EVENTS_TAB_SELECTED]: TabProperties;
  [DeploymentDiagnosticsEvent.LOGS_TAB_SELECTED]: TabProperties;
  [DeploymentDiagnosticsEvent.EVENT_SEVERITY_FILTER_CHANGED]: {
    severity: 'all' | 'warning' | 'normal';
  };
  [DeploymentDiagnosticsEvent.EVENT_AUTO_REFRESH_TOGGLED]: { enabled: boolean };
  [DeploymentDiagnosticsEvent.LOG_SELECTOR_OPENED]: {
    selector: LogSelector;
    hasMultipleOptions: boolean;
  };
  [DeploymentDiagnosticsEvent.LOG_TARGET_CHANGED]: { selector: LogTargetSelector };
  [DeploymentDiagnosticsEvent.LOG_INSTANCE_SELECTED]: { instance: LogInstance };
  [DeploymentDiagnosticsEvent.LOG_REFRESH_CLICKED]: {
    instance: LogInstance;
    newOutputIndicated: boolean;
  };
  [DeploymentDiagnosticsEvent.LOG_SNAPSHOT_DOWNLOAD_CLICKED]: { instance: LogInstance };
};

export const getDiagnosticsTabProperties = (kind: unknown, status: unknown): TabProperties => ({
  deploymentKind: kind === 'InferenceService' || kind === 'LLMInferenceService' ? kind : 'unknown',
  primaryDeploymentStatus:
    Object.values(ModelDeploymentState).find((state) => state === status) ??
    ModelDeploymentState.UNKNOWN,
});

const diagnosticsTrackingOptions: TrackEventOptions = {
  pageContextPolicy: () => ({
    path: '/ai-hub/models/deployments',
    url: '/ai-hub/models/deployments',
    title: 'Model deployment diagnostics',
    search: '',
    referrer: '',
  }),
};

export const fireDeploymentDiagnosticsEvent = <E extends keyof DiagnosticsTrackingPayloads>(
  trackEvent: TrackEvent,
  event: E,
  properties: DiagnosticsTrackingPayloads[E],
): void => {
  try {
    trackEvent(event, properties, diagnosticsTrackingOptions);
  } catch {
    // Analytics must never block the user interaction being tracked.
  }
};
