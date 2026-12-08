import React from 'react';
import useFetchState, {
  FetchState,
  FetchStateCallbackPromise,
} from '@odh-dashboard/ui-core/hooks/useFetchState';
import { K8sAPIOptions } from '#~/k8sTypes';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { PipelineAPIs } from '#~/concepts/pipelines/types';
import { ArtifactKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { listArtifactTasksForRuns } from '#~/concepts/pipelines/apiHooks/useArtifactsForPipelineRun';
import { listAllTasks } from '#~/concepts/pipelines/apiHooks/useTasksForPipelineRun';
import { allSettledPromises } from '#~/utilities/allSettledPromises';
import {
  compareArtifactsFromTasks,
  linkedOutputArtifactIds,
  runHasEmptyOutputGroup,
  tasksWithLinkedOutputArtifacts,
} from './compareArtifacts';
import { CompareRunArtifacts } from './types';

export const loadCompareRunArtifacts = async (
  api: PipelineAPIs,
  opts: K8sAPIOptions,
  runs: PipelineRunKF[],
): Promise<CompareRunArtifacts[]> => {
  const selected = runs.filter((run) => run.run_id.length > 0);
  if (selected.length === 0) {
    return [];
  }
  const runIds = selected.map((run) => run.run_id);

  const tasksByRun = await Promise.all(runIds.map((runId) => listAllTasks(api, opts, runId)));
  const runIdsNeedingLinks = selected.flatMap((run, index) =>
    runHasEmptyOutputGroup(tasksByRun[index] ?? []) ? [run.run_id] : [],
  );
  const links =
    runIdsNeedingLinks.length > 0
      ? await listArtifactTasksForRuns(api, opts, runIdsNeedingLinks)
      : [];
  const artifactsById = new Map<string, ArtifactKF>();
  const [loadedLinks, failedLinks] = await allSettledPromises<
    { artifactId: string; artifact: ArtifactKF },
    unknown
  >(
    linkedOutputArtifactIds(tasksByRun.flat(), links).map(async (artifactId) => ({
      artifactId,
      artifact: await api.getArtifactResource(opts, artifactId),
    })),
  );
  loadedLinks.forEach((result) => {
    artifactsById.set(result.value.artifactId, result.value.artifact);
  });
  const abortFailure = failedLinks.find((failure) => {
    const { reason } = failure;
    return opts.signal?.aborted || (reason instanceof Error && reason.name === 'AbortError');
  });
  if (abortFailure) {
    const { reason } = abortFailure;
    throw reason instanceof Error ? reason : new Error('The operation was aborted.');
  }

  return selected.map((run, index) => ({
    run,
    artifacts: compareArtifactsFromTasks(
      run,
      tasksWithLinkedOutputArtifacts(tasksByRun[index] ?? [], links, artifactsById),
    ),
  }));
};

const useCompareRunArtifacts = (runs: PipelineRunKF[]): FetchState<CompareRunArtifacts[]> => {
  const { api } = usePipelinesAPI();

  const call = React.useCallback<FetchStateCallbackPromise<CompareRunArtifacts[]>>(
    (opts) => loadCompareRunArtifacts(api, opts, runs),
    [api, runs],
  );

  return useFetchState(call, []);
};

export default useCompareRunArtifacts;
