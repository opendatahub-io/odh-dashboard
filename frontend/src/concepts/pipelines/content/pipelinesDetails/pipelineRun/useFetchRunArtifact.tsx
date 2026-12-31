import React from 'react';
import useFetch, {
  FetchStateCallbackPromise,
  FetchStateObject,
  NotReadyError,
} from '@odh-dashboard/ui-core/hooks/useFetch';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { ArtifactKF } from '#~/concepts/pipelines/kfTypes';
import { listArtifactsForRun } from '#~/concepts/pipelines/apiHooks/useArtifactsForPipelineRun';

export const useFetchRunArtifact = (runId?: string): FetchStateObject<ArtifactKF[]> => {
  const { api } = usePipelinesAPI();

  const fetchArtifacts = React.useCallback<FetchStateCallbackPromise<ArtifactKF[]>>(
    (opts) => {
      if (!runId) {
        return Promise.reject(new NotReadyError('Run ID is required'));
      }
      return listArtifactsForRun(api, opts, runId);
    },
    [api, runId],
  );

  return useFetch(fetchArtifacts, [], { initialPromisePurity: true });
};
