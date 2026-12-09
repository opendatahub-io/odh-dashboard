/**
 * Browser-side Content-Security-Policy violation capture.
 *
 * The dashboard ships a Content-Security-Policy with its document (enforcing or
 * Report-Only, depending on `CSP_MODE`), and there is no server-side collector: the
 * gateway runs `ext_authz` on every request, so unauthenticated browser reports sent
 * to a same-origin endpoint would be rejected. Violations are therefore captured in
 * the browser, logged to the console, and forwarded through the host tracking adapter
 * so they carry the same cluster/version context as the dashboard's other events.
 *
 * Outside development a violation is forwarded once per unique violation (disposition +
 * effective directive + blocked origin: scheme + host) per browser per 24 hours, and only
 * once the Segment SDK is available: a violation raised before the SDK initializes is held
 * and forwarded when the SDK signals readiness, so a startup-only violation is not stranded.
 * The first failing path is sent as `blockedURI`; later paths on the same origin are
 * throttled. In development every violation is logged. Segment is also skipped for
 * Puppeteer `pptr` sourceFiles so automation injection noise does not reach product
 * telemetry. URLs are stripped of query strings, fragments and credentials before
 * transmission. See docs/content-security-policy.md.
 */

import { isSegmentReady, subscribeToSegmentReady } from '@odh-dashboard/analytics';
import { segmentTracking } from '#~/concepts/analyticsTracking/segmentIOUtils';

export const CSP_VIOLATION_SEGMENT_EVENT = 'CSP Violation';
export const CSP_VIOLATION_STORAGE_KEY = 'odh-csp-violation-reported';
export const CSP_VIOLATION_THROTTLE_MS = 24 * 60 * 60 * 1000;

const SAMPLE_MAX_LENGTH = 256;
const NON_NETWORK_SCHEMES = ['inline', 'eval', 'wasm-eval', 'data', 'blob', 'filesystem'];

export type CspViolationReport = {
  effectiveDirective: string;
  blockedURI: string;
  blockedHost: string;
  disposition: string;
  pagePath: string;
  sourceFile: string;
  lineNumber: number;
  columnNumber: number;
  sample: string;
  referrer: string;
  policy: string;
};

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

type ReporterOptions = {
  documentRef?: Document;
  windowRef?: Window;
  storage?: StorageLike | null;
  now?: () => number;
};

const parseUrl = (raw: string, base: string): URL | null => {
  if (!raw) {
    return null;
  }
  try {
    return new URL(raw, base);
  } catch {
    return null;
  }
};

/** Reported instead of an unparseable URL, which may still carry credentials. */
export const INVALID_URL_MARKER = 'invalid';

/** Puppeteer labels injected scripts `pptr` / `pptr:…`; do not resolve those onto the page origin. */
export const isPuppeteerSourceFile = (raw: string): boolean => {
  const lower = raw.toLowerCase();
  return lower === 'pptr' || lower.startsWith('pptr:');
};

/**
 * Drops credentials, query string and fragment. Relative input resolves against the
 * page origin so the reported value is always an absolute, sanitized URL. Input that
 * cannot be parsed at all is replaced by {@link INVALID_URL_MARKER} rather than forwarded
 * verbatim: a malformed URL can still contain credentials.
 */
export const sanitizeUrl = (raw: string, base: string = window.location.origin): string => {
  if (!raw) {
    return '';
  }
  if (isPuppeteerSourceFile(raw)) {
    return 'pptr';
  }
  const url = parseUrl(raw, base);
  if (!url) {
    return INVALID_URL_MARKER;
  }
  return `${url.protocol}//${url.host}${url.pathname}`;
};

/**
 * The host that was blocked. Non-network sources (`inline`, `eval`, `data`, `blob`)
 * are reported as the token the browser uses, since they have no host.
 */
export const blockedHost = (blockedURI: string, base: string = window.location.origin): string => {
  if (!blockedURI) {
    return 'unknown';
  }
  const scheme = blockedURI.split(':')[0].toLowerCase();
  if (NON_NETWORK_SCHEMES.includes(scheme)) {
    return scheme;
  }
  const url = parseUrl(blockedURI, base);
  return url ? url.host : sanitizeUrl(blockedURI, base);
};

/**
 * Scheme + host + path for network URLs; non-network tokens (`inline`, `data`, …) only —
 * never forward large `data:` / `blob:` payloads.
 */
export const sanitizeBlockedUri = (
  blockedURI: string,
  base: string = window.location.origin,
): string => {
  if (!blockedURI) {
    return '';
  }
  const scheme = blockedURI.split(':')[0].toLowerCase();
  if (NON_NETWORK_SCHEMES.includes(scheme)) {
    return scheme;
  }
  return sanitizeUrl(blockedURI, base);
};

