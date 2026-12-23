import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getMaaSSubscriptions } from '~/app/api/maas';
import type { MaaSSubscriptionsResponse } from '~/app/types';
import { useMaaSTenantOptions } from './useMaaSTenantOptions';

export function useMaaSSubscriptionsQuery(
  namespace: string,
  refetchOnMount?: boolean | 'always',
): UseQueryResult<MaaSSubscriptionsResponse, Error> {
  const getTenantOptions = useMaaSTenantOptions();
  return useQuery({
    enabled: Boolean(namespace),
    queryKey: ['autorag', 'maasSubscriptions', namespace],
    queryFn: async ({ signal }) =>
      getMaaSSubscriptions('')(namespace)({ ...(await getTenantOptions()), signal }),
    staleTime: 300_000,
    retry: 2,
    refetchOnMount,
  });
}
