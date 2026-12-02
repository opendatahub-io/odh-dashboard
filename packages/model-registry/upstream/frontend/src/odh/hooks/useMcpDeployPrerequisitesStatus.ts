import React from 'react';
import { APIOptions, FetchStateCallbackPromise, NotReadyError, useFetchState } from 'mod-arch-core';
import { getMcpDeployPrerequisites } from '~/odh/api/mcpCatalogDeployment/service';
import { McpDeployPrerequisitesStatus, McpPrerequisiteNames } from '~/odh/types/mcpDeploymentTypes';

type StatusForNamespace = { namespace: string; status: McpDeployPrerequisitesStatus };

export type McpDeployPrerequisitesCheck = {
  /** Undefined while checking, on error, or before a project is chosen. */
  status?: McpDeployPrerequisitesStatus;
  /** The selected project is being checked and has not answered yet. */
  isChecking: boolean;
};

/**
 * Which of the named prerequisites exist in the project. Without a status, callers fall back
 * to showing only the requirements.
 */
const useMcpDeployPrerequisitesStatus = (
  namespace: string | undefined,
  names: McpPrerequisiteNames,
): McpDeployPrerequisitesCheck => {
  const isCheckable =
    !!namespace &&
    (names.serviceAccounts.length > 0 || names.configMaps.length > 0 || names.secrets.length > 0);
  const callback = React.useCallback<FetchStateCallbackPromise<StatusForNamespace | null>>(
    (opts: APIOptions) => {
      if (!namespace || !isCheckable) {
        return Promise.reject(new NotReadyError('No project or prerequisites'));
      }
      return getMcpDeployPrerequisites('', { namespace })(opts, names).then((status) => ({
        namespace,
        status,
      }));
    },
    [namespace, names, isCheckable],
  );

  const [data, , error] = useFetchState<StatusForNamespace | null>(callback, null, {
    initialPromisePurity: true,
  });

  // Ignore a result left over from the previously selected project.
  const status = data && data.namespace === namespace ? data.status : undefined;
  const isChecking = isCheckable && !status && !error;
  return React.useMemo(() => ({ status, isChecking }), [status, isChecking]);
};

export default useMcpDeployPrerequisitesStatus;
