import React from 'react';
import { APIOptions, FetchStateCallbackPromise, NotReadyError, useFetchState } from 'mod-arch-core';
import { getMcpDeployPrerequisites } from '~/odh/api/mcpCatalogDeployment/service';
import {
  McpDeployPrerequisitesStatus,
  McpPrerequisiteNames,
  McpPrerequisiteState,
} from '~/odh/types/mcpDeploymentTypes';

/** How long after an answer a project with something missing is asked again, in milliseconds. */
export const MCP_DEPLOY_PREREQUISITES_POLL_INTERVAL = 5000;

type StatusForNamespace = { namespace: string; status: McpDeployPrerequisitesStatus };

export type McpDeployPrerequisitesCheck = {
  /** Undefined while checking, on error, or before a project is chosen. */
  status?: McpDeployPrerequisitesStatus;
  /** The selected project is being checked and has not answered yet. */
  isChecking: boolean;
};

/** Whether the project lacks something that only the user can add. */
const isWaitingOnUser = (
  status: McpDeployPrerequisitesStatus,
  createdOnDeploy: string[],
): boolean =>
  [
    ...status.serviceAccounts,
    ...status.secrets,
    ...status.configMaps.filter((configMap) => !createdOnDeploy.includes(configMap.name)),
  ].some((item) => item.state === McpPrerequisiteState.MISSING);

const NONE: string[] = [];

/**
 * Which of the named prerequisites exist in the project, asked again while something the
 * user has to create is missing, so that creating it shows up. ConfigMaps that deploying
 * creates are not waited for. Without a status, callers fall back to showing only the
 * requirements.
 */
const useMcpDeployPrerequisitesStatus = (
  namespace: string | undefined,
  names: McpPrerequisiteNames,
  configMapsCreatedOnDeploy: string[] = NONE,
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

  const [data, , error, refresh] = useFetchState<StatusForNamespace | null>(callback, null, {
    initialPromisePurity: true,
  });

  // Ignore a result left over from the previously selected project.
  const status = data && data.namespace === namespace ? data.status : undefined;
  const shouldPoll = !!status && isWaitingOnUser(status, configMapsCreatedOnDeploy);
  React.useEffect(() => {
    if (!shouldPoll) {
      return undefined;
    }
    let timer: ReturnType<typeof setTimeout>;
    let isStopped = false;
    // The next check is timed from the end of the last one, so a slow answer is not cut off.
    const scheduleCheck = () => {
      timer = setTimeout(
        () =>
          refresh().then(() => {
            if (!isStopped) {
              scheduleCheck();
            }
          }),
        MCP_DEPLOY_PREREQUISITES_POLL_INTERVAL,
      );
    };
    scheduleCheck();
    return () => {
      isStopped = true;
      clearTimeout(timer);
    };
  }, [shouldPoll, refresh]);
  const isChecking = isCheckable && !status && !error;
  return React.useMemo(() => ({ status, isChecking }), [status, isChecking]);
};

export default useMcpDeployPrerequisitesStatus;
