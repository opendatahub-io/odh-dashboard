import * as React from 'react';
import {
  createSegmentTracking,
  fireIdentifyEvent,
  initSegment,
  redHatSegmentEndpoints,
  type SegmentConnectionOptions,
  usePageTracking,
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

const noop = () => undefined;
const disabledTracking: { trackEvent: TrackEvent; trackPageEvent: () => void } = {
  trackEvent: noop,
  trackPageEvent: noop,
};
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

export const RhaiiPageTracking: React.FC<{ trackPageEvent: TrackPageEvent }> = ({
  trackPageEvent,
}) => {
  const { pathname } = useLocation();
  usePageTracking(pathname, trackPageEvent);
  return null;
};

export const useRhaiiTracking = (): { tracking: typeof disabledTracking; ready: boolean } => {
  const session = useBootstrapState();
  const { pathname } = useLocation();
  const page = getPageContext(pathname);
  const clusterID = session.clusterID ?? null;
  const telemetryMetadata = React.useMemo(
    () => ({ clusterID, devMode: false, version: '' }),
    [clusterID],
  );
  const tracking = React.useMemo<typeof disabledTracking>(() => {
    const segmentTracking = createSegmentTracking(() => ({
      ...telemetryMetadata,
      pageContext: page,
    }));
    return {
      trackEvent: (event, properties, options) => {
        segmentTracking.trackEvent(event, properties, {
          pageContextPolicy: options?.pageContextPolicy ?? deploymentPageContext,
        });
      },
      trackPageEvent: segmentTracking.trackPageEvent,
    };
  }, [page, telemetryMetadata]);
  const [segmentConfig] = React.useState(getSegmentBuildConfig);
  const [segmentKey, setSegmentKey] = React.useState(segmentConfig.initialKey);
  const [initializedSession, setInitializedSession] = React.useState<typeof session>();

  React.useEffect(() => {
    if (!segmentConfig.fetchKey) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    void fetchSegmentKey(signal)
      .then((key) => {
        if (!signal.aborted) {
          setSegmentKey(key);
        }
      })
      .catch(noop);
    return () => controller.abort();
  }, [segmentConfig.fetchKey]);

  React.useEffect(() => {
    if (!segmentKey) {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    const initializeTracking = async () => {
      await initSegment({
        segmentKey,
        enabled: true,
        useQueryString: false,
        ...segmentConfig.endpoints,
      });
      signal.throwIfAborted();
      await identifySegmentSession(
        { userID: session.userID, isAdmin: session.isAdmin },
        telemetryMetadata,
        signal,
      );
      signal.throwIfAborted();
      setInitializedSession(session);
    };
    void initializeTracking().catch(noop);
    return () => controller.abort();
  }, [segmentConfig.endpoints, segmentKey, session, telemetryMetadata]);

  const ready = initializedSession === session;
  return { tracking: ready ? tracking : disabledTracking, ready };
};
