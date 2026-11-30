import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import * as z from 'zod';
import { useS3ListFilesQuery, useSecretsQuery } from '@odh-dashboard/autox-core/ui/hooks';
import { getMaaSModels } from '~/app/api/k8s';
import type { MaaSModelsResponse } from '~/app/types';

export { useManagedPipelinesQuery } from './useManagedPipelinesQuery';
export { useSecretCredentialsQuery } from './useSecretCredentialsQuery';
export { useS3ListFilesQuery, useSecretsQuery };
export { useMaaSSubscriptionsQuery } from './useMaaSSubscriptionsQuery';

export function useMaaSModelsQuery(
  namespace: string,
  source: string | { secretName?: string; subscription?: string },
): UseQueryResult<MaaSModelsResponse, Error> {
  const normalizedSource = typeof source === 'string' ? { secretName: source } : source;
  const sourceKey = normalizedSource.subscription
    ? `subscription:${normalizedSource.subscription}`
    : `secret:${normalizedSource.secretName ?? ''}`;
  return useQuery({
    enabled: !!namespace && (!!normalizedSource.secretName || !!normalizedSource.subscription),
    queryKey: ['autorag', 'maasModels', namespace, sourceKey],
    queryFn: async ({ signal }) => {
      const response = await getMaaSModels('')(namespace, normalizedSource)({ signal });
      try {
        return z
          .object({
            models: z.array(
              z.object({
                id: z.string(),
                // eslint-disable-next-line camelcase
                display_name: z.string().optional(),
                description: z.string().optional(),
                // eslint-disable-next-line camelcase
                owned_by: z.string().optional(),
                ready: z.boolean(),
              }),
            ),
          })
          .parse(response);
      } catch (error) {
        if (error instanceof z.ZodError) {
          throw new Error('Invalid MaaS models response');
        }
        throw error;
      }
    },
    staleTime: 300_000,
  });
}
