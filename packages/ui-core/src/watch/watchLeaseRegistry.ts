/**
 * Tracks how many consumers hold each watch lease. When the last consumer
 * releases a lease, the registry keeps it available for the grace period.
 * Reacquiring the lease before it expires cancels the pending release.
 *
 * A caller that needs a different transport, metadata mode, or endpoint can
 * wait for SharedWatchProvider to release the existing SDK reference.
 */
import * as React from 'react';
import type {
  K8sModelCommon,
  WatchK8sResource,
  WebSocketOptions,
} from '@openshift/dynamic-plugin-sdk-utils';

const CORE_API_GROUP = 'core';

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
    return [model.apiGroup || CORE_API_GROUP, model.apiVersion, model.kind];
  }
  const gvk = resource.groupVersionKind;
  return gvk ? [gvk.group || CORE_API_GROUP, gvk.version, gvk.kind] : [];
};

// The SDK tries WebSocket watching when a model does not specify verbs.
export const supportsWatch = (model: K8sModelCommon): boolean =>
  model.verbs?.includes('watch') ?? true;

/** Keys leases by resource, model endpoint, watch support, and transport options. */
export const getWatchLeaseKey = (
  resource: WatchK8sResource,
  model?: K8sModelCommon,
  options?: K8sWatchOptions,
): string =>
  stableStringify({
    gvk: getGroupVersionKindRef(resource, model),
    plural: model?.plural,
    supportsWatch: model && supportsWatch(model),
    // The SDK serializes selectors in insertion order when building its watch ID.
    resource: { ...resource, selector: JSON.stringify(resource.selector) },
    options,
  });

export const WatchRetentionStatusValue = {
  Enabled: 'enabled',
  Draining: 'draining',
  Disabled: 'disabled',
} as const;

type WatchRetentionStatus =
  (typeof WatchRetentionStatusValue)[keyof typeof WatchRetentionStatusValue];

const getWatchQueryKey = ({ namespace, name, fieldSelector, limit, selector }: WatchK8sResource) =>
  stableStringify({
    namespace: namespace || undefined,
    name: name || undefined,
    fieldSelector: fieldSelector || undefined,
    limit: limit || undefined,
    selector: selector && Object.keys(selector).length > 0 ? JSON.stringify(selector) : undefined,
  });

const getWatchKind = ({ model, resource }: WatchLeaseRequest) =>
  model?.kind ?? resource.groupVersionKind?.kind ?? resource.kind?.split('~').at(-1);

export class WatchLeaseRegistry {
  private readonly leases = new Map<string, WatchLease>();

  private readonly listeners = new Set<() => void>();

  private retentionStatus: WatchRetentionStatus = WatchRetentionStatusValue.Enabled;

  private drainingRequests: WatchLeaseRequest[] = [];

  /** useSyncExternalStore needs a stable snapshot until the entries change. */
  private entriesCache: { key: string; request: WatchLeaseRequest }[] | null = null;

  constructor(private readonly gracePeriodMs: number) {}

  acquire(key: string, request: WatchLeaseRequest): void {
    if (this.retentionStatus !== WatchRetentionStatusValue.Enabled) {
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

  hasMatchingWatch(
    request: WatchLeaseRequest,
    matches: (entry: WatchLeaseRequest) => boolean = () => true,
  ): boolean {
    const queryKey = getWatchQueryKey(request.resource);
    const kind = getWatchKind(request);
    const entries =
      this.retentionStatus === WatchRetentionStatusValue.Draining
        ? this.drainingRequests
        : this.getEntries().map((entry) => entry.request);

    // Discovery can fall back to a model by kind even when the requested group or version differs.
    return entries.some((entry) => {
      const entryKind = getWatchKind(entry);
      const modelsMayMatch =
        !request.model ||
        !entry.model ||
        (request.model.apiVersion === entry.model.apiVersion &&
          (request.model.apiGroup || CORE_API_GROUP) === (entry.model.apiGroup || CORE_API_GROUP));
      return (
        (!kind || !entryKind || kind === entryKind) &&
        modelsMayMatch &&
        getWatchQueryKey(entry.resource) === queryKey &&
        matches(entry)
      );
    });
  }

  stopRetaining(): void {
    if (this.retentionStatus !== WatchRetentionStatusValue.Enabled) {
      return;
    }
    this.retentionStatus =
      this.leases.size === 0
        ? WatchRetentionStatusValue.Disabled
        : WatchRetentionStatusValue.Draining;
    this.drainingRequests = this.getEntries().map((entry) => entry.request);
    this.leases.forEach(({ releaseTimer }) => window.clearTimeout(releaseTimer));
    this.leases.clear();
    this.entriesCache = null;
    this.emit();
  }

  finishDraining(): void {
    if (this.retentionStatus === WatchRetentionStatusValue.Draining) {
      this.retentionStatus = WatchRetentionStatusValue.Disabled;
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
