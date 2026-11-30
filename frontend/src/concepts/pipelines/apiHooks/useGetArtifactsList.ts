import React from 'react';
import useFetchState, {
  FetchState,
  NotReadyError,
} from '@odh-dashboard/ui-core/hooks/useFetchState';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { ListArtifactsResponseKF } from '#~/concepts/pipelines/kfTypes';

export const useGetArtifactsList = (
  pageToken?: string,
  pageSize = 10,
  filter?: string,
): FetchState<ListArtifactsResponseKF | undefined> => {
  const { api, namespace } = usePipelinesAPI();

  const fetchArtifactsList = React.useCallback(
    async (opts: Parameters<typeof api.listArtifactResources>[0]) => {
      try {
        return await api.listArtifactResources(opts, {
          namespace,
          pageSize,
          pageToken,
          sortBy: 'created_at desc',
          filter,
        });
      } catch (error) {
        if (error instanceof NotReadyError) {
          throw new Error('Pipeline server is not ready. Retry loading artifacts in a moment.');
        }
        throw error;
      }
    },
    [api, namespace, pageSize, pageToken, filter],
  );

  return useFetchState(fetchArtifactsList, undefined, { initialPromisePurity: true });
};