/**
 * Scheme + host for throttle/dedup. Path is omitted so same-origin API/`/wss` URLs with
 * namespace/resource segments do not multiply daily Segment events; `blockedURI` still
 * carries the first failing path as a property. Preserves `ws` vs `wss` vs `https`.
 * Accepts raw event URIs or already-sanitized `blockedURI` values (including
 * {@link INVALID_URL_MARKER} and non-network tokens).
 */
export const sanitizeBlockedOrigin = (
  blockedURI: string,
  base: string = window.location.origin,
): string => {
  if (!blockedURI || blockedURI === INVALID_URL_MARKER) {
    return blockedURI;
  }
  if (NON_NETWORK_SCHEMES.includes(blockedURI.toLowerCase())) {
    return blockedURI.toLowerCase();
  }
  const scheme = blockedURI.split(':')[0].toLowerCase();
  if (NON_NETWORK_SCHEMES.includes(scheme)) {
    return scheme;
  }
  const url = parseUrl(blockedURI, base);
  if (!url) {
    return INVALID_URL_MARKER;
  }
  return `${url.protocol}//${url.host}`;
};

const subscribers = new Set<(report: CspViolationReport) => void>();

/**
 * Subscribes to every captured violation, before throttling. Production consumers
 * should prefer the Segment event.
 */
export const subscribeToCspViolations = (
  listener: (report: CspViolationReport) => void,
): (() => void) => {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
};

/** Uniqueness includes the disposition: a report-only and an enforced event differ. */
const violationKey = (
  report: Pick<CspViolationReport, 'disposition' | 'effectiveDirective' | 'blockedURI'>,
): string =>
  `${report.disposition}|${report.effectiveDirective}|${sanitizeBlockedOrigin(report.blockedURI)}`;

const toReport = (
  event: SecurityPolicyViolationEvent,
  pagePath: string,
  origin: string,
): CspViolationReport => ({
  effectiveDirective: event.effectiveDirective,
  blockedURI: sanitizeBlockedUri(event.blockedURI, origin),
  blockedHost: blockedHost(event.blockedURI, origin),
  disposition: event.disposition,
  pagePath,
  sourceFile: sanitizeUrl(event.sourceFile, origin),
  lineNumber: event.lineNumber,
  columnNumber: event.columnNumber,
  sample: event.sample.slice(0, SAMPLE_MAX_LENGTH),
  referrer: sanitizeUrl(event.referrer, origin),
  policy: event.originalPolicy,
});

const readThrottle = (storage: StorageLike | null, now: number): Record<string, number> => {
  if (!storage) {
    return {};
  }
  try {
    const raw = storage.getItem(CSP_VIOLATION_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return {};
    }
    const activeEntries = Object.entries(parsed).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === 'number' && now - entry[1] < CSP_VIOLATION_THROTTLE_MS,
    );
    return Object.fromEntries(activeEntries);
  } catch {
    return {};
  }
};

const writeThrottle = (storage: StorageLike | null, entries: Record<string, number>): void => {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(CSP_VIOLATION_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Storage may be unavailable (private mode, quota); throttling degrades to none.
  }
};

const defaultStorage = (): StorageLike | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

/** Clears the throttle window. Exported for tests. */
export const clearCspViolationThrottle = (storage: StorageLike | null = defaultStorage()): void => {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(CSP_VIOLATION_STORAGE_KEY, '{}');
  } catch {
    // ignore
  }
};

const reportViolation = (report: CspViolationReport): boolean => {
  // The host adapter owns cluster/version metadata and SDK access; the reporter never
  // touches either.
  return segmentTracking.trackEvent(CSP_VIOLATION_SEGMENT_EVENT, report);
};

/**
 * Violations raised before a reporter is installed: one report per unique violation, capped
 * so a page that never installs a reporter cannot grow unbounded.
 *
 * The legacy dashboard starts buffering at module load of `bootstrap.tsx`, earlier than the
 * first React render and much earlier than SDK initialization, which withholds the tree
 * until the SDK is configured. The inline theme bootstrap, the initial styles and bundles,
 * and module evaluation all raise violations before a reporter could otherwise mount.
 * Installing a reporter replays them through the same handling as live events.
 */
const MAX_BUFFERED_BEFORE_REPORTER = 50;
const bufferedBeforeReporter = new Map<string, CspViolationReport>();
let bufferingBeforeReporter = false;
let bufferListenerInstalled = false;

/**
 * Starts recording violations before any reporter is installed. Renders nothing and needs
 * no React context, so it can run at module load. Idempotent, and safe to call again after
 * a reporter took over, because the buffer only replays on install.
 */
