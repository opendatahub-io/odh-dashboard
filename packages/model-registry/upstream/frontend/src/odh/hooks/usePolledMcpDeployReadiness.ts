import React from 'react';
import {
  useFetchState,
  APIOptions,
  FetchState,
  FetchStateCallbackPromise,
  NotReadyError,
  POLL_INTERVAL,
} from 'mod-arch-core';
import { McpDeployReadinessAnswer } from '~/odh/types/mcpDeploymentTypes';
import { isMcpDeployForbidden } from '~/odh/utils/mcpDeployErrors';

/**
 * Fetches MCP deploy readiness and re-checks it on an interval while the answer can change.
 *
 * Pass a memoized `fetchReadiness`, or `undefined` while its inputs are not ready.
 */
const usePolledMcpDeployReadiness = (
  fetchReadiness: ((opts: APIOptions) => Promise<McpDeployReadinessAnswer>) | undefined,
): FetchState<McpDeployReadinessAnswer | null> => {
  const [shouldPoll, setShouldPoll] = React.useState(false);

  const callback = React.useCallback<FetchStateCallbackPromise<McpDeployReadinessAnswer>>(
    (opts: APIOptions) => {
      if (!fetchReadiness) {
        return Promise.reject(new NotReadyError('Deploy readiness inputs are not ready'));
      }
      // A superseded (aborted) request must not change polling for the current target.
      return fetchReadiness(opts).then(
        (readiness) => {
          if (!opts.signal?.aborted) {
            setShouldPoll(
              isMcpDeployForbidden(readiness) || readiness.gatewayRequired || !readiness.deployable,
            );
          }
          return readiness;
        },
        (error) => {
          if (!opts.signal?.aborted) {
            setShouldPoll(true);
          }
          throw error;
        },
      );
    },
    [fetchReadiness],
  );

  const state = useFetchState<McpDeployReadinessAnswer | null>(callback, null, {
    initialPromisePurity: true,
  });
  const refresh = state[3];

  // Not useFetchState's refreshRate: switching that on or off fetches again at once.
  React.useEffect(() => {
    if (!shouldPoll || !fetchReadiness) {
      return undefined;
    }
    const interval = setInterval(refresh, POLL_INTERVAL);
    return () => clearInterval(interval);
  }, [shouldPoll, fetchReadiness, refresh]);

  return state;
};

export default usePolledMcpDeployReadiness;
