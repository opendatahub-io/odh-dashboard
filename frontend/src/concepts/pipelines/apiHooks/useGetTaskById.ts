import * as React from 'react';
import useFetch, {
  FetchStateCallbackPromise,
  FetchStateObject,
  NotReadyError,
} from '@odh-dashboard/ui-core/hooks/useFetch';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { PipelineTaskKF } from '#~/concepts/pipelines/kfTypes';

const useGetTaskById = (
  runId?: string,
  taskId?: string,
  refreshRate = 0,
): FetchStateObject<PipelineTaskKF | null> => {
  const { api } = usePipelinesAPI();

  const call = React.useCallback<FetchStateCallbackPromise<PipelineTaskKF | null>>(
    (opts) => {
      if (!runId || !taskId) {
        return Promise.reject(new NotReadyError('No pipeline task'));
      }
      return api.getTask(opts, runId, taskId);
    },
    [api, runId, taskId],
  );

  return useFetch(call, null, { initialPromisePurity: true, refreshRate });
};

export default useGetTaskById;
