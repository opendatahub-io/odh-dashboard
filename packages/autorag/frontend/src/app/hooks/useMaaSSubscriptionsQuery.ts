import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { getMaaSSubscriptions } from '~/app/api/maas';
import type { MaaSSubscriptionsResponse } from '~/app/types';

export function useMaaSSubscriptionsQuery(
  namespace: string,
  refetchOnMount?: boolean | 'always',
): UseQueryResult<MaaSSubscriptionsResponse, Error> {
  return useQuery({
    enabled: Boolean(namespace),
    queryKey: ['autorag', 'maasSubscriptions', namespace],
    queryFn: ({ signal }) => getMaaSSubscriptions('')(namespace)({ signal }),
    staleTime: 300_000,
    retry: 2,
    refetchOnMount,
  });
}
