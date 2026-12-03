import { ModelServingDataContext } from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';
import React from 'react';
import { useHostApiCore } from '@odh-dashboard/plugin-core/host-api';
import useFetch, { FetchStateObject, NotReadyError } from '@odh-dashboard/ui-core/hooks/useFetch';
import useK8sWatchResourceList from '@odh-dashboard/ui-core/hooks/useK8sWatchResourceList';
import {
  k8sCreateResource,
  k8sDeleteResource,
  k8sGetResource,
  k8sListResourceItems,
  k8sPatchResource,
  k8sUpdateResource,
  K8sStatus,
} from '@openshift/dynamic-plugin-sdk-utils';
import {
  applyK8sAPIOptions,
  type K8sAPIOptions,
  type K8sWatchResult,
} from '@odh-dashboard/k8s-core';
import { createPatchesFromDiff, groupVersionKind } from '@odh-dashboard/k8s-core/api/k8sUtils';
import { getGenericErrorCode } from '@odh-dashboard/k8s-core/api/errorUtils';
import { CONFIG_TYPE_LABEL } from '../const';
import {
  LLMInferenceServiceConfigModel,
  TopologyType,
  ConfigType,
  type LLMInferenceServiceConfigKind,
} from '../types';
import {
  CONFIG_IN_USE_ERROR_MESSAGE,
  isConfigReferencedInStatus,
  isDeletionPendingDueToReferences,
  type LlmConfigRefType,
} from '../utils';

const EMPTY_LLM_INFERENCE_SERVICE_CONFIGS_RESULT: K8sWatchResult<LLMInferenceServiceConfigKind[]> =
  [[], true, undefined];

export class ConfigInUseError extends Error {
  constructor(message = CONFIG_IN_USE_ERROR_MESSAGE) {
    super(message);
    this.name = 'ConfigInUseError';
  }
}

export type DeleteLlmInferenceServiceConfigOutcome = 'deleted' | 'blocked-pending';

export const createLLMInferenceServiceConfig = (
  llmInferenceServiceConfig: LLMInferenceServiceConfigKind,
  opts?: K8sAPIOptions,
): Promise<LLMInferenceServiceConfigKind> => {
  return k8sCreateResource<LLMInferenceServiceConfigKind>(
    applyK8sAPIOptions(
      {
        model: LLMInferenceServiceConfigModel,
        resource: llmInferenceServiceConfig,
      },
      opts,
    ),
  );
};

export const updateLLMInferenceServiceConfig = (
  llmInferenceServiceConfig: LLMInferenceServiceConfigKind,
  opts?: K8sAPIOptions,
): Promise<LLMInferenceServiceConfigKind> => {
  return k8sUpdateResource<LLMInferenceServiceConfigKind>(
    applyK8sAPIOptions(
      {
        model: LLMInferenceServiceConfigModel,
        resource: llmInferenceServiceConfig,
      },
      opts,
    ),
  );
};

export const patchLLMInferenceServiceConfig = (
  existingLLMInferenceServiceConfig: LLMInferenceServiceConfigKind,
  newLLMInferenceServiceConfig: LLMInferenceServiceConfigKind,
  opts?: K8sAPIOptions,
): Promise<LLMInferenceServiceConfigKind> => {
  // Generate patches based on the differences
  // Managed fields like status, resourceVersion, etc. are automatically filtered out
  const patches = createPatchesFromDiff(
    existingLLMInferenceServiceConfig,
    newLLMInferenceServiceConfig,
  );

  // If no patches needed, return the existing resource
  if (patches.length === 0) {
    return Promise.resolve(newLLMInferenceServiceConfig);
  }

  return k8sPatchResource<LLMInferenceServiceConfigKind>(
    applyK8sAPIOptions(
      {
        model: LLMInferenceServiceConfigModel,
        queryOptions: {
          name: newLLMInferenceServiceConfig.metadata.name,
          ns: newLLMInferenceServiceConfig.metadata.namespace,
        },
        patches,
      },
      opts,
    ),
  );
};

export const getLLMInferenceServiceConfig = (
  name: string,
  namespace: string,
  opts?: K8sAPIOptions,
): Promise<LLMInferenceServiceConfigKind> =>
  k8sGetResource<LLMInferenceServiceConfigKind>(
    applyK8sAPIOptions(
      {
        model: LLMInferenceServiceConfigModel,
        queryOptions: { name, ns: namespace },
      },
      opts,
    ),
  );

