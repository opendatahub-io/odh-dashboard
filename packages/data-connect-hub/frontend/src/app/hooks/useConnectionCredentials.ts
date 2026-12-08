import { APIOptions, FetchStateCallbackPromise, useFetchState } from 'mod-arch-core';
import React from 'react';
import { getConnectionCredentials } from '~/app/api/dch';

export const useConnectionCredentials = (
  namespace: string,
  connectionId: string,
  fetchEnabled = true,
): [Record<string, string> | undefined, boolean, Error | undefined] => {
  const callback = React.useCallback<FetchStateCallbackPromise<Record<string, string> | undefined>>(
    async (opts: APIOptions) => {
      if (!namespace || !connectionId || !fetchEnabled) {
        return undefined;
      }
      const response = await getConnectionCredentials('')(opts, namespace, connectionId);
      return response.credentials;
    },
    [connectionId, fetchEnabled, namespace],
  );

  const [credentials, loaded, error] = useFetchState<Record<string, string> | undefined>(
    callback,
    undefined,
    { initialPromisePurity: true },
  );
  return [credentials, loaded, error];
};
