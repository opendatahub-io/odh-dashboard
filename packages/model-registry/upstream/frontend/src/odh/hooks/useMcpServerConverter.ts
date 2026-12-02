import React from 'react';
import {
  useFetchState,
  useQueryParamNamespaces,
  APIOptions,
  FetchStateCallbackPromise,
  NotReadyError,
} from 'mod-arch-core';
import { getMcpServerConverter } from '~/odh/api/mcpCatalogDeployment/service';
import { McpServerConversion } from '~/odh/types/mcpDeploymentTypes';

const useMcpServerConverter = (
  serverId: string,
): [data: McpServerConversion | null, loaded: boolean, error: Error | undefined] => {
  // The model registries namespace is required by the BFF for catalog API calls
  const queryParams = useQueryParamNamespaces();

  const callback = React.useCallback<FetchStateCallbackPromise<McpServerConversion>>(
    (opts: APIOptions) => {
      if (!serverId) {
        return Promise.reject(new NotReadyError('No server id'));
      }
      return getMcpServerConverter('', queryParams)(opts, serverId);
    },
    [serverId, queryParams],
  );

  const [data, loaded, error] = useFetchState<McpServerConversion | null>(callback, null, {
    initialPromisePurity: true,
  });

  return [data, loaded, error];
};

export default useMcpServerConverter;
