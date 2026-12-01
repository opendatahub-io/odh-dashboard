import { allSettledPromises } from '@odh-dashboard/plugin-core';
import { isRecord } from '../utils/typeGuards';

export type ServingCapabilities = {
  llmdServing: boolean;
  kServe: boolean;
};

export type ServingDiscoveryResult = {
  capabilities: ServingCapabilities;
  unverifiedPlatforms: (keyof ServingCapabilities)[];
};

const SERVING_API_GROUP = 'serving.kserve.io';
// Pinned to the dashboard's client models — LLMInferenceServiceModel (v1alpha2) and
// InferenceServiceModel (v1beta1). A resource served only at another version does not
// enable the capability: the pinned clients' requests would 404.
const LLMD_GROUP_VERSION = `${SERVING_API_GROUP}/v1alpha2`;
const LLMD_RESOURCE = 'llminferenceservices';
const KSERVE_GROUP_VERSION = `${SERVING_API_GROUP}/v1beta1`;
const KSERVE_RESOURCE = 'inferenceservices';

const parseResourceNames = (value: unknown): string[] => {
  if (!isRecord(value) || !Array.isArray(value.resources)) {
    throw new Error('Invalid serving resource discovery response.');
  }
  return value.resources.flatMap((resource): string[] =>
    isRecord(resource) && typeof resource.name === 'string' && resource.name !== ''
      ? [resource.name]
      : [],
  );
};

/** A 404 on the pinned group-version means it is not served — an absent capability,
 * not an error. */
const hasResourceAtVersion = async (
  groupVersion: string,
  resource: string,
  signal?: AbortSignal,
): Promise<boolean> => {
  const response = await fetch(`/api/k8s/apis/${groupVersion}`, { signal });
  if (response.status === 404) {
    return false;
  }
  if (!response.ok) {
    throw new Error(`Unable to discover the ${groupVersion} resources (HTTP ${response.status}).`);
  }
  return parseResourceNames(await response.json()).includes(resource);
};

export const fetchServingCapabilities = async (
  signal?: AbortSignal,
): Promise<ServingDiscoveryResult> => {
  const [, , results] = await allSettledPromises([
    hasResourceAtVersion(LLMD_GROUP_VERSION, LLMD_RESOURCE, signal),
    hasResourceAtVersion(KSERVE_GROUP_VERSION, KSERVE_RESOURCE, signal),
  ]);
  const [llmdServing, kServe] = results;
  const unverifiedPlatforms: ServingDiscoveryResult['unverifiedPlatforms'] = [];
  if (llmdServing.status === 'rejected') {
    unverifiedPlatforms.push('llmdServing');
  }
  if (kServe.status === 'rejected') {
    unverifiedPlatforms.push('kServe');
  }
  return {
    capabilities: {
      llmdServing: llmdServing.status === 'fulfilled' && llmdServing.value,
      kServe: kServe.status === 'fulfilled' && kServe.value,
    },
    unverifiedPlatforms,
  };
};
