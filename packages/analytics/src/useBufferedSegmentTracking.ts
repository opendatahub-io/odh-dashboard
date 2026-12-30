import * as React from 'react';
import { createSegmentTracking, type SegmentTrackingOptions } from './createSegmentTracking';
import { firePageEvent, resolveTrackPageContext } from './segmentUtils';
import type { PageContextPolicy, TrackEvent, TrackPageEvent, TrackingPageContext } from './types';

const MAX_PENDING_PAGE_EVENTS = 32;
const MAX_PENDING_TRACK_EVENTS = 32;

type BufferedSegmentTrackingOptions = {
  /**
   * Omit to disable tracking. Keep the callback stable for the lifetime of a session
   * and return true once it can deliver events.
   */
  initialize?: (signal: AbortSignal) => Promise<boolean>;
  metadata: Pick<SegmentTrackingOptions, 'clusterID' | 'devMode' | 'version'>;
  getPageContext: () => TrackingPageContext;
  defaultTrackPageContextPolicy: PageContextPolicy;
};

export const useBufferedSegmentTracking = ({
  initialize,
  metadata,
  getPageContext,
  defaultTrackPageContextPolicy,
}: BufferedSegmentTrackingOptions): { trackEvent: TrackEvent; trackPageEvent: TrackPageEvent } => {
  const startup = React.useMemo<{
    status: 'disabled' | 'loading' | 'ready';
    pending: (() => void)[];
    pendingTrackCount: number;
    pendingPageCount: number;
    lastPendingPageIndex: number;
  }>(
    () => ({
      status: initialize ? 'loading' : 'disabled',
      pending: [],
      pendingTrackCount: 0,
      pendingPageCount: 0,
      lastPendingPageIndex: 0,
    }),
    [initialize],
  );

  React.useEffect(() => {
    if (!initialize) {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    startup.status = 'loading';
    const stopTracking = () => {
      startup.status = 'disabled';
      startup.pending.length = 0;
      startup.pendingTrackCount = 0;
      startup.pendingPageCount = 0;
      startup.lastPendingPageIndex = 0;
    };
    const initializeTracking = async () => {
      const ready = await initialize(signal);
      signal.throwIfAborted();
      if (!ready) {
        stopTracking();
        return;
      }
      startup.status = 'ready';
      startup.pending.splice(0).forEach((send) => send());
    };
    void initializeTracking().catch(() => {
      if (!signal.aborted) {
        stopTracking();
      }
    });
    return () => {
      controller.abort();
      stopTracking();
    };
  }, [initialize, startup]);

  return React.useMemo(() => {
    const segmentTracking = createSegmentTracking(() => metadata);
    return {
      trackPageEvent: () => {
        const page = { ...getPageContext() };
        const sendPage = () => firePageEvent({ ...metadata, pageContext: page });
        if (startup.status === 'ready') {
          sendPage();
        } else if (startup.status === 'loading') {
          if (startup.pendingPageCount === MAX_PENDING_PAGE_EVENTS) {
            // Append the replacement after any Track events captured since the previous page.
            startup.pending.splice(startup.lastPendingPageIndex, 1);
          } else {
            startup.pendingPageCount += 1;
          }
          startup.lastPendingPageIndex = startup.pending.length;
          startup.pending.push(sendPage);
        }
      },
      trackEvent: (event, properties, options) => {
        const { status } = startup;
        const policy = options?.pageContextPolicy ?? defaultTrackPageContextPolicy;
        if (status === 'ready') {
          segmentTracking.trackEvent(event, properties, { pageContextPolicy: policy });
          return;
        }
        if (status !== 'loading' || startup.pendingTrackCount >= MAX_PENDING_TRACK_EVENTS) {
          return;
        }
        try {
          const context = { ...resolveTrackPageContext(policy) };
          const eventProperties = { ...properties };
          startup.pending.push(() =>
            segmentTracking.trackEvent(event, eventProperties, {
              pageContextPolicy: () => context,
            }),
          );
          startup.pendingTrackCount += 1;
        } catch {
          // An invalid telemetry payload must never interrupt navigation.
        }
      },
    };
  }, [defaultTrackPageContextPolicy, getPageContext, metadata, startup]);
};
