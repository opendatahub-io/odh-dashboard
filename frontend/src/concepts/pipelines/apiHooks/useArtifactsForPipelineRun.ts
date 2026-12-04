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
import { ArtifactKF, ArtifactTaskKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { MAX_PIPELINE_RUN_LIST_PAGES, PIPELINE_RUN_LIST_PAGE_SIZE } from './listPage';
import useRefreshAfterSettle from './useRefreshAfterSettle';

export const listAllArtifactTasks = async (
  api: Pick<PipelineAPIs, 'listArtifactTasks'>,
  opts: K8sAPIOptions,
  runId: string,
): Promise<ArtifactTaskKF[]> => {
  const artifactTasks: ArtifactTaskKF[] = [];
  const seenTokens = new Set<string>();
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_PIPELINE_RUN_LIST_PAGES; page++) {
    const response = await api.listArtifactTasks(opts, {
      // One id is still the repeated-key form (`run_ids=runId`), not `run_ids={runId}`.
      runIds: [runId],
      pageSize: PIPELINE_RUN_LIST_PAGE_SIZE,
      pageToken,
    });
    artifactTasks.push(...(response.artifact_tasks ?? []));
    const nextToken = response.next_page_token;
    if (!nextToken) {
      return artifactTasks;
    }
    if (seenTokens.has(nextToken)) {
      throw new Error(`ListArtifactTasks page token repeated for run ${runId}`);
    }
    seenTokens.add(nextToken);
    pageToken = nextToken;
  }

  throw new Error(
    `ListArtifactTasks for run ${runId} exceeded ${MAX_PIPELINE_RUN_LIST_PAGES} pages`,
  );
};

/** Artifacts linked to one run. ListArtifactTasks has the ids; GetArtifact has type and metadata. */
export const listArtifactsForRun = async (
  api: Pick<PipelineAPIs, 'listArtifactTasks' | 'getArtifactResource'>,
  opts: K8sAPIOptions,
  runId: string,
): Promise<ArtifactKF[]> => {
  const links = await listAllArtifactTasks(api, opts, runId);
  const artifactIds = [
    ...new Set(links.map((link) => link.artifact_id).filter((artifactId) => artifactId !== '')),
  ];
  return Promise.all(artifactIds.map((artifactId) => api.getArtifactResource(opts, artifactId)));
};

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
