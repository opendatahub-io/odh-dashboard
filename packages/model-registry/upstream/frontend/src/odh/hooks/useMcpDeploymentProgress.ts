import React from 'react';
import { getMcpDeployment, getMcpDeploymentProgress } from '~/odh/api/mcpCatalogDeployment/service';
import type { McpDeployment, McpDeploymentProgress } from '~/odh/types/mcpDeploymentTypes';
import { isMcpDeploymentRunning } from '~/odh/utils/mcpDeployProgress';

export const MCP_DEPLOY_PROGRESS_POLL_INTERVAL = 2000;
/** After this long the server counts as slow to start; the checks go on, less often. */
export const MCP_DEPLOY_PROGRESS_TIMEOUT = 120000;
export const MCP_DEPLOY_PROGRESS_SLOW_POLL_INTERVAL = 10000;
/** How long one read may take before it is dropped, so a stalled request can't stop the polling. */
export const MCP_DEPLOY_PROGRESS_REQUEST_TIMEOUT = 10000;

type Progress = {
  uid: string;
  deployment: McpDeployment;
  details?: McpDeploymentProgress;
  timedOut: boolean;
  checkedAt: number;
};

export type McpDeploymentProgressResult = {
  deployment: McpDeployment | undefined;
  /** Gateway objects and pod events, when they could be read. */
  details: McpDeploymentProgress | undefined;
  timedOut: boolean;
  /** When the last check finished, in milliseconds; undefined before the first one. */
  checkedAt: number | undefined;
};

/**
 * Follows a just-created deployment until its server is running, re-reading it and its
 * startup details on an interval for as long as the caller is mounted. A server that can't
 * start (for example for a missing service account) never reports a final failure, so after
 * a while it is reported as timed out; the checks go on, less often, in case it starts late.
 */
const useMcpDeploymentProgress = (
  created: McpDeployment | undefined,
  hasGateway: boolean,
): McpDeploymentProgressResult => {
  const [progress, setProgress] = React.useState<Progress>();

  React.useEffect(() => {
    if (!created || isMcpDeploymentRunning(created, hasGateway)) {
      return undefined;
    }
    const controller = new AbortController();
    const startedAt = Date.now();
    const queryParams = { namespace: created.namespace };
    let timer: ReturnType<typeof setTimeout>;

    const poll = async () => {
      const request = new AbortController();
      const abortRequest = () => request.abort();
      controller.signal.addEventListener('abort', abortRequest);
      const requestTimer = setTimeout(abortRequest, MCP_DEPLOY_PROGRESS_REQUEST_TIMEOUT);
      const opts = { signal: request.signal };
      // A failed or timed-out read keeps the last known value and is retried on the next tick.
      const [latest, details] = await Promise.all([
        getMcpDeployment('', queryParams)(opts, created.name).catch(() => undefined),
        getMcpDeploymentProgress('', queryParams)(opts, created.name).catch(() => undefined),
      ]);
      clearTimeout(requestTimer);
      controller.signal.removeEventListener('abort', abortRequest);
      if (controller.signal.aborted) {
        return;
      }
      const running = isMcpDeploymentRunning(latest, hasGateway);
      const checkedAt = Date.now();
      const timedOut = !running && checkedAt - startedAt >= MCP_DEPLOY_PROGRESS_TIMEOUT;
      setProgress((previous) => {
        const last = previous?.uid === created.uid ? previous : undefined;
        return {
          uid: created.uid,
          deployment: latest ?? last?.deployment ?? created,
          details: details ?? last?.details,
          timedOut,
          checkedAt,
        };
      });
      if (!running) {
        timer = setTimeout(
          poll,
          timedOut ? MCP_DEPLOY_PROGRESS_SLOW_POLL_INTERVAL : MCP_DEPLOY_PROGRESS_POLL_INTERVAL,
        );
      }
    };
    timer = setTimeout(poll, MCP_DEPLOY_PROGRESS_POLL_INTERVAL);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [created, hasGateway]);

  const current = progress && progress.uid === created?.uid ? progress : undefined;
  return {
    deployment: current?.deployment ?? created,
    details: current?.details,
    timedOut: current?.timedOut ?? false,
    checkedAt: current?.checkedAt,
  };
};

export default useMcpDeploymentProgress;
