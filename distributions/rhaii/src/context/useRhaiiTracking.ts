import * as React from 'react';
import {
  createSegmentTracking,
  fireIdentifyEvent,
  firePageEvent,
  initSegment,
  redHatSegmentEndpoints,
  resolveTrackPageContext,
  type SegmentConnectionOptions,
} from '@odh-dashboard/analytics';
import type {
  IdentifyEventProperties,
  PageContextPolicy,
  TrackEvent,
  TrackPageEvent,
  TrackingPageContext,
} from '@odh-dashboard/analytics/types';
import { useLocation } from 'react-router-dom';
import { useBootstrapState } from './AppBootstrapProvider';
import { DEPLOYMENTS_PATH, MODELS_PATH } from '../routes';
import { isRecord } from '../utils/typeGuards';

const pageContext = (path: string, title: string): TrackingPageContext => ({
  path,
  url: path,
  title,
  referrer: '',
  search: '',
});
const dashboardPage = pageContext('/', 'Dashboard');
const modelsPage = pageContext(MODELS_PATH, 'Models');
const deploymentsPage = pageContext(DEPLOYMENTS_PATH, 'Model deployments');
const deploymentPageContext: PageContextPolicy = () => deploymentsPage;
const MAX_PENDING_PAGE_EVENTS = 32;
const MAX_PENDING_TRACK_EVENTS = 32;

const getPageContext = (pathname: string): TrackingPageContext => {
  if (pathname === DEPLOYMENTS_PATH || pathname.startsWith(`${DEPLOYMENTS_PATH}/`)) {
    return deploymentsPage;
  }
  return pathname === MODELS_PATH ? modelsPage : dashboardPage;
};

const API_SEGMENT_KEY_PATH = '/api/segment-key';

const getSegmentBuildConfig = (): {
  fetchKey: boolean;
  initialKey: string;
  endpoints: SegmentConnectionOptions;
} => {
  const isTiltBuild = process.env.RHAII_TILT_BUILD === 'true';
  const localOrigin = isTiltBuild ? process.env.RHAII_TILT_SEGMENT_URL : '';
  if (!localOrigin) {
    return { fetchKey: !isTiltBuild, initialKey: '', endpoints: redHatSegmentEndpoints };
  }

  const url = new URL(localOrigin);
  return {
    fetchKey: false,
    initialKey: process.env.RHAII_TILT_SEGMENT_KEY ?? '',
    endpoints: {
      cdnURL: url.origin,
      apiHost: `${url.host}/v1`,
      protocol: url.protocol === 'http:' ? 'http' : 'https',
    },
  };
};

const fetchSegmentKey = async (signal: AbortSignal): Promise<string> => {
  const response = await fetch(API_SEGMENT_KEY_PATH, { signal });
  if (!response.ok) {
    return '';
  }
  const body: unknown = await response.json();
  if (!isRecord(body) || body.enabled !== true || typeof body.segmentKey !== 'string') {
    return '';
  }
  return body.segmentKey.trim();
};

type SegmentSessionClient = {
  user: () => { id: () => string | null; traits: (traits: Record<string, never>) => void };
  reset: () => void;
};

const identifySegmentSession = async (
  properties: IdentifyEventProperties,
  params: { clusterID: string | null; devMode: boolean },
  signal: AbortSignal,
): Promise<void> => {
  const client: PromiseLike<[SegmentSessionClient, unknown]> = window.analytics;
  const [sdk] = await client;
  signal.throwIfAborted();

  const user = sdk.user();
  const previousID = user.id();
  if (previousID && previousID !== properties.userID) {
    sdk.reset();
  }
  if (properties.userID) {
    // Identify merges stored traits for the same user. Send only the current session's traits.
    user.traits({});
    fireIdentifyEvent(properties, { ...params, pageContext: dashboardPage });
  }
};

export const useRhaiiTracking = (): { trackEvent: TrackEvent; trackPageEvent: TrackPageEvent } => {
  const session = useBootstrapState();
  const { pathname } = useLocation();
  const clusterID = session.clusterID ?? null;
  const telemetryMetadata = React.useMemo(
    () => ({ clusterID, devMode: false, version: '' }),
    [clusterID],
  );
  const [segmentConfig] = React.useState(getSegmentBuildConfig);
  const canInitialize = segmentConfig.fetchKey || Boolean(segmentConfig.initialKey);
  const startup = React.useMemo<{
    session: typeof session;
    status: 'disabled' | 'loading' | 'ready';
    pending: (() => void)[];
    pendingTrackCount: number;
    pendingPageCount: number;
    lastPendingPageIndex: number;
  }>(
    () => ({
      session,
      status: canInitialize ? 'loading' : 'disabled',
      pending: [],
      pendingTrackCount: 0,
      pendingPageCount: 0,
      lastPendingPageIndex: 0,
    }),
    [canInitialize, session],
  );
  const tracking = React.useMemo<ReturnType<typeof useRhaiiTracking>>(() => {
    const segmentTracking = createSegmentTracking(() => telemetryMetadata);
    return {
      trackPageEvent: () => {
        const page = getPageContext(pathname);
        const sendPage = () => firePageEvent({ ...telemetryMetadata, pageContext: page });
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
        const policy = options?.pageContextPolicy ?? deploymentPageContext;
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
  }, [pathname, startup, telemetryMetadata]);

  React.useEffect(() => {
    if (!canInitialize) {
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
      const segmentKey = segmentConfig.fetchKey
        ? await fetchSegmentKey(signal)
        : segmentConfig.initialKey;
      signal.throwIfAborted();
      if (!segmentKey) {
        stopTracking();
        return;
      }
      await initSegment({
        segmentKey,
        enabled: true,
        useQueryString: false,
        ...segmentConfig.endpoints,
      });
      signal.throwIfAborted();
      const { userID, isAdmin } = startup.session;
      await identifySegmentSession({ userID, isAdmin }, telemetryMetadata, signal);
      signal.throwIfAborted();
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
  }, [canInitialize, segmentConfig, startup, telemetryMetadata]);

  const { trackPageEvent } = tracking;
  React.useEffect(() => {
    trackPageEvent();
  }, [trackPageEvent]);

  return tracking;
};
