import * as React from 'react';
import {
  POLL_INTERVAL,
  useFetchState,
  type APIOptions,
  type FetchState,
  type FetchStateCallbackPromise,
} from 'mod-arch-core';
import { getPolicyInfo } from '~/app/api/auth-policies';
import type { PolicyInfoResponse } from '~/app/types/auth-policies';
import { useMaaSGovernanceContext } from '~/app/context/MaaSGovernanceContext';

export const useGetPolicyInfo = (name: string): FetchState<PolicyInfoResponse | null> => {
  const { tenantRequestOptions } = useMaaSGovernanceContext();
  const callback = React.useCallback<FetchStateCallbackPromise<PolicyInfoResponse | null>>(
    (opts: APIOptions) => {
      const trimmedName = name.trim();
      if (!trimmedName) {
        return Promise.resolve(null);
      }
      return getPolicyInfo(trimmedName)(tenantRequestOptions(opts));
    },
    [name, tenantRequestOptions],
  );

  return useFetchState<PolicyInfoResponse | null>(callback, null, {
    refreshRate: POLL_INTERVAL,
  });
};
