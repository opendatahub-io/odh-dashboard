import React from 'react';
import {
  useFetchState,
  type APIOptions,
  type FetchState,
  type FetchStateCallbackPromise,
} from 'mod-arch-core';
import { getUserSubscription } from '~/app/api/subscriptions';
import { useMaaSTenantOptions } from '~/app/context/MaaSTenantContext';
import { UserSubscription } from '~/app/types/subscriptions';

export const useGetUserSubscription = (id: string): FetchState<UserSubscription | undefined> => {
  const tenantOptions = useMaaSTenantOptions();
  const callback = React.useCallback<FetchStateCallbackPromise<UserSubscription | undefined>>(
    (opts: APIOptions) => getUserSubscription()(id)({ ...opts, ...tenantOptions }),
    [id, tenantOptions],
  );

  return useFetchState<UserSubscription | undefined>(callback, undefined);
};