export const useFetchLLMInferenceServiceConfig = (
  name?: string,
  namespace?: string,
): FetchStateObject<LLMInferenceServiceConfigKind | null> => {
  const fetchCallbackPromise = React.useCallback(
    async (opts: K8sAPIOptions) => {
      if (!name || !namespace) {
        throw new NotReadyError('No config name or namespace');
      }
      return getLLMInferenceServiceConfig(name, namespace, opts).catch((e: unknown) => {
        // If not found, just return `null`
        if (getGenericErrorCode(e) === 404) {
          return null;
        }
        throw e;
      });
    },
    [name, namespace],
  );

  return useFetch(fetchCallbackPromise, null);
};

export const deleteLLMInferenceServiceConfig = (
  name: string,
  namespace: string,
  opts?: K8sAPIOptions,
): Promise<K8sStatus> =>
  k8sDeleteResource<LLMInferenceServiceConfigKind, K8sStatus>(
    applyK8sAPIOptions(
      {
        model: LLMInferenceServiceConfigModel,
        queryOptions: { name, ns: namespace },
      },
      opts,
    ),
  );

export const deleteLlmInferenceServiceConfigIfUnreferenced = async (
  configName: string,
  namespace: string,
  _refType: LlmConfigRefType,
  opts?: K8sAPIOptions,
): Promise<DeleteLlmInferenceServiceConfigOutcome> => {
  const config = await getLLMInferenceServiceConfig(configName, namespace, opts);

  if (isConfigReferencedInStatus(config)) {
    throw new ConfigInUseError();
  }

  // Kubernetes does not support transactional delete: a new LLMInferenceService referencing
  // this config could be created between the reference check above and the delete below.
  // The KServe llmisvcconfig-finalizer is the backstop for that race; the post-delete
  // isDeletionPendingDueToReferences check surfaces the blocked state in the UI.
  const result = await k8sDeleteResource<LLMInferenceServiceConfigKind, K8sStatus>(
    applyK8sAPIOptions(
      {
        model: LLMInferenceServiceConfigModel,
        queryOptions: { name: configName, ns: namespace },
      },
      opts,
    ),
  );

  if (isDeletionPendingDueToReferences(result)) {
    return 'blocked-pending';
  }

  // Delete may return a Status object instead of the updated resource; re-fetch to detect
  // a terminating config blocked by the KServe finalizer while still referenced.
  // Only treat 404 as "gone"; propagate any other error (5xx, network, etc.).
  const refreshedConfig = await getLLMInferenceServiceConfig(configName, namespace, opts).catch(
    (e: unknown) => {
      if (getGenericErrorCode(e) === 404) {
        return null;
      }
      throw e;
    },
  );
  if (refreshedConfig && isDeletionPendingDueToReferences(refreshedConfig)) {
    return 'blocked-pending';
  }

  return 'deleted';
};

/**
 * @returns Template versions of the LLMInferenceServiceConfigKind[] (filtered on 'opendatahub.io/config-type=accelerator')
 */
export const listLLMInferenceServiceConfigs = async (
  namespace: string,
  opts?: K8sAPIOptions,
): Promise<LLMInferenceServiceConfigKind[]> => {
  return k8sListResourceItems<LLMInferenceServiceConfigKind>(
    applyK8sAPIOptions(
      {
        model: LLMInferenceServiceConfigModel,
        queryOptions: {
          ns: namespace,
          queryParams: {
            labelSelector: `${CONFIG_TYPE_LABEL}=${ConfigType.ACCELERATOR}`,
          },
        },
      },
      opts,
    ),
  );
};

/**
 * @returns Template versions of the LLMInferenceServiceConfigKind[] (filtered on 'opendatahub.io/config-type=accelerator')
 */
export const useFetchLLMInferenceServiceConfigs = (
  namespace: string,
): FetchStateObject<LLMInferenceServiceConfigKind[]> => {
  const { modelResourceApi, requireModelResourceAccessReview } =
    React.useContext(ModelServingDataContext);
  const { checkAccess } = useHostApiCore();
  const { apiGroup: group, plural: resource } = LLMInferenceServiceConfigModel;
  const reviewRequired = !!modelResourceApi || requireModelResourceAccessReview === true;
  const served = modelResourceApi?.resources[resource]?.includes('list') === true;
  const fetchCallbackPromise = React.useCallback(
    async (opts: K8sAPIOptions) => {
      if (reviewRequired) {
        if (!served) {
          throw new Error(`Kubernetes does not serve list for ${resource}.`);
        }
        if (!namespace) {
          throw new NotReadyError('Waiting for the dashboard namespace.');
        }
        const allowed = await checkAccess({
          group,
          resource,
          verb: 'list',
          namespace,
          name: '',
          subresource: '',
        });
        opts.signal?.throwIfAborted();
        if (allowed !== true) {
          throw new Error(`Access denied to list ${resource} in ${namespace}.`);
        }
      }
      return listLLMInferenceServiceConfigs(namespace, opts);
    },
    [checkAccess, group, namespace, resource, reviewRequired, served],
  );

  return useFetch(fetchCallbackPromise, [], { initialPromisePurity: true });
};

