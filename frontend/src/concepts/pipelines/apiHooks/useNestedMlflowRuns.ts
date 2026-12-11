import React from 'react';
import useFetch, {
  FetchStateCallbackPromise,
  FetchStateObject,
  NotReadyError,
} from '@odh-dashboard/ui-core/hooks/useFetch';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { PipelineRunKF, PipelineTaskKF } from '#~/concepts/pipelines/kfTypes';
import { MlflowNestedRun } from '#~/concepts/pipelines/content/tables/pipelineRun/types';
import {
  extractMlflowNestedRuns,
  getMlflowRunId,
} from '#~/concepts/pipelines/content/tables/pipelineRun/utils';
import { listAllTasks } from './useTasksForPipelineRun';

type RunTasks = {
  runId: string;
  tasks: PipelineTaskKF[];
};

/** Exclude the current root id. A later `plugins_output.root_run_id` must not require another ListTasks. */
const nestedRunsFromLoaded = (
  loaded: RunTasks[],
  runs: PipelineRunKF[],
): Partial<Record<string, MlflowNestedRun[]>> => {
  const runsById = new Map(runs.map((run) => [run.run_id, run]));
  return loaded.reduce<Partial<Record<string, MlflowNestedRun[]>>>((acc, entry) => {
    const run = runsById.get(entry.runId);
    const nested = extractMlflowNestedRuns(entry.tasks, run ? getMlflowRunId(run) : undefined);
    if (nested.length > 0) {
      acc[entry.runId] = nested;
    }
    return acc;
  }, {});
};

export const useNestedMlflowRuns = (
  runs: PipelineRunKF[],
  enabled: boolean,
): FetchStateObject<Partial<Record<string, MlflowNestedRun[]>>> => {
  const { api } = usePipelinesAPI();
  const runKey = runs.map((run) => run.run_id).join(',');

  const call = React.useCallback<FetchStateCallbackPromise<RunTasks[]>>(
    async (opts) => {
      if (!enabled || runKey === '') {
        return Promise.reject(new NotReadyError('Nested MLflow runs are not requested'));
      }

      return Promise.all(
        runs.map(async (run) => ({
          runId: run.run_id,
          tasks: await listAllTasks(api, opts, run.run_id),
        })),
      );
    },
    // `runs` is read for the ids in runKey. A new array with the same ids must not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, enabled, runKey],
  );

  const {
    data: loadedTasks,
    loaded,
    error,
    refresh: refreshTasks,
  } = useFetch(call, [], { initialPromisePurity: true });
  const data = React.useMemo(() => nestedRunsFromLoaded(loadedTasks, runs), [loadedTasks, runs]);
  const refresh = React.useCallback(async () => {
    const nextTasks = await refreshTasks();
    return nextTasks ? nestedRunsFromLoaded(nextTasks, runs) : undefined;
  }, [refreshTasks, runs]);

  return { data, loaded, error, refresh };
};
