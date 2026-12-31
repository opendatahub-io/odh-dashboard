import * as React from 'react';
import {
  useFetchState,
  type APIOptions,
  type FetchState,
  type FetchStateCallbackPromise,
} from 'mod-arch-core';
import { getResourceYaml } from '~/app/api/subscriptions';
import { useMaaSGovernanceContext } from '~/app/context/MaaSGovernanceContext';

export const useMaaSGovernanceYaml = (
  name: string,
  resourceType: string,
): FetchState<string | null> => {
  const { tenantRequestOptions } = useMaaSGovernanceContext();
  const callback = React.useCallback<FetchStateCallbackPromise<string | null>>(
    (opts: APIOptions) => getResourceYaml(name, resourceType)(tenantRequestOptions(opts)),
    [name, resourceType, tenantRequestOptions],
  );

  return useFetchState<string | null>(callback, null);
};
