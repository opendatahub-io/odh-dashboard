import React from 'react';
import {
  getMcpDeployment,
  getMcpDeploymentProgress,
  McpDeploymentReadError,
} from '~/odh/api/mcpCatalogDeployment/service';
import type { McpDeployment, McpDeploymentProgress } from '~/odh/types/mcpDeploymentTypes';
import { isMcpDeployProgressSettled } from '~/odh/components/mcpDeployProgress/utils';
import {
  MCP_DEPLOY_PROGRESS_POLL_INTERVAL,
  MCP_DEPLOY_PROGRESS_REQUEST_TIMEOUT,
  MCP_DEPLOY_PROGRESS_SLOW_POLL_INTERVAL,
  MCP_DEPLOY_PROGRESS_TIMEOUT,
  MCP_DEPLOY_READ_FAILURES_BY_STATUS,
  type McpDeployReadFailure,
} from '~/odh/components/mcpDeployProgress/const';
import { isMcpServerRunning } from '~/odh/utils/mcpServerConditions';

const getReadFailure = (
  results: PromiseSettledResult<unknown>[],
): McpDeployReadFailure | undefined =>
  results
    .map((result) =>
      result.status === 'rejected' && result.reason instanceof McpDeploymentReadError
        ? MCP_DEPLOY_READ_FAILURES_BY_STATUS[result.reason.code]
        : undefined,
    )
    .find((failure) => failure !== undefined);

export type McpDeploymentProgressResult = {
  deployment: McpDeployment | undefined;
  details: McpDeploymentProgress | undefined;
  timedOut: boolean;
  readFailure: McpDeployReadFailure | undefined;
};

type Progress = McpDeploymentProgressResult & { uid: string };

// A server that can't start never reports a final failure, hence the timeout and slower checks.
const useMcpDeploymentProgress = (
  created: McpDeployment | undefined,
): McpDeploymentProgressResult => {
  const [progress, setProgress] = React.useState<Progress>();

  React.useEffect(() => {
    if (!created || isMcpServerRunning(created.conditions)) {
      return undefined;
    }
    const controller = new AbortController();
    const startedAt = Date.now();
    const queryParams = { namespace: created.namespace };
    let deployment = created;
    let details: McpDeploymentProgress | undefined;
    let timer: ReturnType<typeof setTimeout>;

    const poll = async () => {
      const request = new AbortController();
      const abortRequest = () => request.abort();
      controller.signal.addEventListener('abort', abortRequest);
      const requestTimer = setTimeout(abortRequest, MCP_DEPLOY_PROGRESS_REQUEST_TIMEOUT);
      const opts = { signal: request.signal };
      const [latest, latestDetails] = await Promise.allSettled([
        getMcpDeployment('', queryParams)(opts, created.name),
        getMcpDeploymentProgress('', queryParams)(opts, created.name),
      ]);
      clearTimeout(requestTimer);
      controller.signal.removeEventListener('abort', abortRequest);
      if (controller.signal.aborted) {
        return;
      }
      const readFailure = getReadFailure([latest, latestDetails]);
      deployment = latest.status === 'fulfilled' ? latest.value : deployment;
      details = latestDetails.status === 'fulfilled' ? latestDetails.value : details;
      const isSlow = Date.now() - startedAt >= MCP_DEPLOY_PROGRESS_TIMEOUT;
      const timedOut = isSlow && !isMcpServerRunning(deployment.conditions);
      setProgress({ uid: created.uid, deployment, details, timedOut, readFailure });
      if (!readFailure && !isMcpDeployProgressSettled(deployment, details)) {
        timer = setTimeout(
          poll,
          isSlow ? MCP_DEPLOY_PROGRESS_SLOW_POLL_INTERVAL : MCP_DEPLOY_PROGRESS_POLL_INTERVAL,
        );
      }
    };
    timer = setTimeout(poll, MCP_DEPLOY_PROGRESS_POLL_INTERVAL);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [created]);

  const current = progress && progress.uid === created?.uid ? progress : undefined;
  return React.useMemo(
    () => ({
      deployment: current?.deployment ?? created,
      details: current?.details,
      timedOut: current?.timedOut ?? false,
      readFailure: current?.readFailure,
    }),
    [created, current],
  );
};

export default useMcpDeploymentProgress;
