import { uniq } from 'lodash';
import {
  K8sResourceCommon,
  K8sResourceListResult,
  KubeFastifyInstance,
  OauthFastifyRequest,
} from '../../../types';
import { isHttpError } from '../../../utils';
import { isK8sStatus, passThroughResource } from '../../../utils/pass-through';
import { createCustomError } from '../../../utils/requestUtils';

const KUEUE_GROUP = 'kueue.x-k8s.io';
const KUEUE_VERSION = 'v1beta2';
const EXPOSED_RESOURCES = ['cpu', 'memory'];

type LocalQueueKind = K8sResourceCommon & { spec: { clusterQueue?: string } };

type FlavorResource = { name: string; nominalQuota?: string | number; total?: string | number };

type Flavor = { name: string; resources: FlavorResource[] };

export type ClusterQueueKind = K8sResourceCommon & {
  spec: { resourceGroups?: { coveredResources: string[]; flavors: Flavor[] }[] };
  status?: { flavorsReservation?: Flavor[] };
};

const isExposedResource = ({ name }: { name: string }): boolean => EXPOSED_RESOURCES.includes(name);

const toProjectClusterQueue = (
  name: string,
  { spec, status }: ClusterQueueKind,
): ClusterQueueKind => ({
  apiVersion: `${KUEUE_GROUP}/${KUEUE_VERSION}`,
  kind: 'ClusterQueue',
  metadata: { name },
  spec: {
    resourceGroups: spec.resourceGroups?.map(({ coveredResources, flavors }) => ({
      coveredResources: coveredResources.filter((resource) => EXPOSED_RESOURCES.includes(resource)),
      flavors: flavors.map((flavor) => ({
        name: flavor.name,
        resources: flavor.resources
          .filter(isExposedResource)
          .map((resource) => ({ name: resource.name, nominalQuota: resource.nominalQuota })),
      })),
    })),
  },
  status: {
    flavorsReservation: status?.flavorsReservation?.map((flavor) => ({
      name: flavor.name,
      resources: flavor.resources
        .filter(isExposedResource)
        .map((resource) => ({ name: resource.name, total: resource.total })),
    })),
  },
});

const listUserLocalQueues = async (
  fastify: KubeFastifyInstance,
  request: OauthFastifyRequest,
  namespace: string,
): Promise<LocalQueueKind[]> => {
  const { server } = fastify.kube.config.getCurrentCluster();
  try {
    const localQueues = await passThroughResource<K8sResourceListResult<LocalQueueKind>>(
      fastify,
      request,
      {
        url: `${server}/apis/${KUEUE_GROUP}/${KUEUE_VERSION}/namespaces/${namespace}/localqueues`,
        method: 'GET',
      },
    );
    if (isK8sStatus(localQueues)) {
      throw { response: localQueues };
    }
    return localQueues.items;
  } catch (e) {
    const status = isK8sStatus(e?.response) ? e.response : undefined;
    throw createCustomError(
      'Failed to list local queues',
      status?.message || 'Unable to list the local queues in this project.',
      status?.code >= 400 ? status.code : 500,
    );
  }
};

export const listProjectClusterQueues = async (
  fastify: KubeFastifyInstance,
  request: OauthFastifyRequest,
  namespace: string,
): Promise<ClusterQueueKind[]> => {
  const localQueues = await listUserLocalQueues(fastify, request, namespace);
  const names = uniq(localQueues.map(({ spec }) => spec.clusterQueue).filter(Boolean));

  const clusterQueues = await Promise.all(
    names.map(async (name) => {
      try {
        const { body } = await fastify.kube.customObjectsApi.getClusterCustomObject(
          KUEUE_GROUP,
          KUEUE_VERSION,
          'clusterqueues',
          name,
        );
        return toProjectClusterQueue(name, body as ClusterQueueKind);
      } catch (e) {
        const statusCode = isHttpError(e) ? e.statusCode : undefined;
        if (statusCode === 404) {
          return null;
        }
        fastify.log.error({ statusCode }, 'Failed to read a cluster queue for a project');
        throw createCustomError(
          'Failed to read cluster queues',
          'Unable to read the cluster queues used by this project.',
          500,
        );
      }
    }),
  );
  return clusterQueues.filter((clusterQueue) => clusterQueue !== null);
};
