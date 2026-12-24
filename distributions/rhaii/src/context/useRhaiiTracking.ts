import * as React from 'react';
import {
  identifySegmentSession,
  initSegment,
  redHatSegmentEndpoints,
  useBufferedSegmentTracking,
  type SegmentConnectionOptions,
} from '@odh-dashboard/analytics';
import type {
  PageContextPolicy,
  TrackEvent,
  TrackPageEvent,
  TrackingPageContext,
} from '@odh-dashboard/analytics/types';
import { useLocation } from 'react-router-dom';
import { useBootstrapState } from './AppBootstrapProvider';
import { useRhaiiPageContext } from './useRhaiiPageContext';
import { DEPLOYMENTS_PATH } from '../routes';
import { isRecord } from '../utils/typeGuards';

const pageContext = (path: string, title: string): TrackingPageContext => ({
  path,
  url: path,
  title,
  referrer: '',
  search: '',
});
const dashboardPage = pageContext('/', 'Dashboard');
const deploymentPageContext: PageContextPolicy = () =>
  pageContext(DEPLOYMENTS_PATH, 'Model deployments');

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
  const initialize = React.useCallback(
    async (signal: AbortSignal) => {
      const segmentKey = segmentConfig.fetchKey
        ? await fetchSegmentKey(signal)
        : segmentConfig.initialKey;
      signal.throwIfAborted();
      if (!segmentKey) {
        return false;
      }
      await initSegment({
        segmentKey,
        enabled: true,
        useQueryString: false,
        ...segmentConfig.endpoints,
      });
      signal.throwIfAborted();
      const { userID, isAdmin } = session;
      await identifySegmentSession(
        { userID, isAdmin },
        { ...telemetryMetadata, pageContext: dashboardPage },
        signal,
      );
      return true;
    },
    [segmentConfig, session, telemetryMetadata],
  );
  const { path, title } = useRhaiiPageContext(pathname) ?? dashboardPage;
  const getCurrentPageContext = React.useCallback(() => pageContext(path, title), [path, title]);
  const tracking = useBufferedSegmentTracking({
    initialize: canInitialize ? initialize : undefined,
    metadata: telemetryMetadata,
    getPageContext: getCurrentPageContext,
    defaultTrackPageContextPolicy: deploymentPageContext,
  });

  const { trackPageEvent } = tracking;
  React.useEffect(() => {
    trackPageEvent();
  }, [pathname, trackPageEvent]);

  return tracking;
};
