import React from 'react';
import { APIOptions, FetchStateCallbackPromise, NotReadyError, useFetchState } from 'mod-arch-core';
import { getMcpDeployPrerequisites } from '~/odh/api/mcpCatalogDeployment/service';
import { McpDeployPrerequisitesStatus, McpPrerequisiteNames } from '~/odh/types/mcpDeploymentTypes';

type StatusForNamespace = { namespace: string; status: McpDeployPrerequisitesStatus };

/**
 * Which of the named prerequisites exist in the project. Returns undefined while loading, on
 * error, or before a project is chosen, so callers fall back to showing only the requirements.
 */
const useMcpDeployPrerequisitesStatus = (
  namespace: string | undefined,
  names: McpPrerequisiteNames,
): McpDeployPrerequisitesStatus | undefined => {
  const callback = React.useCallback<FetchStateCallbackPromise<StatusForNamespace | null>>(
    (opts: APIOptions) => {
      if (!namespace || (names.serviceAccounts.length === 0 && names.configMaps.length === 0)) {
        return Promise.reject(new NotReadyError('No project or prerequisites'));
      }
      return getMcpDeployPrerequisites('', { namespace })(opts, names).then((status) => ({
        namespace,
        status,
      }));
    },
    [namespace, names],
  );

  const [data] = useFetchState<StatusForNamespace | null>(callback, null, {
    initialPromisePurity: true,
  });

  // Ignore a result left over from the previously selected project.
  return data && data.namespace === namespace ? data.status : undefined;
};

export default useMcpDeployPrerequisitesStatus;
