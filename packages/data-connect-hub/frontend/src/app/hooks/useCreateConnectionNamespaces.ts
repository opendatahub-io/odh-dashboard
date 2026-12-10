import React from 'react';
import { useFetchState, type APIOptions, type FetchStateCallbackPromise } from 'mod-arch-core';
import { getNamespacesWithAccess } from '~/app/api/k8s';
import type { NamespaceAccessCheck, NamespaceKind } from '~/app/types';

/** Accesses the Create connection wizard needs in a project before offering it in the dropdown. */
export const CONNECTION_NAMESPACE_ACCESS_CHECKS: NamespaceAccessCheck[] = [
  { verb: 'create', group: 'dataconnecthub.opendatahub.io', resource: 'data-connections' },
  { verb: 'get', group: 'dataconnecthub.opendatahub.io', resource: 'data-connection-types' },
];

export const useCreateConnectionNamespaces = (
  fetchEnabled = true,
): [NamespaceKind[], boolean, Error | undefined] => {
  const callback = React.useCallback<FetchStateCallbackPromise<NamespaceKind[]>>(
    (opts: APIOptions) =>
      fetchEnabled
        ? getNamespacesWithAccess('')(opts, CONNECTION_NAMESPACE_ACCESS_CHECKS)
        : Promise.resolve([]),
    [fetchEnabled],
  );

  const [namespaces, loaded, error] = useFetchState<NamespaceKind[]>(callback, []);
  return [namespaces, loaded, error];
};
