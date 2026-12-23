import React from 'react';
import {
  POLL_INTERVAL,
  useFetchState,
  type APIOptions,
  type FetchState,
  type FetchStateCallbackPromise,
} from 'mod-arch-core';
import { type APIKeyListResponse, type APIKeySearchRequest } from '~/app/types/api-key';
import { searchApiKeysForCurrentHost } from '~/app/api/api-keys';
import { useMaaSTenantOptions } from '~/app/context/MaaSTenantContext';

export const useFetchApiKeys = (
  searchRequest: APIKeySearchRequest,
): FetchState<APIKeyListResponse> => {
  const tenantOptions = useMaaSTenantOptions();
  const callback = React.useCallback<FetchStateCallbackPromise<APIKeyListResponse>>(
    (opts: APIOptions) =>
      searchApiKeysForCurrentHost()({ ...opts, ...tenantOptions }, searchRequest),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(searchRequest), tenantOptions],
  );

  return useFetchState<APIKeyListResponse>(
    callback,
    { object: 'list', data: [], has_more: false }, // eslint-disable-line camelcase
    { refreshRate: POLL_INTERVAL },
  );
};
