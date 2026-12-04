import React from 'react';
import useFetchState, {
  FetchState,
  FetchStateCallbackPromise,
} from '@odh-dashboard/ui-core/hooks/useFetchState';
import { K8sAPIOptions } from '#~/k8sTypes';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { PipelineAPIs } from '#~/concepts/pipelines/types';
import { PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { listArtifactTasksForRuns } from '#~/concepts/pipelines/apiHooks/useArtifactsForPipelineRun';
import { listAllTasks } from '#~/concepts/pipelines/apiHooks/useTasksForPipelineRun';
import { compareArtifactsFromTasks } from './compareArtifacts';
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

  const [tasksByRun] = await Promise.all([
    Promise.all(runIds.map((runId) => listAllTasks(api, opts, runId))),
    listArtifactTasksForRuns(api, opts, runIds),
  ]);

  return selected.map((run, index) => ({
    run,
    artifacts: compareArtifactsFromTasks(run, tasksByRun[index] ?? []),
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
