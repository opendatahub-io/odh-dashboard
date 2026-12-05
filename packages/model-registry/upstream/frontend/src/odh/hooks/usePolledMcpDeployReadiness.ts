import React from 'react';
import {
  useFetchState,
  APIOptions,
  FetchState,
  FetchStateCallbackPromise,
  NotReadyError,
  POLL_INTERVAL,
} from 'mod-arch-core';
import { McpServerDeployReadiness } from '~/odh/types/mcpDeploymentTypes';
import { McpDeployForbiddenError } from '~/odh/utils/mcpDeployErrors';

/**
 * Fetches MCP deploy readiness and re-checks it on an interval while the answer can change
 * what the user sees: while an MCP gateway is required (so gateways added or removed by an
 * administrator show up without a reload), while the server is not deployable, or after a
 * failed check. Images that need nothing are not polled.
 *
 * Pass a memoized `fetchReadiness`, or `undefined` while its inputs are not ready.
 */
const usePolledMcpDeployReadiness = (
  fetchReadiness: ((opts: APIOptions) => Promise<McpServerDeployReadiness>) | undefined,
): FetchState<McpServerDeployReadiness | null> => {
  const [shouldPoll, setShouldPoll] = React.useState(false);

  const callback = React.useCallback<FetchStateCallbackPromise<McpServerDeployReadiness>>(
    (opts: APIOptions) => {
      if (!fetchReadiness) {
        return Promise.reject(new NotReadyError('Deploy readiness inputs are not ready'));
      }
      // A superseded (aborted) request must not change polling for the current target.
      return fetchReadiness(opts).then(
        (readiness) => {
          if (!opts.signal?.aborted) {
            setShouldPoll(readiness.gatewayRequired || !readiness.deployable);
          }
          return readiness;
        },
        (error) => {
          if (!opts.signal?.aborted) {
            // A refusal for lack of permission won't change by asking again.
            setShouldPoll(!(error instanceof McpDeployForbiddenError));
          }
          throw error;
        },
      );
    },
    [fetchReadiness],
  );

  return useFetchState<McpServerDeployReadiness | null>(callback, null, {
    initialPromisePurity: true,
    refreshRate: shouldPoll ? POLL_INTERVAL : undefined,
  });
};

export default usePolledMcpDeployReadiness;
