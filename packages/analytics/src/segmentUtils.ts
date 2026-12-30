import { getDefaultPageContext } from '@segment/analytics-page-tools';
import type { AnalyticsBrowser } from '@segment/analytics-next';
import type {
  IdentifyEventProperties,
  PageContextPolicy,
  TrackEventOptions,
  TrackingPageContext,
} from './types';

declare global {
  interface Window {
    clusterID?: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    analytics?: any;
  }
}

// eslint-disable-next-line @typescript-eslint/ban-types
export type BaseTrackingEventProperties = {};

export const computeAnonymousUserId = async (username: string): Promise<string> => {
  const buffer = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(username));
  const array = Array.from(new Uint8Array(buffer));
  return array.map((b) => b.toString(16).padStart(2, '0')).join('');
};

export type IdentifyTraits = {
  isAdmin: boolean;
  canCreateProjects?: boolean;
  clusterID?: string;
};

const PAGE_CONTEXT_KEYS: ReadonlyArray<keyof TrackingPageContext> = [
  'path',
  'referrer',
  'search',
  'title',
  'url',
];

const isCompletePageContext = (
  page: TrackingPageContext | undefined,
): page is TrackingPageContext =>
  !!page && PAGE_CONTEXT_KEYS.every((key) => typeof page[key] === 'string');

export const resolveTrackPageContext = (policy: PageContextPolicy): TrackingPageContext => {
  const page = policy(getDefaultPageContext());
  if (!isCompletePageContext(page)) {
    throw new Error('Page-context policies must return all page fields as strings');
  }
  return page;
};

/**
 * Whether the Segment SDK is initialized and can accept events. Delivery silently drops
 * events while it is unavailable, so callers that persist a deduplication window should
 * consult this first to avoid suppressing a later occurrence that would be delivered.
 */
export const isSegmentReady = (): boolean => Boolean(window.analytics);

type SegmentReadyListener = () => void;

/** Listeners waiting for the SDK to become available; released once it initializes. */
const segmentReadyListeners = new Set<SegmentReadyListener>();

/**
 * Runs `listener` when the Segment SDK can accept events: immediately if it is already
 * initialized, otherwise once when it initializes. Callers that buffer work until delivery is
 * possible use this instead of polling {@link isSegmentReady}. Returns an unsubscribe function.
 */
export const subscribeToSegmentReady = (listener: SegmentReadyListener): (() => void) => {
  if (isSegmentReady()) {
    listener();
    return () => undefined;
  }
  segmentReadyListeners.add(listener);
  return () => {
    segmentReadyListeners.delete(listener);
  };
};

/**
 * Signals that the SDK is initialized and releases work buffered while it was unavailable.
 * Called by `initSegment` once the client is installed; a host that assigns `window.analytics`
 * itself must call this too, or buffers that wait on readiness will not drain.
 */
export const notifySegmentReady = (): void => {
  const listeners = [...segmentReadyListeners];
  segmentReadyListeners.clear();
  listeners.forEach((listener) => listener());
};

const deliverEvent = (send: () => unknown): boolean => {
  try {
    void Promise.resolve(send()).catch(() => undefined);
    return true;
  } catch {
    // SDK delivery is best effort and must not interrupt the user's action.
    return false;
  }
};

export const fireTrackingEvent = (
  eventName: string,
  properties: BaseTrackingEventProperties,
  params: { clusterID: string | null; devMode: boolean; version: string },
  options?: TrackEventOptions,
): boolean => {
  const { clusterID, devMode, version } = params;
  if (devMode) {
    /* eslint-disable-next-line no-console */
    console.log(
      `Telemetry event triggered: ${eventName} - ${JSON.stringify(
        properties,
      )} for version ${version}`,
    );
    if (eventName === 'page' || eventName === 'identify') {
      window.alert('Got a page or identify event. Must not happen');
    }
  } else if (window.analytics) {
    const page = options?.pageContextPolicy && resolveTrackPageContext(options.pageContextPolicy);
    const clusterProps = clusterID === null ? {} : { clusterID };
    return deliverEvent(() =>
      window.analytics.track(
        eventName,
        { ...properties, ...clusterProps },
        {
          app: { version },
          ...(page ? { page } : {}),
        },
      ),
    );
  }
  return false;
};

export const firePageEvent = (params: {
  clusterID: string | null;
  devMode: boolean;
  version: string;
  pageContext?: TrackingPageContext;
}): void => {
  const { clusterID, devMode, version, pageContext } = params;
  if (devMode) {
    /* eslint-disable-next-line no-console */
    console.log(`Page event triggered for version ${version} : ${window.location.pathname}`);
  } else if (window.analytics) {
    const clusterProps = clusterID === null ? {} : { clusterID };
    const context = { app: { version }, ...(pageContext && { page: pageContext }) };
    // Segment copies browser page fields into both the context and the event properties.
    deliverEvent(() =>
      window.analytics.page(undefined, { ...pageContext, ...clusterProps }, context),
    );
  }
};

export const fireIdentifyEvent = (
  properties: IdentifyEventProperties,
  params: { clusterID: string | null; devMode: boolean; pageContext?: TrackingPageContext },
): void => {
  const { clusterID, devMode, pageContext } = params;
  if (devMode) {
    /* eslint-disable-next-line no-console */
    console.log(`Identify event triggered: ${JSON.stringify(properties)}`);
  } else if (window.analytics) {
    const clusterProps = clusterID === null ? {} : { clusterID };
    const projectTraits =
      properties.canCreateProjects === undefined
        ? {}
        : { canCreateProjects: properties.canCreateProjects };
    const traits: IdentifyTraits = {
      isAdmin: properties.isAdmin,
      ...clusterProps,
      ...projectTraits,
    };
    const contextArgs = pageContext ? [{ page: pageContext }] : [];
    deliverEvent(() => window.analytics.identify(properties.userID, traits, ...contextArgs));
  }
};

/** Waits for the SDK and reconciles stored identity before sending Identify. */
export const identifySegmentSession = async (
  properties: IdentifyEventProperties,
  params: Parameters<typeof fireIdentifyEvent>[1],
  signal: AbortSignal,
): Promise<void> => {
  const client: AnalyticsBrowser = window.analytics;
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
    fireIdentifyEvent(properties, params);
  }
};
