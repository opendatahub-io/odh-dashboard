import * as React from 'react';
import {
  WatchLeaseContext,
  WatchLeaseRegistry,
  type WatchLeaseRequest,
} from './watchLeaseRegistry';
import { useK8sWatchResourceListRaw } from '../hooks/useK8sWatchResourceList';

/** Keep watches alive after the last consumer unmounts to cover quick navigation remounts. */
export const SHARED_WATCH_GRACE_PERIOD_MS = 5_000;

/**
 * Holds an SDK watch reference per lease. A restart during the initial list request
 * can otherwise create duplicate watch loops and leak a WebSocket.
 *
 * The SDK shares watches by ID and reuses the first subscriber's transport options.
 * Keep options consistent across subscribers and remounts until all references are released.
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

  // The registry caches its snapshot between changes. React rechecks it after subscribing
  // to catch leases acquired by child effects between render and subscription.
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
