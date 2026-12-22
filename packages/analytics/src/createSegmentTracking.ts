import { firePageEvent, fireTrackingEvent } from './segmentUtils';
import type { TrackEvent, TrackPageEvent, TrackingPageContext } from './types';

export type SegmentTrackingOptions = {
  clusterID: string | null;
  devMode: boolean;
  version: string;
  pageContext?: TrackingPageContext;
  /** Hosts can gate delivery independently of SDK initialization. Defaults to enabled. */
  enabled?: boolean;
};

/** Creates stable delivery callbacks that read current host policy and metadata per call. */
export const createSegmentTracking = (
  getOptions: () => SegmentTrackingOptions,
): {
  /** Returns true when Segment's track call returns without throwing synchronously. */
  trackEvent: (...args: Parameters<TrackEvent>) => boolean;
  trackPageEvent: TrackPageEvent;
} => ({
  trackEvent: (eventName, properties, eventOptions) => {
    const options = getOptions();
    if (options.enabled === false) {
      return false;
    }
    return fireTrackingEvent(eventName, properties, options, eventOptions);
  },
  trackPageEvent: () => {
    const options = getOptions();
    if (options.enabled !== false) {
      firePageEvent(options);
    }
  },
});
