/**
 * Holds an SDK reference after the last consumer stops watching. If a consumer
 * remounts within the grace period, it can reuse the existing WebSocket instead
 * of issuing another list request and opening a new connection.
 *
 * When a consumer supplies explicit transport options, the provider releases
 * its retained references before that consumer subscribes. This prevents a
 * retained watch from carrying its previous transport options into the new
 * subscription. Retention stays disabled until the provider remounts.
 */
import * as React from 'react';
import {
  WatchLeaseContext,
  WatchLeaseRegistry,
  type WatchLeaseRequest,
} from './watchLeaseRegistry';
import { useK8sWatchResourceListRaw } from '../hooks/useK8sWatchResourceList';

export const SHARED_WATCH_GRACE_PERIOD_MS = 5_000;

/** Retains an SDK watch, which uses the first subscriber’s transport options. */
const WatchLeaseEntry: React.FC<{ request: WatchLeaseRequest }> = ({ request }) => {
  useK8sWatchResourceListRaw(request.resource, request.model, request.options);
  return null;
};

/** Retains default watches until a consumer supplies its own transport options. */
export const SharedWatchProvider: React.FC<{
  children: React.ReactNode;
  gracePeriodMs?: number;
}> = ({ children, gracePeriodMs = SHARED_WATCH_GRACE_PERIOD_MS }) => {
  const registry = React.useMemo(() => new WatchLeaseRegistry(gracePeriodMs), [gracePeriodMs]);

  const entries = React.useSyncExternalStore(
    React.useCallback((onStoreChange: () => void) => registry.subscribe(onStoreChange), [registry]),
    React.useCallback(() => registry.getEntries(), [registry]),
  );
  React.useEffect(() => {
    if (entries.length === 0) {
      // The SDK's passive cleanups have released the retained references.
      registry.finishDraining();
    }
  }, [entries, registry]);

  return (
    <WatchLeaseContext.Provider value={registry}>
      {children}
      {entries.map((entry) => (
        <WatchLeaseEntry key={entry.key} request={entry.request} />
      ))}
    </WatchLeaseContext.Provider>
  );
};
