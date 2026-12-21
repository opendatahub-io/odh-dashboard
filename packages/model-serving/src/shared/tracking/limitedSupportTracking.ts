import type { RuntimeResourceType } from './runtimeTelemetry';
import type { TrackEventFn } from './modelServingTrackingConstants';
import type { UnsupportedStatusDismissAction } from '../../components/UnsupportedStatusAcceptanceModal';

export enum LimitedSupportEvent {
  RISK_ACCEPTED = 'Model Serving Unsupported Runtime Risk Accepted',
  RISK_DISMISSED = 'Model Serving Unsupported Runtime Risk Dismissed',
}

type CommonResourceProperties = {
  runtimeResourceType: RuntimeResourceType;
  rhaiisVersion?: string;
};

export type RiskAcceptedProperties = CommonResourceProperties & {
  outcome: 'submit';
  success: true;
};

export type RiskDismissedProperties = CommonResourceProperties & {
  dismissAction: UnsupportedStatusDismissAction;
  outcome: 'cancel';
};

export const fireRiskAccepted = (
  trackEvent: TrackEventFn,
  properties: RiskAcceptedProperties,
): void => {
  trackEvent(LimitedSupportEvent.RISK_ACCEPTED, properties);
};

export const fireRiskDismissed = (
  trackEvent: TrackEventFn,
  properties: RiskDismissedProperties,
): void => {
  trackEvent(LimitedSupportEvent.RISK_DISMISSED, properties);
};
