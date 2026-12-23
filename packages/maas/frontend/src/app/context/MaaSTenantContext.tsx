import React from 'react';
import { type APIOptions, type FetchStateCallbackPromise, useFetchState } from 'mod-arch-core';
import { Bullseye, Spinner } from '@patternfly/react-core';
import {
  fetchDefaultMaaSTenant,
  MAAS_TENANT_HEADER,
} from '@odh-dashboard/k8s-core/api/maasTenants';
import { isMaaSPortalHost } from '~/app/utilities/maasGovernanceNavigation';

type MaaSTenantOptions = Pick<APIOptions, 'headers'>;

type MaaSTenantProviderProps = {
  children: React.ReactNode;
};

/** Request options that name the tenant. Empty without a provider: the request has no header. */
export const MaaSTenantContext = React.createContext<MaaSTenantOptions>({});

const DefaultTenantLoader: React.FC<MaaSTenantProviderProps> = ({ children }) => {
  const callback = React.useCallback<FetchStateCallbackPromise<string | null>>(
    ({ signal }) => fetchDefaultMaaSTenant({ signal }),
    [],
  );
  const [tenant, loaded] = useFetchState(callback, null);

  const value = React.useMemo<MaaSTenantOptions>(
    () => (tenant ? { headers: { [MAAS_TENANT_HEADER]: tenant } } : {}),
    [tenant],
  );

  if (!loaded) {
    return (
      <Bullseye>
        <Spinner />
      </Bullseye>
    );
  }

  return <MaaSTenantContext.Provider value={value}>{children}</MaaSTenantContext.Provider>;
};

/**
 * Selects the default tenant before it renders the page, so that no request goes out without it.
 * In the MaaS portal the route sets the tenant header, so nothing is selected there.
 */
export const MaaSTenantProvider: React.FC<MaaSTenantProviderProps> = ({ children }) =>
  isMaaSPortalHost() ? <>{children}</> : <DefaultTenantLoader>{children}</DefaultTenantLoader>;

export const useMaaSTenantOptions = (): MaaSTenantOptions => React.useContext(MaaSTenantContext);
