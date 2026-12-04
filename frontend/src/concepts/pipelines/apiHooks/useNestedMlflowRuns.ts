import React from 'react';
import useFetch, {
  FetchStateCallbackPromise,
  FetchStateObject,
  NotReadyError,
} from '@odh-dashboard/ui-core/hooks/useFetch';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { MlflowNestedRun } from '#~/concepts/pipelines/content/tables/pipelineRun/types';
import {
  extractMlflowNestedRuns,
  getMlflowRunId,
} from '#~/concepts/pipelines/content/tables/pipelineRun/utils';
import { listAllTasks } from './useTasksForPipelineRun';

export const useNestedMlflowRuns = (
  runs: PipelineRunKF[],
  enabled: boolean,
): FetchStateObject<Partial<Record<string, MlflowNestedRun[]>>> => {
  const { api } = usePipelinesAPI();
  const runKey = runs.map((run) => run.run_id).join(',');

  const call = React.useCallback<
    FetchStateCallbackPromise<Partial<Record<string, MlflowNestedRun[]>>>
  >(
    async (opts) => {
      if (!enabled || runKey === '') {
        return Promise.reject(new NotReadyError('Nested MLflow runs are not requested'));
      }

      const loaded = await Promise.all(
        runs.map(async (run) => {
          const tasks = await listAllTasks(api, opts, run.run_id);
          return {
            runId: run.run_id,
            nested: extractMlflowNestedRuns(tasks, getMlflowRunId(run)),
          };
        }),
      );

      return loaded.reduce<Partial<Record<string, MlflowNestedRun[]>>>((acc, entry) => {
        if (entry.nested.length > 0) {
          acc[entry.runId] = entry.nested;
        }
        return acc;
      }, {});
    },
    // `runs` is read for the ids in runKey. A new array with the same ids must not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, enabled, runKey],
  );

  return useFetch(call, {}, { initialPromisePurity: true });
};
