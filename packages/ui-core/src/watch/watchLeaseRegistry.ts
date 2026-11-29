import * as React from 'react';
import type {
  K8sModelCommon,
  WatchK8sResource,
  WebSocketOptions,
} from '@openshift/dynamic-plugin-sdk-utils';

/** Options accepted by the SDK watch hooks (WebSocket and request options). */
export type K8sWatchOptions = Partial<
  WebSocketOptions & RequestInit & { wsPrefix?: string; pathPrefix?: string }
>;

/** A watch to hold alive: the SDK watch inputs, captured from the first consumer. */
export type WatchLeaseRequest = {
  resource: WatchK8sResource;
  model?: K8sModelCommon;
  options?: K8sWatchOptions;
};

type WatchLease = {
  key: string;
  request: WatchLeaseRequest;
  refCount: number;
  releaseTimer?: number;
};

/** Type predicate: an object with a callable toJSON (Date, …). */
const hasToJSON = (value: object): value is { toJSON: () => unknown } =>
  'toJSON' in value && typeof value.toJSON === 'function';

/** Type predicate: a keyed collection without enumerable own keys (Headers,
 * URLSearchParams, Map) — enumerable via forEach. Duck-typed on forEach+get so plain
 * objects are left to the branch below. */
const isKeyedIterable = (
  value: object,
): value is { forEach: (cb: (entryValue: unknown, entryKey: string) => void) => void } =>
  'forEach' in value &&
  typeof value.forEach === 'function' &&
  'get' in value &&
  typeof value.get === 'function';

/**
 * JSON.stringify with sorted object keys, so equal-content objects with different key
 * order produce the same string. Arrays keep their order (selector expression order is
 * significant for watch queries).
 */
export const stableStringify = (value: unknown): string => {
  if (value === undefined) {
    return 'null';
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  // Objects with a toJSON method (Date, …) have no enumerable own keys, so the
  // plain-object branch below would render them all as "{}" — collapsing distinct
  // values onto one key. Serialize their JSON representation instead.
  if (hasToJSON(value)) {
    return stableStringify(value.toJSON());
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  // Keyed collections (Headers, …): enumerate into a plain record so their content
  // participates in the key — two watches differing only in request headers must not
  // collapse onto the same lease key.
  if (isKeyedIterable(value)) {
    const record: Record<string, unknown> = {};
    value.forEach((entryValue, entryKey) => {
      record[entryKey] = entryValue;
    });
    return stableStringify(record);
  }
  const entries = Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .toSorted(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
};

const getGroupVersionKindRef = (
  resource: WatchK8sResource,
  model?: K8sModelCommon,
): (string | undefined)[] => {
  if (model) {
    return [model.apiGroup, model.apiVersion, model.kind];
  }
  const gvk = resource.groupVersionKind;
  return gvk ? [gvk.group, gvk.version, gvk.kind] : [];
};

/**
 * Content-based key identifying the watch started by a resource/model/options triple.
 * Watches with the same key share one lease; the SDK deduplicates the underlying
 * WebSocket by its own id, so a key mismatch can only produce an extra reference, never
 * a duplicate socket.
 *
 * Options are part of the key so a lease's captured request always matches what its
 * consumers asked for. The SDK's own socket dedupe is options-blind (first writer wins
 * at the socket level), so divergent options still share one socket — this keeps the
 * lease bookkeeping honest and future-proof.
 */
export const getWatchLeaseKey = (
  resource: WatchK8sResource,
  model?: K8sModelCommon,
  options?: K8sWatchOptions,
): string =>
  stableStringify({
    gvk: getGroupVersionKindRef(resource, model),
    resource,
    options,
  });

/**
 * Reference-counted registry of active watches. Consumers acquire a lease while mounted;
 * when the last consumer releases, the lease (and the watch holding it) is kept for a
 * grace period before being torn down. This bridges unmount/remount churn — page and
 * wizard transitions remount the same watches — which otherwise races the SDK watch
 * teardown and produces duplicate WebSocket creation.
 */
export class WatchLeaseRegistry {
  private readonly leases = new Map<string, WatchLease>();

  private readonly listeners = new Set<() => void>();

  /** Cached entries snapshot, invalidated directly at each mutation site (a new
   * lease in acquire, the grace-period teardown in release). useSyncExternalStore
   * requires getSnapshot to return a stable reference between mutations — building
   * a fresh array per call would loop the re-render check. */
  private entriesCache: { key: string; request: WatchLeaseRequest }[] | null = null;

  constructor(private readonly gracePeriodMs: number) {}

  acquire(key: string, request: WatchLeaseRequest): void {
    const existing = this.leases.get(key);
    if (existing) {
      existing.refCount += 1;
      if (existing.releaseTimer !== undefined) {
        window.clearTimeout(existing.releaseTimer);
        existing.releaseTimer = undefined;
      }
      return;
    }
    this.leases.set(key, { key, request, refCount: 1 });
    this.entriesCache = null;
    this.emit();
  }

  release(key: string): void {
    const lease = this.leases.get(key);
    if (!lease) {
      return;
    }
    lease.refCount -= 1;
    if (lease.refCount > 0) {
      return;
    }
    if (lease.releaseTimer !== undefined) {
      window.clearTimeout(lease.releaseTimer);
    }
    // Tear down after the grace period: quick remounts (navigation transitions) re-acquire
    // and cancel the timer, keeping a single uninterrupted watch.
    lease.releaseTimer = window.setTimeout(() => {
      lease.releaseTimer = undefined;
      this.leases.delete(key);
      this.entriesCache = null;
      this.emit();
    }, this.gracePeriodMs);
  }

  getEntries(): { key: string; request: WatchLeaseRequest }[] {
    if (this.entriesCache === null) {
      this.entriesCache = Array.from(this.leases.values(), ({ key, request }) => ({
        key,
        request,
      }));
    }
    return this.entriesCache;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    this.listeners.forEach((listener) => listener());
  }
}

/** Provided by SharedWatchProvider; absent when the host does not mount it. */
export const WatchLeaseContext = React.createContext<WatchLeaseRegistry | null>(null);
