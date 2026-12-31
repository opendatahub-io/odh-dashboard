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
import {
  ArtifactKF,
  ArtifactTaskKF,
  ListArtifactTasksResponseKF,
  PipelineRunKF,
} from '#~/concepts/pipelines/kfTypes';
import { MAX_PIPELINE_RUN_LIST_PAGES, PIPELINE_RUN_LIST_PAGE_SIZE } from './listPage';
import useRefreshAfterSettle from './useRefreshAfterSettle';

/**
 * ListArtifactTasks stopped before the list was complete.
 * `tasks` are the pages already loaded for that run. An empty list means the first page failed.
 */
export class ArtifactTaskListError extends Error {
  readonly runId: string;

  readonly tasks: ArtifactTaskKF[];

  constructor(runId: string, tasks: ArtifactTaskKF[], message: string) {
    super(message);
    this.name = 'ArtifactTaskListError';
    this.runId = runId;
    this.tasks = tasks;
  }
}

/** The run used its own page budget. `tasks` are the pages already loaded. */
export class ArtifactTaskPageLimitError extends ArtifactTaskListError {
  constructor(runId: string, tasks: ArtifactTaskKF[]) {
    super(
      runId,
      tasks,
      `ListArtifactTasks for run ${runId} exceeded ${MAX_PIPELINE_RUN_LIST_PAGES} pages`,
    );
    this.name = 'ArtifactTaskPageLimitError';
  }
}

const isAbortError = (error: unknown): boolean =>
  error instanceof Error && error.name === 'AbortError';

const listArtifactTasksForRun = async (
  api: Pick<PipelineAPIs, 'listArtifactTasks'>,
  opts: K8sAPIOptions,
  runId: string,
): Promise<ArtifactTaskKF[]> => {
  const artifactTasks: ArtifactTaskKF[] = [];
  const seenTokens = new Set<string>();
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_PIPELINE_RUN_LIST_PAGES; page++) {
    let response: ListArtifactTasksResponseKF;
    try {
      response = await api.listArtifactTasks(opts, {
        runIds: [runId],
        pageSize: PIPELINE_RUN_LIST_PAGE_SIZE,
        pageToken,
      });
    } catch (error) {
      if (isAbortError(error) || error instanceof ArtifactTaskListError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : 'ListArtifactTasks failed';
      throw new ArtifactTaskListError(runId, artifactTasks, message);
    }
    artifactTasks.push(...(response.artifact_tasks ?? []));
    const nextToken = response.next_page_token;
    if (!nextToken) {
      return artifactTasks;
    }
    if (seenTokens.has(nextToken)) {
      throw new ArtifactTaskListError(
        runId,
        artifactTasks,
        `ListArtifactTasks page token repeated for run ${runId}`,
      );
    }
    seenTokens.add(nextToken);
    pageToken = nextToken;
  }

  throw new ArtifactTaskPageLimitError(runId, artifactTasks);
};

/** Pages each run on its own so one run's page budget cannot fail the others. */
export const listArtifactTasksForRuns = async (
  api: Pick<PipelineAPIs, 'listArtifactTasks'>,
  opts: K8sAPIOptions,
  runIds: string[],
): Promise<ArtifactTaskKF[]> => {
  if (runIds.length === 0) {
    return [];
  }
  const lists = await Promise.all(runIds.map((runId) => listArtifactTasksForRun(api, opts, runId)));
  return lists.flat();
};

export const listAllArtifactTasks = (
  api: Pick<PipelineAPIs, 'listArtifactTasks'>,
  opts: K8sAPIOptions,
  runId: string,
): Promise<ArtifactTaskKF[]> => listArtifactTasksForRuns(api, opts, [runId]);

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
