import * as React from 'react';
import {
  WatchLeaseContext,
  WatchLeaseRegistry,
  type WatchLeaseRequest,
} from './watchLeaseRegistry';
import { useK8sWatchResourceListRaw } from '../hooks/useK8sWatchResourceList';

/**
 * How long the last watch of a given resource stays alive after its last consumer
 * unmounts. Navigation transitions (page ↔ wizard ↔ project switches) remount the same
 * watches well within this window, so the underlying WebSocket is never torn down and
 * recreated mid-flight.
 */
export const SHARED_WATCH_GRACE_PERIOD_MS = 5_000;

/**
 * Holds one SDK watch per active lease so that watches survive consumer unmount/remount
 * churn. Without it, a stop/restart that races the SDK's in-flight initial list load
 * leaves two watch loops running for the same resource, logging
 * "Attempted to create multiple websockets" and leaking a stale socket.
 *
 * The SDK deduplicates watches by refcount, so the lease holder is just one more
 * reference: while any consumer is mounted, or within the grace period after the last
 * one leaves, exactly one WebSocket exists per resource/namespace.
 */
const WatchLeaseEntry: React.FC<{ request: WatchLeaseRequest }> = ({ request }) => {
  useK8sWatchResourceListRaw(request.resource, request.model, request.options);
  return null;
};

export const SharedWatchProvider: React.FC<{
  children: React.ReactNode;
  gracePeriodMs?: number;
}> = ({ children, gracePeriodMs = SHARED_WATCH_GRACE_PERIOD_MS }) => {
  const registry = React.useMemo(() => new WatchLeaseRegistry(gracePeriodMs), [gracePeriodMs]);

  // useSyncExternalStore instead of a manual getEntries()-during-render + setTick: the
  // registry is mutated from consumer effects, and a concurrent render reading a fresh
  // array per call could observe a torn entry list. The registry caches its snapshot
  // (stable identity between mutations), and React's post-subscription snapshot check
  // covers mutations that fire between render and subscription (e.g. a child consumer's
  // acquire effect running before this component's subscription), so no layout-effect
  // ordering tricks are needed.
  const entries = React.useSyncExternalStore(
    React.useCallback((onStoreChange: () => void) => registry.subscribe(onStoreChange), [registry]),
    React.useCallback(() => registry.getEntries(), [registry]),
  );
  return (
    <WatchLeaseContext.Provider value={registry}>
      {children}
      {entries.map((entry) => (
        <WatchLeaseEntry key={entry.key} request={entry.request} />
      ))}
    </WatchLeaseContext.Provider>
  );
};
