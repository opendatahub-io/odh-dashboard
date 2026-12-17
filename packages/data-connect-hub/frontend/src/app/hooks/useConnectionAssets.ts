import {
  APIOptions,
  FetchStateCallbackPromise,
  FetchStateRefreshPromise,
  useFetchState,
} from 'mod-arch-core';
import React from 'react';
import { getConnectionAssets } from '~/app/api/dch';
import { ConnectedAsset } from '~/app/types';

const EMPTY_ASSETS: ConnectedAsset[] = [];

export const useConnectionAssets = (
  namespace: string,
  connectionId: string,
  fetchEnabled = true,
): [ConnectedAsset[], boolean, Error | undefined, FetchStateRefreshPromise<ConnectedAsset[]>] => {
  const callback = React.useCallback<FetchStateCallbackPromise<ConnectedAsset[]>>(
    async (opts: APIOptions) => {
      if (!namespace || !connectionId || !fetchEnabled) {
        return EMPTY_ASSETS;
      }
      return getConnectionAssets('')(opts, namespace, connectionId);
    },
    [connectionId, fetchEnabled, namespace],
  );
  return useFetchState<ConnectedAsset[]>(callback, EMPTY_ASSETS, {
    initialPromisePurity: true,
  });
};
