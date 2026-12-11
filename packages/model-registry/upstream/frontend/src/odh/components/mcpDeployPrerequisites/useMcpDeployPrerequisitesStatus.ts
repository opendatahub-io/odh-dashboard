import React from 'react';
import {
  APIOptions,
  FetchState,
  FetchStateCallbackPromise,
  NotReadyError,
  useDeepCompareMemoize,
  useFetchState,
} from 'mod-arch-core';
import { getMcpDeployPrerequisites } from '~/odh/api/mcpCatalogDeployment/service';
import { McpDeployPrerequisitesStatus, McpPrerequisiteNames } from '~/odh/types/mcpDeploymentTypes';
import { MCP_DEPLOY_PREREQUISITES_POLL_INTERVAL } from '~/odh/components/mcpDeployPrerequisites/const';

/** Polls while there is a project and a name, so objects created or deleted meanwhile show up. */
const useMcpDeployPrerequisitesStatus = (
  namespace: string | undefined,
  names: McpPrerequisiteNames,
): FetchState<McpDeployPrerequisitesStatus | null> => {
  const stableNames = useDeepCompareMemoize(names);
  const isCheckable =
    !!namespace &&
    (stableNames.serviceAccounts.length > 0 ||
      stableNames.configMaps.length > 0 ||
      stableNames.secrets.length > 0);
  const callback = React.useCallback<
    FetchStateCallbackPromise<McpDeployPrerequisitesStatus | null>
  >(
    (opts: APIOptions) => {
      if (!namespace || !isCheckable) {
        return Promise.reject(new NotReadyError('No project or prerequisites'));
      }
      return getMcpDeployPrerequisites('', { namespace })(opts, stableNames);
    },
    [namespace, stableNames, isCheckable],
  );

  const fetchState = useFetchState<McpDeployPrerequisitesStatus | null>(callback, null, {
    initialPromisePurity: true,
  });
  const [, loaded, error, refresh] = fetchState;

  // The first check is left to finish, whatever it answers.
  const shouldPoll = isCheckable && (loaded || !!error);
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
  return fetchState;
};

export default useMcpDeployPrerequisitesStatus;
