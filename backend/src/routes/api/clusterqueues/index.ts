import { KubeFastifyInstance, OauthFastifyRequest } from '../../../types';
import { logRequestDetails } from '../../../utils/fileUtils';
import { createCustomError } from '../../../utils/requestUtils';
import { ClusterQueueKind, listProjectClusterQueues } from './clusterQueueUtils';

const NAMESPACE_REGEX = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

export default async (fastify: KubeFastifyInstance): Promise<void> => {
  fastify.get(
    '/:namespace',
    async (
      request: OauthFastifyRequest<{ Params: { namespace: string } }>,
    ): Promise<ClusterQueueKind[]> => {
      logRequestDetails(fastify, request);
      const { namespace } = request.params;
      if (!NAMESPACE_REGEX.test(namespace)) {
        throw createCustomError('Invalid namespace', 'A valid namespace is required', 400);
      }
      return listProjectClusterQueues(fastify, request, namespace);
    },
  );
};
