import * as React from 'react';
import {
  type APIOptions,
  type FetchStateCallbackPromise,
  NotReadyError,
  useFetchState,
} from 'mod-arch-core';
import {
  fetchDefaultMaaSTenant,
  MAAS_TENANT_HEADER,
} from '@odh-dashboard/k8s-core/api/maasTenants';
import useAiAssetModelAsServiceEnabled from '~/app/hooks/useAiAssetModelAsServiceEnabled';

type MaaSTenantState = {
  /** False while the tenant is being looked up. Requests that need the header wait for it. */
  settled: boolean;
  /** Request options that name the tenant. Empty when there is none: the request has no header. */
  requestOptions: Pick<APIOptions, 'headers'>;
};

/** Pages without a provider, such as the MaaS portal's Models page, do not wait or send a header. */
export const MaaSTenantContext = React.createContext<MaaSTenantState>({
  settled: true,
  requestOptions: {},
});

/** Selects the default MaaS tenant for the pages below it, when Models as a Service is on. */
export const MaaSTenantProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const maaSEnabled = !!useAiAssetModelAsServiceEnabled();

  const callback = React.useCallback<FetchStateCallbackPromise<string | null>>(
    ({ signal }) =>
      maaSEnabled
        ? fetchDefaultMaaSTenant({ signal })
        : Promise.reject(new NotReadyError('Models as a Service is not enabled')),
    [maaSEnabled],
  );
  const [tenant, loaded] = useFetchState(callback, null, { initialPromisePurity: true });

  const value = React.useMemo<MaaSTenantState>(
    () => ({
      settled: !maaSEnabled || loaded,
      requestOptions: tenant ? { headers: { [MAAS_TENANT_HEADER]: tenant } } : {},
    }),
    [maaSEnabled, loaded, tenant],
  );

  return <MaaSTenantContext.Provider value={value}>{children}</MaaSTenantContext.Provider>;
};

export const useMaaSTenant = (): MaaSTenantState => React.useContext(MaaSTenantContext);
