import { APIOptions, FetchStateCallbackPromise, NotReadyError, useFetchState } from 'mod-arch-core';
import React from 'react';
import { getConnectionAssets } from '~/app/api/dch';
import { ConnectionAssetSummary } from '~/app/types';

export const useConnectionAssets = (
  namespace: string,
  connectionId: string,
  fetchEnabled = true,
): [ConnectionAssetSummary[], boolean, Error | undefined] => {
  const callback = React.useCallback<FetchStateCallbackPromise<ConnectionAssetSummary[]>>(
    async (opts: APIOptions) => {
      if (!namespace || !connectionId || !fetchEnabled) {
        throw new NotReadyError('Connection not available');
      }
      const response = await getConnectionAssets('')(opts, namespace, connectionId);
      return response.assets;
    },
    [connectionId, fetchEnabled, namespace],
  );

  const [assets, loaded, error] = useFetchState<ConnectionAssetSummary[]>(callback, [], {
    initialPromisePurity: true,
  });
  return [assets, loaded, error];
};
