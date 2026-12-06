/**
 * Holds an SDK reference after the last consumer stops watching. If a consumer
 * remounts within the grace period, it can reuse the existing WebSocket instead
 * of issuing another list request and opening a new connection.
 *
 * The provider releases its leases for explicit transport options, metadata-only
 * requests, or changes to the model's endpoint or watch support. Existing
 * subscriptions can continue while the leases drain. Retention resumes when the
 * provider remounts.
 */
import * as React from 'react';
import {
  WatchLeaseContext,
  WatchLeaseRegistry,
  type WatchLeaseRequest,
} from './watchLeaseRegistry';
import { useK8sWatchResourceListRaw } from '../hooks/useK8sWatchResourceList';

export const SHARED_WATCH_GRACE_PERIOD_MS = 5_000;

const EMPTY_WATCH_ENTRIES: ReturnType<WatchLeaseRegistry['getEntries']> = [];

type SharedWatchProviderProps = {
  children: React.ReactNode;
  gracePeriodMs?: number;
};

/** Retains an SDK watch, which uses the first subscriber’s transport options. */
const WatchLeaseEntry: React.FC<{ request: WatchLeaseRequest }> = ({ request }) => {
  useK8sWatchResourceListRaw(request.resource, request.model, request.options);
  return null;
};

export const RetainedWatchProvider: React.FC<SharedWatchProviderProps> = ({
  children,
  gracePeriodMs = SHARED_WATCH_GRACE_PERIOD_MS,
}) => {
  const registry = React.useMemo(() => new WatchLeaseRegistry(gracePeriodMs), [gracePeriodMs]);

  const entries = React.useSyncExternalStore(
    React.useCallback((onStoreChange: () => void) => registry.subscribe(onStoreChange), [registry]),
    React.useCallback(() => registry.getEntries(), [registry]),
    () => EMPTY_WATCH_ENTRIES,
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

/**
 * Renders children with retention disabled. Enable RetainedWatchProvider once
 * the SDK discards late list responses after watch ID reuse and prevents pending
 * WebSocket connections from opening after teardown.
 *
 * @see https://github.com/openshift/dynamic-plugin-sdk/blob/5941c2eb17520a4945a6ce23070f996c70d8b2be/packages/lib-utils/src/app/redux/actions/k8s.ts
 * @see https://github.com/openshift/dynamic-plugin-sdk/blob/5941c2eb17520a4945a6ce23070f996c70d8b2be/packages/lib-utils/src/web-socket/WebSocketFactory.ts
 */
export const SharedWatchProvider: typeof RetainedWatchProvider = ({ children }) => <>{children}</>;
