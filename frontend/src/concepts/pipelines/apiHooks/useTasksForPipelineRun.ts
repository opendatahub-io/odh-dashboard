import * as React from 'react';
import useFetch, {
  FetchStateCallbackPromise,
  FetchStateObject,
  NotReadyError,
} from '@odh-dashboard/ui-core/hooks/useFetch';
import { K8sAPIOptions } from '#~/k8sTypes';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { isPipelineRunFinished } from '#~/concepts/pipelines/apiHooks/usePipelineRunById';
import { PipelineAPIs } from '#~/concepts/pipelines/types';
import { PipelineRunKF, PipelineTaskKF } from '#~/concepts/pipelines/kfTypes';
import { MAX_PIPELINE_RUN_LIST_PAGES, PIPELINE_RUN_LIST_PAGE_SIZE } from './listPage';
import useRefreshAfterSettle from './useRefreshAfterSettle';

export const listAllTasks = async (
  api: PipelineAPIs,
  opts: K8sAPIOptions,
  runId: string,
): Promise<PipelineTaskKF[]> => {
  const tasks: PipelineTaskKF[] = [];
  const seenTokens = new Set<string>();
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_PIPELINE_RUN_LIST_PAGES; page++) {
    const response = await api.listTasks(opts, runId, {
      pageSize: PIPELINE_RUN_LIST_PAGE_SIZE,
      pageToken,
    });
    tasks.push(...(response.tasks ?? []));
    const nextToken = response.next_page_token;
    if (!nextToken) {
      return tasks;
    }
    if (seenTokens.has(nextToken)) {
      throw new Error(`ListTasks page token repeated for run ${runId}`);
    }
    seenTokens.add(nextToken);
    pageToken = nextToken;
  }

  throw new Error(`ListTasks for run ${runId} exceeded ${MAX_PIPELINE_RUN_LIST_PAGES} pages`);
};

const useTasksForPipelineRun = (run: PipelineRunKF | null): FetchStateObject<PipelineTaskKF[]> => {
  const { api } = usePipelinesAPI();
  const isFinished = isPipelineRunFinished(run);

  const call = React.useCallback<FetchStateCallbackPromise<PipelineTaskKF[]>>(
    (opts) => {
      if (!run?.run_id) {
        return Promise.reject(new NotReadyError('No pipeline run'));
      }
      return listAllTasks(api, opts, run.run_id);
    },
    [api, run?.run_id],
  );

  const state = useFetch(call, [], {
    refreshRate: 0,
    // Drop the previous run's tasks as soon as run_id changes.
    initialPromisePurity: true,
  });
  const refresh = useRefreshAfterSettle(
    state.refresh,
    Boolean(run?.run_id) && !isFinished,
    state.loaded || Boolean(state.error),
    state.error ?? state.data,
  );

  return { ...state, refresh };
};

export default useTasksForPipelineRun;
