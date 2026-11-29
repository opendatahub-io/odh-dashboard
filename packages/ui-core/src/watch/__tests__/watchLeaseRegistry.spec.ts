import { WatchLeaseRegistry, getWatchLeaseKey, stableStringify } from '../watchLeaseRegistry';

const request = {
  resource: {
    groupVersionKind: {
      group: 'serving.kserve.io',
      version: 'v1alpha2',
      kind: 'LLMInferenceService',
    },
    namespace: 'ns',
  },
};

describe('stableStringify', () => {
  it('ignores object key order', () => {
    expect(stableStringify({ a: 1, b: { c: 2, d: 3 } })).toBe(
      stableStringify({ b: { d: 3, c: 2 }, a: 1 }),
    );
  });

  it('preserves array order', () => {
    expect(stableStringify({ a: [1, 2] })).not.toBe(stableStringify({ a: [2, 1] }));
  });

  it('drops undefined values', () => {
    expect(stableStringify({ a: 1, b: undefined })).toBe(stableStringify({ a: 1 }));
  });

  it('serializes objects with a toJSON method (Headers, Date) by their JSON representation', () => {
    // A Headers instance has no enumerable own keys — without toJSON handling it would
    // stringify as "{}", collapsing watches that differ only in header content.
    const headersA = new Headers({ authorization: 'Bearer a' });
    const headersB = new Headers({ authorization: 'Bearer b' });
    expect(stableStringify({ headers: headersA })).not.toBe(stableStringify({ headers: headersB }));
    expect(stableStringify(headersA)).toContain('Bearer a');
    expect(stableStringify(new Date(0))).toBe(JSON.stringify(new Date(0)));
  });
});

describe('getWatchLeaseKey', () => {
  it('produces the same key for content-equal resources regardless of identity or key order', () => {
    const model = {
      apiGroup: 'serving.kserve.io',
      apiVersion: 'v1alpha2',
      kind: 'LLMInferenceService',
      plural: 'llminferenceservices',
    };
    const a = {
      resource: {
        isList: true,
        groupVersionKind: {
          group: 'serving.kserve.io',
          version: 'v1alpha2',
          kind: 'LLMInferenceService',
        },
        namespace: 'ns',
      },
      model,
    };
    const b = {
      model,
      resource: {
        namespace: 'ns',
        groupVersionKind: {
          group: 'serving.kserve.io',
          version: 'v1alpha2',
          kind: 'LLMInferenceService',
        },
        isList: true,
      },
    };
    expect(getWatchLeaseKey(a.resource, a.model)).toBe(getWatchLeaseKey(b.resource, b.model));
  });

  it('produces different keys for different namespaces', () => {
    const resourceA = { groupVersionKind: { group: 'g', version: 'v', kind: 'K' }, namespace: 'a' };
    const resourceB = { groupVersionKind: { group: 'g', version: 'v', kind: 'K' }, namespace: 'b' };
    expect(getWatchLeaseKey(resourceA)).not.toBe(getWatchLeaseKey(resourceB));
  });

  it('includes options content: same options, different object identity, same key', () => {
    const resource = { groupVersionKind: { group: 'g', version: 'v', kind: 'K' }, namespace: 'ns' };
    const optionsA = { wsPrefix: '/wss/k8s', headers: { Authorization: 'Bearer x' } };
    const optionsB = { headers: { Authorization: 'Bearer x' }, wsPrefix: '/wss/k8s' };
    expect(getWatchLeaseKey(resource, undefined, optionsA)).toBe(
      getWatchLeaseKey(resource, undefined, optionsB),
    );
  });

  it('produces different keys for different options', () => {
    const resource = { groupVersionKind: { group: 'g', version: 'v', kind: 'K' }, namespace: 'ns' };
    expect(getWatchLeaseKey(resource, undefined, { wsPrefix: '/a' })).not.toBe(
      getWatchLeaseKey(resource, undefined, { wsPrefix: '/b' }),
    );
    expect(getWatchLeaseKey(resource, undefined, { wsPrefix: '/a' })).not.toBe(
      getWatchLeaseKey(resource),
    );
  });
});

describe('WatchLeaseRegistry', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('keeps the lease while at least one consumer holds it', () => {
    const registry = new WatchLeaseRegistry(1000);

    registry.acquire('key', request);
    registry.acquire('key', request);
    expect(registry.getEntries()).toHaveLength(1);

    registry.release('key');
    expect(registry.getEntries()).toHaveLength(1);

    registry.release('key');
    // Still within the grace period.
    expect(registry.getEntries()).toHaveLength(1);
  });

  it('removes the lease after the grace period once the last consumer releases', () => {
    const registry = new WatchLeaseRegistry(1000);

    registry.acquire('key', request);
    registry.release('key');
    expect(registry.getEntries()).toHaveLength(1);

    jest.advanceTimersByTime(1000);
    expect(registry.getEntries()).toHaveLength(0);
  });

  it('cancels the pending teardown when a consumer re-acquires within the grace period', () => {
    const registry = new WatchLeaseRegistry(1000);

    registry.acquire('key', request);
    registry.release('key');

    jest.advanceTimersByTime(500);
    registry.acquire('key', request);

    jest.advanceTimersByTime(1000);
    expect(registry.getEntries()).toHaveLength(1);

    registry.release('key');
    jest.advanceTimersByTime(1000);
    expect(registry.getEntries()).toHaveLength(0);
  });

  it('ignores releases for unknown leases', () => {
    const registry = new WatchLeaseRegistry(1000);
    registry.release('unknown');
    expect(registry.getEntries()).toHaveLength(0);
  });

  it('notifies subscribers when entries are added or removed', () => {
    const registry = new WatchLeaseRegistry(1000);
    const listener = jest.fn();
    registry.subscribe(listener);

    registry.acquire('key', request);
    expect(listener).toHaveBeenCalledTimes(1);

    registry.release('key');
    jest.advanceTimersByTime(1000);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('caches the entries snapshot between mutations — stable identity for useSyncExternalStore', () => {
    const registry = new WatchLeaseRegistry(1000);
    registry.acquire('key', request);

    // No mutation between calls: same array reference (a fresh array per call would
    // loop useSyncExternalStore's re-render check).
    expect(registry.getEntries()).toBe(registry.getEntries());

    registry.release('key');
    jest.advanceTimersByTime(1000);
    // The grace-period teardown mutates: new snapshot, now empty.
    expect(registry.getEntries()).not.toHaveLength(1);
    expect(registry.getEntries()).toBe(registry.getEntries());
  });

  it('does not notify when an existing lease is re-acquired (entries unchanged)', () => {
    const registry = new WatchLeaseRegistry(1000);
    const listener = jest.fn();
    registry.subscribe(listener);

    registry.acquire('key', request);
    registry.acquire('key', request);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(registry.getEntries()).toHaveLength(1);
  });
});
