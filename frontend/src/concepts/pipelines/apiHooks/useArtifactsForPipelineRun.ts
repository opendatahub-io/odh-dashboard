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
import { ArtifactTaskKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { MAX_PIPELINE_RUN_LIST_PAGES, PIPELINE_RUN_LIST_PAGE_SIZE } from './listPage';
import useRefreshAfterSettle from './useRefreshAfterSettle';

/** Pages ListArtifactTasks. Several run ids are repeated `run_ids` keys on one request. */
export const listArtifactTasksForRuns = async (
  api: PipelineAPIs,
  opts: K8sAPIOptions,
  runIds: string[],
): Promise<ArtifactTaskKF[]> => {
  if (runIds.length === 0) {
    return [];
  }
  const artifactTasks: ArtifactTaskKF[] = [];
  const seenTokens = new Set<string>();
  let pageToken: string | undefined;
  const runLabel = runIds.length === 1 ? `run ${runIds[0]}` : `runs ${runIds.join(', ')}`;

  for (let page = 0; page < MAX_PIPELINE_RUN_LIST_PAGES; page++) {
    const response = await api.listArtifactTasks(opts, {
      // Repeated keys (`run_ids=a&run_ids=b`), not a single comma-joined value.
      runIds,
      pageSize: PIPELINE_RUN_LIST_PAGE_SIZE,
      pageToken,
    });
    artifactTasks.push(...(response.artifact_tasks ?? []));
    const nextToken = response.next_page_token;
    if (!nextToken) {
      return artifactTasks;
    }
    if (seenTokens.has(nextToken)) {
      throw new Error(`ListArtifactTasks page token repeated for ${runLabel}`);
    }
    seenTokens.add(nextToken);
    pageToken = nextToken;
  }

  throw new Error(
    `ListArtifactTasks for ${runLabel} exceeded ${MAX_PIPELINE_RUN_LIST_PAGES} pages`,
  );
};

export const listAllArtifactTasks = (
  api: PipelineAPIs,
  opts: K8sAPIOptions,
  runId: string,
): Promise<ArtifactTaskKF[]> => listArtifactTasksForRuns(api, opts, [runId]);

const useArtifactsForPipelineRun = (
  run: PipelineRunKF | null,
): FetchStateObject<ArtifactTaskKF[]> => {
  const { api } = usePipelinesAPI();
  const isFinished = isPipelineRunFinished(run);

  const call = React.useCallback<FetchStateCallbackPromise<ArtifactTaskKF[]>>(
    (opts) => {
      if (!run?.run_id) {
        return Promise.reject(new NotReadyError('No pipeline run'));
      }
      return listAllArtifactTasks(api, opts, run.run_id);
    },
    [api, run?.run_id],
  );

  const state = useFetch(call, [], {
    refreshRate: 0,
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

export default useArtifactsForPipelineRun;