export const bufferCspViolationsUntilReporter = (): void => {
  bufferingBeforeReporter = true;
  if (bufferListenerInstalled) {
    return;
  }
  bufferListenerInstalled = true;
  document.addEventListener('securitypolicyviolation', (event) => {
    if (!bufferingBeforeReporter) {
      return;
    }
    const { origin, pathname } = window.location;
    const report = toReport(event, pathname, origin);
    const key = violationKey(report);
    if (
      bufferedBeforeReporter.has(key) ||
      bufferedBeforeReporter.size < MAX_BUFFERED_BEFORE_REPORTER
    ) {
      bufferedBeforeReporter.set(key, report);
    }
  });
};

/**
 * Installs the violation listener. Returns a cleanup function.
 *
 * - Every violation is logged with `console.warn`.
 * - Every violation is forwarded through the host tracking adapter, which decides
 *   whether it is logged or sent. The reporter never inspects the SDK itself.
 * - Outside development the same violation is forwarded at most once per browser per
 *   24 hours; development logging is never throttled.
 */
export const installCspViolationReporter = ({
  documentRef = document,
  windowRef = window,
  storage = defaultStorage(),
  now = Date.now,
}: ReporterOptions = {}): (() => void) => {
  const notifiedThisSession = new Set<string>();

  // Listeners are notified once per unique violation per page session.
  const notifySubscribers = (report: CspViolationReport, key: string): void => {
    if (notifiedThisSession.has(key)) {
      return;
    }
    notifiedThisSession.add(key);
    subscribers.forEach((listener) => listener(report));
  };

  // Violations held until the Segment SDK is available. The adapter drops events before it
  // initializes, so a violation raised during startup would otherwise never be delivered.
  const pendingDelivery = new Map<string, CspViolationReport>();

  // Development logs instead of sending, so there is nothing to throttle: the per-violation
  // warning above is the development signal. Outside development the same violation is
  // forwarded at most once per browser per 24 hours.
  const deliver = (reports: CspViolationReport[]): void => {
    if (process.env.APP_ENV === 'development' || !isSegmentReady() || reports.length === 0) {
      return;
    }
    const timestamp = now();
    const throttle = readThrottle(storage, timestamp);
    let changed = false;
    for (const report of reports) {
      const key = violationKey(report);
      // Start the 24-hour throttle only if Segment's track() returns without throwing.
      if (key in throttle || !reportViolation(report)) {
        continue;
      }
      throttle[key] = timestamp;
      changed = true;
    }
    if (changed) {
      writeThrottle(storage, throttle);
    }
  };

  // The SDK can initialize between violations. Draining from its readiness notification, not
  // only from the next violation, keeps a startup-only violation from being stranded on a
  // page that stays clean after the SDK comes up.
  const drainPendingDelivery = (): void => {
    if (pendingDelivery.size === 0 || !isSegmentReady()) {
      return;
    }
    const held = [...pendingDelivery.values()];
    pendingDelivery.clear();
    deliver(held);
  };

  const sendTelemetry = (report: CspViolationReport, key: string): void => {
    if (process.env.APP_ENV === 'development' || report.sourceFile === 'pptr') {
      return;
    }

    if (!isSegmentReady()) {
      // Deduplicate against the throttle: a violation already delivered in this browser
      // must not be queued again, or it would be re-sent when the SDK reports readiness.
      // Keep the first report for this key so `blockedURI` stays the first failing path.
      if (!(key in readThrottle(storage, now())) && !pendingDelivery.has(key)) {
        pendingDelivery.set(key, report);
      }
      return;
    }

    // Delivery is possible now. Hand over what was held while the SDK initialized, then
    // this violation; dropping the held copy of this key first keeps this violation from
    // being delivered twice.
    pendingDelivery.delete(key);
    const held = [...pendingDelivery.values()];
    pendingDelivery.clear();
    deliver([...held, report]);
  };

  const handleReport = (report: CspViolationReport): void => {
    const key = violationKey(report);

    // eslint-disable-next-line no-console
    console.warn(
      `[CSP] ${report.effectiveDirective} blocked ${report.blockedURI || report.blockedHost} on ${
        report.pagePath
      }`,
    );

    notifySubscribers(report, key);
    sendTelemetry(report, key);
  };

  const handler = (event: SecurityPolicyViolationEvent): void => {
    const { origin, pathname } = windowRef.location;
    handleReport(toReport(event, pathname, origin));
  };

  // Take over from the early buffer. This reporter's own listener covers live events from
  // here on, so buffering stops and whatever was recorded before is handled now.
  bufferingBeforeReporter = false;
  const buffered = [...bufferedBeforeReporter.values()];
  bufferedBeforeReporter.clear();
  buffered.forEach(handleReport);

  documentRef.addEventListener('securitypolicyviolation', handler);
  const unsubscribeSegmentReady = subscribeToSegmentReady(drainPendingDelivery);

  return () => {
    unsubscribeSegmentReady();
    documentRef.removeEventListener('securitypolicyviolation', handler);
  };
};
