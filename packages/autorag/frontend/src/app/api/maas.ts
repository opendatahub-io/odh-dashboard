import { APIOptions, handleRestFailures, isModArchResponse, restGET } from 'mod-arch-core';
import * as z from 'zod';
import { BFF_API_VERSION, URL_PREFIX } from '~/app/utilities/const';
import type { MaaSSubscriptionsResponse } from '~/app/types';

const MaaSSubscriptionSchema = z.object({
  /* eslint-disable camelcase */
  name: z.string(),
  display_name: z.string(),
  description: z.string().optional(),
  priority: z.number(),
  secret_name: z.string(),
  /* eslint-enable camelcase */
});

const MaaSSubscriptionsResponseSchema = z.object({
  subscriptions: MaaSSubscriptionSchema.array(),
});

export const getMaaSSubscriptions =
  (hostPath: string) =>
  (namespace: string) =>
  (opts: APIOptions): Promise<MaaSSubscriptionsResponse> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/maas/subscriptions`,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<MaaSSubscriptionsResponse>(response)) {
        try {
          return MaaSSubscriptionsResponseSchema.parse(response.data);
        } catch {
          throw new Error('Invalid response format');
        }
      }
      throw new Error('Invalid response format');
    });
