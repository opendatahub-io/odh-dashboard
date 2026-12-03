import { z } from 'zod';

export type ServingCapabilities = {
  llmdServing: boolean;
  kServe: boolean;
};

export type ServingDiscoveryResult = {
  capabilities: ServingCapabilities;
  unverifiedPlatforms: (keyof ServingCapabilities)[];
};

export const SERVING_PLATFORMS = ['llmdServing', 'kServe'] as const;

const SERVING_API_GROUP = 'serving.kserve.io';
// Check the API versions used by the dashboard's Kubernetes clients.
const LLMD_GROUP_VERSION = `${SERVING_API_GROUP}/v1alpha2`;
const LLMD_RESOURCE = 'llminferenceservices';
const LLMD_CONFIG_RESOURCE = 'llminferenceserviceconfigs';
const KSERVE_GROUP_VERSION = `${SERVING_API_GROUP}/v1beta1`;
const KSERVE_RESOURCE = 'inferenceservices';
const SERVING_RUNTIME_GROUP_VERSION = `${SERVING_API_GROUP}/v1alpha1`;
const SERVING_RUNTIME_RESOURCE = 'servingruntimes';
const API_GROUPS_PATH = '/api/k8s/apis';

const apiGroupSchema = z
  .object({
    name: z.string().min(1),
    versions: z
      .array(z.object({ version: z.string().min(1), groupVersion: z.string() }))
      .nonempty(),
  })
  .refine(({ name, versions }) =>
    versions.every(({ version, groupVersion }) => groupVersion === `${name}/${version}`),
  );

const apiGroupListSchema = z.object({
  kind: z.literal('APIGroupList'),
  apiVersion: z.literal('v1'),
  groups: z.array(apiGroupSchema),
});

const apiResourceListSchema = z.object({
  kind: z.literal('APIResourceList'),
  apiVersion: z.literal('v1'),
  groupVersion: z.string(),
  resources: z.array(z.object({ name: z.string().regex(/^\S+$/) })),
});

const fetchServedVersions = async (signal?: AbortSignal): Promise<Set<string>> => {
  const response = await fetch(API_GROUPS_PATH, { signal });
  if (!response.ok) {
    throw new Error(`Unable to discover Kubernetes API groups (HTTP ${response.status}).`);
  }
  const groupList = apiGroupListSchema.safeParse(await response.json());
  if (!groupList.success) {
    throw new Error('Invalid Kubernetes API group discovery response.');
  }
  const servedVersions = groupList.data.groups.flatMap(({ versions }) =>
    versions.map(({ groupVersion }) => groupVersion),
  );
  return new Set(servedVersions);
};

const hasResourcesAtVersion = async (
  groupVersion: string,
  requiredResources: string[],
  getServedVersions: () => Promise<Set<string>>,
  signal?: AbortSignal,
): Promise<boolean> => {
  const response = await fetch(`${API_GROUPS_PATH}/${groupVersion}`, { signal });
  if (response.status === 404) {
    const servedVersions = await getServedVersions();
    if (servedVersions.has(groupVersion)) {
      throw new Error(
        `Kubernetes advertises ${groupVersion}, but its discovery endpoint returned 404.`,
      );
    }
    return false;
  }
  if (!response.ok) {
    throw new Error(`Unable to discover the ${groupVersion} resources (HTTP ${response.status}).`);
  }
  const resourceList = apiResourceListSchema.safeParse(await response.json());
  if (!resourceList.success || resourceList.data.groupVersion !== groupVersion) {
    throw new Error(`Invalid resource discovery response for ${groupVersion}.`);
  }
  return requiredResources.every((resource) =>
    resourceList.data.resources.some(({ name }) => name === resource),
  );
};

export const fetchServingCapabilities = async (
  signal?: AbortSignal,
  previousDiscovery?: ServingDiscoveryResult,
  // Publish partial results before returning the completed discovery.
  onProgress?: (discovery: ServingDiscoveryResult) => void,
): Promise<ServingDiscoveryResult> => {
  // Share a single API group lookup across discovery endpoints that return 404.
  let servedVersions: Promise<Set<string>> | undefined;
  const getServedVersions = () => (servedVersions ??= fetchServedVersions(signal));
  const hasResources = (version: string, ...resources: string[]) =>
    hasResourcesAtVersion(version, resources, getServedVersions, signal);
  // Rechecks can enable additional platforms. Verified platforms stay enabled until reload.
  const platforms = SERVING_PLATFORMS.filter(
    (platform) => !previousDiscovery?.capabilities[platform],
  );
  const unverified = new Set(previousDiscovery?.unverifiedPlatforms);
  let remaining = platforms.length;
  let discovery: ServingDiscoveryResult = {
    capabilities: { llmdServing: false, kServe: false, ...previousDiscovery?.capabilities },
    unverifiedPlatforms: SERVING_PLATFORMS.filter((platform) => unverified.has(platform)),
  };

  await Promise.all(
    platforms.map(async (platform) => {
      let available = false;
      try {
        if (platform === 'llmdServing') {
          available = await hasResources(LLMD_GROUP_VERSION, LLMD_RESOURCE, LLMD_CONFIG_RESOURCE);
        } else {
          const hasInferenceServices = await hasResources(KSERVE_GROUP_VERSION, KSERVE_RESOURCE);
          available =
            hasInferenceServices &&
            (await hasResources(SERVING_RUNTIME_GROUP_VERSION, SERVING_RUNTIME_RESOURCE));
        }
        unverified.delete(platform);
      } catch {
        unverified.add(platform);
      }

      discovery = {
        capabilities: { ...discovery.capabilities, [platform]: available },
        unverifiedPlatforms: SERVING_PLATFORMS.filter((name) => unverified.has(name)),
      };
      remaining -= 1;
      if (remaining > 0) {
        onProgress?.(discovery);
      }
    }),
  );
  return discovery;
};
