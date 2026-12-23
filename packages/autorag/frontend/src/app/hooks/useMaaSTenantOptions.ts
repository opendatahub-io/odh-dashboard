import { useQueryClient } from '@tanstack/react-query';
import { type APIOptions } from 'mod-arch-core';
import { useCallback } from 'react';
import {
  fetchDefaultMaaSTenant,
  MAAS_TENANT_HEADER,
} from '@odh-dashboard/k8s-core/api/maasTenants';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';

// The area ID that the MaaS and Gen AI packages register.
const MODEL_AS_SERVICE_AREA = 'modelAsService';

/**
 * Returns a function that resolves with the request options naming the default MaaS tenant.
 * All callers share one cached lookup. The options are empty, so the request has no header, when
 * there is no tenant or Models as a Service is off.
 */
export function useMaaSTenantOptions(): () => Promise<Pick<APIOptions, 'headers'>> {
  const queryClient = useQueryClient();
  const maaSEnabled = useIsAreaAvailable(MODEL_AS_SERVICE_AREA).status;

  return useCallback(async () => {
    if (!maaSEnabled) {
      return {};
    }
    const tenant = await queryClient.fetchQuery({
      queryKey: ['autorag', 'maasTenant'],
      queryFn: ({ signal }) => fetchDefaultMaaSTenant({ signal }),
      // Look again after "no tenant": the lookup may have failed.
      staleTime: (query) => (query.state.data ? 300_000 : 0),
    });
    return tenant ? { headers: { [MAAS_TENANT_HEADER]: tenant } } : {};
  }, [queryClient, maaSEnabled]);
}
