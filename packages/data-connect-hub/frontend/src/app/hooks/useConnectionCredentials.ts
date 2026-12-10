import { APIOptions, FetchStateCallbackPromise, useFetchState } from 'mod-arch-core';
import React from 'react';
import { getConnectionCredentials } from '~/app/api/dch';

export const useConnectionCredentials = (
  namespace: string,
  connectionId: string,
  fetchEnabled = true,
): [Record<string, string> | null, boolean, Error | undefined] => {
  const callback = React.useCallback<FetchStateCallbackPromise<Record<string, string> | null>>(
    async (opts: APIOptions) => {
      // useFetchState treats an undefined promise result as an error, so disabled
      // fetches intentionally resolve to null instead.
      if (!namespace || !connectionId || !fetchEnabled) {
        return null;
      }
      const response = await getConnectionCredentials('')(opts, namespace, connectionId);
      return response.credentials;
    },
    [connectionId, fetchEnabled, namespace],
  );

  const [credentials, loaded, error] = useFetchState<Record<string, string> | null>(
    callback,
    null,
    { initialPromisePurity: true },
  );
  return [credentials, loaded, error];
};
