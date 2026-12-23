import * as React from 'react';
import { MaaSTenantContext } from '~/app/context/MaaSTenantContext';

export const T2_TENANT_OPTIONS = { headers: { 'x-maas-tenant': 'T2' } };

const value = { settled: true, requestOptions: T2_TENANT_OPTIONS };

/** A page whose default MaaS tenant is known to be T2. */
export const T2TenantProvider: React.FC<React.PropsWithChildren> = ({ children }) => (
  <MaaSTenantContext.Provider value={value}>{children}</MaaSTenantContext.Provider>
);