export const useWatchLLMInferenceServiceConfigs = (
  namespace: string,
  matchLabels?: Record<string, string>,
  opts?: K8sAPIOptions,
  enabled = true,
): K8sWatchResult<LLMInferenceServiceConfigKind[]> => {
  const result = useK8sWatchResourceList<LLMInferenceServiceConfigKind[]>(
    enabled
      ? {
          groupVersionKind: groupVersionKind(LLMInferenceServiceConfigModel),
          namespace,
          ...(matchLabels && { selector: { matchLabels } }),
        }
      : null,
    LLMInferenceServiceConfigModel,
    opts,
  );

  return enabled ? result : EMPTY_LLM_INFERENCE_SERVICE_CONFIGS_RESULT;
};

// --- Topology Configuration APIs ---

const TOPOLOGY_TYPE_VALUES = Object.values(TopologyType);
const TOPOLOGY_LABEL_SELECTOR = `${CONFIG_TYPE_LABEL} in (${TOPOLOGY_TYPE_VALUES.join(',')})`;

export const listTopologyConfigs = async (
  namespace: string,
  topologyType: TopologyType,
): Promise<LLMInferenceServiceConfigKind[]> => {
  return k8sListResourceItems<LLMInferenceServiceConfigKind>({
    model: LLMInferenceServiceConfigModel,
    queryOptions: {
      ns: namespace,
      queryParams: {
        labelSelector: `${CONFIG_TYPE_LABEL}=${topologyType}`,
      },
    },
  });
};

export const listAllTopologyConfigs = async (
  namespace: string,
): Promise<LLMInferenceServiceConfigKind[]> => {
  return k8sListResourceItems<LLMInferenceServiceConfigKind>({
    model: LLMInferenceServiceConfigModel,
    queryOptions: {
      ns: namespace,
      queryParams: {
        labelSelector: TOPOLOGY_LABEL_SELECTOR,
      },
    },
  });
};

export const useFetchTopologyConfigs = (
  namespace: string,
): FetchStateObject<LLMInferenceServiceConfigKind[]> => {
  const fetchCallbackPromise = React.useCallback(async () => {
    return listAllTopologyConfigs(namespace);
  }, [namespace]);

  return useFetch(fetchCallbackPromise, []);
};

export const useWatchTopologyConfigs = (
  namespace: string,
  opts?: K8sAPIOptions,
): K8sWatchResult<LLMInferenceServiceConfigKind[]> => {
  return useK8sWatchResourceList<LLMInferenceServiceConfigKind[]>(
    {
      isList: true,
      groupVersionKind: groupVersionKind(LLMInferenceServiceConfigModel),
      namespace,
      selector: {
        matchExpressions: [
          {
            key: CONFIG_TYPE_LABEL,
            operator: 'In',
            values: TOPOLOGY_TYPE_VALUES,
          },
        ],
      },
    },
    LLMInferenceServiceConfigModel,
    opts,
  );
};

// --- Router Configuration APIs ---

export const listRouterConfigs = async (
  namespace: string,
): Promise<LLMInferenceServiceConfigKind[]> => {
  return k8sListResourceItems<LLMInferenceServiceConfigKind>({
    model: LLMInferenceServiceConfigModel,
    queryOptions: {
      ns: namespace,
      queryParams: {
        labelSelector: `${CONFIG_TYPE_LABEL}=${ConfigType.ROUTER}`,
      },
    },
  });
};

export const useFetchRouterConfigs = (
  namespace: string,
): FetchStateObject<LLMInferenceServiceConfigKind[]> => {
  const fetchCallbackPromise = React.useCallback(async () => {
    return listRouterConfigs(namespace);
  }, [namespace]);

  return useFetch(fetchCallbackPromise, []);
};

export const useWatchRouterConfigs = (
  namespace: string,
  opts?: K8sAPIOptions,
): K8sWatchResult<LLMInferenceServiceConfigKind[]> => {
  return useK8sWatchResourceList<LLMInferenceServiceConfigKind[]>(
    {
      isList: true,
      groupVersionKind: groupVersionKind(LLMInferenceServiceConfigModel),
      namespace,
      selector: {
        matchLabels: {
          [CONFIG_TYPE_LABEL]: ConfigType.ROUTER,
        },
      },
    },
    LLMInferenceServiceConfigModel,
    opts,
  );
};
