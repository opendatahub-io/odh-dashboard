import { APIOptions, FetchStateCallbackPromise, useFetchState } from 'mod-arch-core';
import React from 'react';
import { getConnections } from '~/app/api/dch';
import { ConnectionTypeInstance } from '~/app/components/ConnectionType';
import { POLL_INTERVAL } from '~/app/utilities/const';
import { Connection } from '~/app/types';

type ResolvedConnection = Connection<ConnectionTypeInstance>;

type ConnectionsState = [ResolvedConnection[], boolean, Error | undefined, () => void];

export function useConnections(
  namespace: string,
  pollingEnabled = true,
  options?: { resolveConnectionTypes: boolean },
): ConnectionsState {
  const resolveConnectionTypes = options?.resolveConnectionTypes ?? false;
  const callback = React.useCallback<FetchStateCallbackPromise<ResolvedConnection[]>>(
    async (opts: APIOptions) => {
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
    [namespace, pollingEnabled, resolveConnectionTypes],
  );

  // Resolving types adds an upstream lookup on each poll.
  const refreshRate = resolveConnectionTypes ? Math.max(POLL_INTERVAL, 60000) : POLL_INTERVAL;
  const [connections, loaded, error, refresh] = useFetchState<ResolvedConnection[]>(callback, [], {
    refreshRate: pollingEnabled ? refreshRate : 0,
    initialPromisePurity: true,
  });
  return [connections, loaded, error, refresh];
}
