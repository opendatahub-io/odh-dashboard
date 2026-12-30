import { AnalyticsBrowser } from '@segment/analytics-next';
import { notifySegmentReady } from './segmentUtils';

export type SegmentConnectionOptions = {
  /** Full base URL of the Segment CDN serving source settings and integrations. */
  cdnURL: string;
  /** Segment ingestion host and path, without the URL scheme. */
  apiHost: string;
  /** Protocol for ingestion requests; defaults to HTTPS. */
  protocol?: 'http' | 'https';
};

export const redHatSegmentEndpoints = {
  cdnURL: 'https://console.redhat.com/connections/cdn',
  apiHost: 'console.redhat.com/connections/api/v1',
} satisfies SegmentConnectionOptions;

export type InitSegmentOptions = SegmentConnectionOptions & {
  /** Segment write key; an empty value skips initialization. */
  segmentKey: string;
  /** Whether to initialize the SDK; false leaves any existing client unchanged. */
  enabled: boolean;
  /** Whether Segment should process analytics parameters in the page URL. */
  useQueryString?: boolean;
};

export const initSegment = async (props: InitSegmentOptions): Promise<void> => {
  const { segmentKey, enabled, cdnURL, apiHost, protocol = 'https', useQueryString } = props;
  if (!enabled || !segmentKey) {
    return;
  }
  const queryStringOptions = useQueryString === undefined ? {} : { useQueryString };
  window.analytics = AnalyticsBrowser.load(
    {
      writeKey: segmentKey,
      cdnURL,
    },

    {
      ...queryStringOptions,
      integrations: {
        'Segment.io': {
          apiHost,
          protocol,
        },
      },
    },
  );
  // The client can accept events now. Buffers waiting on readiness (for example CSP
  // violations captured before startup) drain here rather than waiting for another event.
  notifySegmentReady();
};
