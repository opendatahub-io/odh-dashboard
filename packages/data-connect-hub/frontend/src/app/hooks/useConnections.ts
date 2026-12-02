import { APIOptions, FetchStateCallbackPromise, NotReadyError, useFetchState } from 'mod-arch-core';
import React from 'react';
import { getConnections } from '~/app/api/dch';
import { ConnectionTypeInstance } from '~/app/components/ConnectionType';
import { POLL_INTERVAL } from '~/app/utilities/const';
import { Connection } from '~/app/types';

// Type resolution adds one upstream batch lookup per poll, even when types have not changed.
// Use at least 60 seconds between resolved polls to reduce repeated upstream requests.
// Connection and verification status share this cadence, trading refresh speed for lower traffic.
const RESOLVED_CONNECTIONS_POLL_INTERVAL = 60_000;

type ResolvedConnection = Connection<ConnectionTypeInstance>;

type ConnectionsState = [ResolvedConnection[], boolean, Error | undefined, () => void];

export function useConnections(
  namespace: string,
  pollingEnabled = true,
  options?: { resolveConnectionTypes: boolean; enabled?: boolean },
): ConnectionsState {
  const resolveConnectionTypes = options?.resolveConnectionTypes ?? false;
  const enabled = options?.enabled ?? true;
  const callback = React.useCallback<FetchStateCallbackPromise<ResolvedConnection[]>>(
    async (opts: APIOptions) => {
      // Pending access keeps loaded=false; an inactive tab otherwise resolves to an empty list.
      if (!enabled) {
        throw new NotReadyError('Connections are not ready to be fetched');
      }
      if (!namespace || !pollingEnabled) {
        return [];
      }
      const connections = await getConnections('')(opts, namespace, { resolveConnectionTypes });
      return connections.map((connection) => ({
        ...connection,
        resource: {
          ...connection.resource,
          data_connection_type: connection.resource.data_connection_type
            ? new ConnectionTypeInstance(connection.resource.data_connection_type)
            : undefined,
        },
      }));
    },
    [namespace, pollingEnabled, resolveConnectionTypes, enabled],
  );

  const refreshRate = resolveConnectionTypes
    ? Math.max(POLL_INTERVAL, RESOLVED_CONNECTIONS_POLL_INTERVAL)
    : POLL_INTERVAL;
  const [connections, loaded, error, refresh] = useFetchState<ResolvedConnection[]>(callback, [], {
    refreshRate: pollingEnabled && enabled ? refreshRate : 0,
    initialPromisePurity: true,
  });
  return [connections, loaded, error, refresh];
}
