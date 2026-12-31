import type { TrackEvent } from '@odh-dashboard/analytics/types';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import {
  MaaSEvents,
  ModelDeploymentMode,
  type ModelAsMaasPublishedProperties,
  PublishedAsMaasSource,
} from '~/app/types/event-tracking';

const DEPLOYMENT_WIZARD_PATH = '/ai-hub/models/deployments/deploy';

type MaaSPublishTrackingSession = {
  addedAsMaas: boolean;
  mode: ModelDeploymentMode;
  source: PublishedAsMaasSource;
  completed: boolean;
  submitAttempted: boolean;
  trackEvent: TrackEvent;
};

let session: MaaSPublishTrackingSession | null = null;

export const isDeploymentWizardPath = (pathname: string): boolean =>
  pathname.includes(DEPLOYMENT_WIZARD_PATH);

export const startMaaSPublishTrackingSession = (
  mode: ModelDeploymentMode,
  trackEvent: TrackEvent,
  source = PublishedAsMaasSource.MODEL_DEPLOYMENT_WIZARD,
): void => {
  if (!session) {
    session = {
      addedAsMaas: false,
      mode,
      source,
      completed: false,
      submitAttempted: false,
      trackEvent,
    };
  } else {
    // Keep completion state when the field's tracking dependencies change.
    session.mode = mode;
    session.source = source;
    session.trackEvent = trackEvent;
  }
};

export const updateMaaSPublishTrackingSession = (addedAsMaas: boolean): void => {
  if (session) {
    session.addedAsMaas = addedAsMaas;
  }
};

export const markMaaSPublishSubmitAttempted = (): void => {
  if (session) {
    session.submitAttempted = true;
  }
};

const buildProperties = (
  outcome: TrackingOutcome,
  success: boolean,
  overrides?: Partial<Pick<ModelAsMaasPublishedProperties, 'addedAsMaas' | 'mode'>>,
): ModelAsMaasPublishedProperties | undefined => {
  if (!session || session.completed) {
    return undefined;
  }
  return {
    outcome,
    success,
    source: session.source,
    addedAsMaas: overrides?.addedAsMaas ?? session.addedAsMaas,
    mode: overrides?.mode ?? session.mode,
  };
};

/**
 * Fires the Model as Maas Published event once per tracking session when the
 * Subscribed users field is active. Uses the callback stored in the active
 * session; with no session or an already-completed session, emits nothing.
 */
export const fireMaaSPublishTrackingEvent = (
  outcome: TrackingOutcome,
  success: boolean,
  overrides?: Partial<Pick<ModelAsMaasPublishedProperties, 'addedAsMaas' | 'mode'>>,
): void => {
  const properties = buildProperties(outcome, success, overrides);
  if (!properties || !session) {
    return;
  }
  const { trackEvent } = session;
  session = { ...session, completed: true };
  trackEvent(
    MaaSEvents.MODEL_AS_MAAS_PUBLISHED,
    properties satisfies ModelAsMaasPublishedProperties,
  );
};

/**
 * Ends the tracking session. On exit, records any unreported submit failure and,
 * for the wizard, records cancellation when there was no attempt.
 */
export const endMaaSPublishTrackingSession = (
  didExit: boolean,
  { trackCancel = true }: { trackCancel?: boolean } = {},
): void => {
  try {
    if (didExit && session && !session.completed) {
      if (session.submitAttempted) {
        fireMaaSPublishTrackingEvent(TrackingOutcome.submit, false);
      } else if (trackCancel) {
        fireMaaSPublishTrackingEvent(TrackingOutcome.cancel, false);
      }
    }
  } finally {
    session = null;
  }
};

/** Test-only: reset module session between tests. */
export const resetMaaSPublishTrackingSession = (): void => {
  session = null;
};
