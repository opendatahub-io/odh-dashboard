/**
 * Tracks how many consumers hold each watch lease. When the last consumer
 * releases a lease, the registry keeps it available for the grace period.
 * Reacquiring the lease before it expires cancels the pending release.
 *
 * A caller using explicit transport options or requesting metadata only disables
 * retention. If a matching lease exists, the caller waits for SharedWatchProvider
 * to release the SDK reference before subscribing.
 */
import * as React from 'react';
import type {
  K8sModelCommon,
  WatchK8sResource,
  WebSocketOptions,
} from '@openshift/dynamic-plugin-sdk-utils';

export type K8sWatchOptions = Partial<
  WebSocketOptions & RequestInit & { wsPrefix?: string; pathPrefix?: string }
>;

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

const hasToJSON = (value: object): value is { toJSON: () => unknown } =>
  'toJSON' in value && typeof value.toJSON === 'function';

const isKeyedIterable = (
  value: object,
): value is { forEach: (cb: (entryValue: unknown, entryKey: string) => void) => void } =>
  'forEach' in value &&
  typeof value.forEach === 'function' &&
  'get' in value &&
  typeof value.get === 'function';

/** Serializes object keys in sorted order and preserves array order. */
export const stableStringify = (value: unknown): string => {
  if (value === undefined) {
    return 'null';
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (hasToJSON(value)) {
    return stableStringify(value.toJSON());
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  // Headers and similar collections expose their entries through iteration.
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

/** Keys leases by resource, group/version/kind, and transport options. */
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

type WatchRetentionStatus = 'enabled' | 'draining' | 'disabled';

const getWatchQueryKey = ({ namespace, name, fieldSelector, limit, selector }: WatchK8sResource) =>
  stableStringify({
    namespace: namespace || undefined,
    name: name || undefined,
    fieldSelector: fieldSelector || undefined,
    limit: limit || undefined,
    selector: selector && Object.keys(selector).length > 0 ? selector : undefined,
  });

const getWatchKind = ({ model, resource }: WatchLeaseRequest) =>
  model?.kind ?? resource.groupVersionKind?.kind ?? resource.kind?.split('~').at(-1);

export class WatchLeaseRegistry {
  private readonly leases = new Map<string, WatchLease>();

  private readonly listeners = new Set<() => void>();

  private retentionStatus: WatchRetentionStatus = 'enabled';

  private drainingRequests: WatchLeaseRequest[] = [];

  /** useSyncExternalStore needs a stable snapshot until the entries change. */
  private entriesCache: { key: string; request: WatchLeaseRequest }[] | null = null;

  constructor(private readonly gracePeriodMs: number) {}

  acquire(key: string, request: WatchLeaseRequest): void {
    if (this.retentionStatus !== 'enabled') {
      return;
    }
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

  getRetentionStatus(): WatchRetentionStatus {
    return this.retentionStatus;
  }

  hasMatchingWatch(request: WatchLeaseRequest): boolean {
    const queryKey = getWatchQueryKey(request.resource);
    const kind = getWatchKind(request);
    const entries =
      this.retentionStatus === 'draining'
        ? this.drainingRequests
        : this.getEntries().map((entry) => entry.request);

    // Kind aliases may resolve to the same SDK model. Match conservatively by query when
    // the model is unknown, and ignore transport and metadata mode as the SDK does.
    return entries.some((entry) => {
      const entryKind = getWatchKind(entry);
      return (
        (!kind || !entryKind || kind === entryKind) && getWatchQueryKey(entry.resource) === queryKey
      );
    });
  }

  stopRetaining(): void {
    if (this.retentionStatus !== 'enabled') {
      return;
    }
    this.retentionStatus = this.leases.size === 0 ? 'disabled' : 'draining';
    this.drainingRequests = this.getEntries().map((entry) => entry.request);
    this.leases.forEach(({ releaseTimer }) => window.clearTimeout(releaseTimer));
    this.leases.clear();
    this.entriesCache = null;
    this.emit();
  }

  finishDraining(): void {
    if (this.retentionStatus === 'draining') {
      this.retentionStatus = 'disabled';
      this.drainingRequests = [];
      this.emit();
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    this.listeners.forEach((listener) => listener());
  }
}

export const WatchLeaseContext = React.createContext<WatchLeaseRegistry | null>(null);
