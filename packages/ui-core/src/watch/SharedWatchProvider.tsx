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
  const [, setTick] = React.useState(0);

  // Layout effect: subscribes before any child consumer's acquire effect can fire, so no
  // lease-creation notification is lost to effect ordering.
  React.useLayoutEffect(() => registry.subscribe(() => setTick((tick) => tick + 1)), [registry]);

  const entries = registry.getEntries();
  return (
    <WatchLeaseContext.Provider value={registry}>
      {children}
      {entries.map((entry) => (
        <WatchLeaseEntry key={entry.key} request={entry.request} />
      ))}
    </WatchLeaseContext.Provider>
  );
};
