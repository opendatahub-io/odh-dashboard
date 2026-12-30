import React from 'react';
import { useFetchState, type APIOptions, type FetchStateCallbackPromise } from 'mod-arch-core';
import { getNamespacesWithAccess } from '~/app/api/k8s';
import type {
  NamespaceAccessCheck,
  NamespaceAccessFailure,
  NamespaceKind,
  NamespacesWithAccess,
} from '~/app/types';

/** Accesses the Create connection wizard needs in a project before offering it in the dropdown. */
export const CONNECTION_NAMESPACE_ACCESS_CHECKS: NamespaceAccessCheck[] = [
  { verb: 'create', group: 'dataconnecthub.opendatahub.io', resource: 'data-connections' },
  { verb: 'get', group: 'dataconnecthub.opendatahub.io', resource: 'data-connection-types' },
];

const EMPTY_RESULT: NamespacesWithAccess = { namespaces: [], failedChecks: [] };

export const useCreateConnectionNamespaces = (
  fetchEnabled = true,
): [NamespaceKind[], boolean, Error | undefined, NamespaceAccessFailure[]] => {
  const callback = React.useCallback<FetchStateCallbackPromise<NamespacesWithAccess>>(
    (opts: APIOptions) =>
      fetchEnabled
        ? getNamespacesWithAccess('')(opts, CONNECTION_NAMESPACE_ACCESS_CHECKS)
        : Promise.resolve(EMPTY_RESULT),
    [fetchEnabled],
  );

  const [result, loaded, error] = useFetchState<NamespacesWithAccess>(callback, EMPTY_RESULT, {
    initialPromisePurity: true,
  });
  return [result.namespaces, loaded, error, result.failedChecks];
};
