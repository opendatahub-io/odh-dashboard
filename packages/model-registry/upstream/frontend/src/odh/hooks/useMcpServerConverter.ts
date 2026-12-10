import React from 'react';
import {
  useFetchState,
  useQueryParamNamespaces,
  APIOptions,
  FetchStateCallbackPromise,
  NotReadyError,
} from 'mod-arch-core';
import { getMcpServerConverter } from '~/odh/api/mcpCatalogDeployment/service';
import { McpServerConversionResult } from '~/odh/types/mcpCatalogDeploymentTypes';

const useMcpServerConverter = (
  serverId: string,
): [data: McpServerConversionResult | null, loaded: boolean, error: Error | undefined] => {
  // The model registries namespace is required by the BFF for catalog API calls
  const queryParams = useQueryParamNamespaces();

  const callback = React.useCallback<FetchStateCallbackPromise<McpServerConversionResult>>(
    (opts: APIOptions) => {
      if (!serverId) {
        return Promise.reject(new NotReadyError('No server id'));
      }
      return getMcpServerConverter('', queryParams)(opts, serverId);
    },
    [serverId, queryParams],
  );

  const [data, loaded, error] = useFetchState<McpServerConversionResult | null>(callback, null, {
    initialPromisePurity: true,
  });

  return [data, loaded, error];
};

export default useMcpServerConverter;
