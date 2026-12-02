import { k8sDeleteResource, type K8sStatus } from '@openshift/dynamic-plugin-sdk-utils';
import { applyK8sAPIOptions } from '@odh-dashboard/k8s-core';
import { getGenericErrorCode } from '@odh-dashboard/k8s-core/api/errorUtils';
import type { ModelServingDeleteOptions } from '@odh-dashboard/model-serving/extension-points';
import { deleteLLMInferenceServiceConfig } from './LLMInferenceServiceConfigs';
import {
  LLMInferenceServiceModel,
  TOPOLOGY_CONFIG_REF_ANNOTATION,
  ACCELERATOR_CONFIG_REF_ANNOTATION,
  type LLMdDeployment,
  ROUTING_CONFIG_REF_ANNOTATION,
} from '../types';

const ignoreMissingResource = (error: unknown): void => {
  if (getGenericErrorCode(error) !== 404) {
    throw error;
  }
};

export const deleteDeployment = async (
  deployment: LLMdDeployment,
  { preflightRelatedResources, dryRun }: ModelServingDeleteOptions = {},
): Promise<void> => {
  const { name, namespace } = deployment.model.metadata;
  const configNames = new Set<string>();

  // The simple-vLLM config copy shares the deployment's name
  if (deployment.model.spec.baseRefs?.some((ref) => ref.name === name)) {
    configNames.add(name);
  }

  // Local copies of admin configs are recorded on the deployment by annotation. Each is created
  // in the deployment's own namespace at deploy time and must be cleaned up on delete.
  const CONFIG_COPY_ANNOTATIONS = [
    TOPOLOGY_CONFIG_REF_ANNOTATION,
    ACCELERATOR_CONFIG_REF_ANNOTATION,
    ROUTING_CONFIG_REF_ANNOTATION,
  ];
  for (const annotationKey of CONFIG_COPY_ANNOTATIONS) {
    const configName = deployment.model.metadata.annotations?.[annotationKey];
    if (configName) {
      configNames.add(configName);
    }
  }

  const deleteConfigs = (dryRunConfigs?: boolean) =>
    Promise.all(
      [...configNames].map((configName) =>
        deleteLLMInferenceServiceConfig(configName, namespace, { dryRun: dryRunConfigs }).catch(
          ignoreMissingResource,
        ),
      ),
    );
  if (preflightRelatedResources && !dryRun) {
    await deleteConfigs(true).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Configuration deletion dry run failed. ${message}`);
    });
  }

  // An absent model permits retrying configuration cleanup. Other primary errors stop cleanup.
  // Kubernetes and the serving controllers own workload garbage collection.
  await k8sDeleteResource<typeof LLMInferenceServiceModel, K8sStatus>(
    applyK8sAPIOptions(
      { model: LLMInferenceServiceModel, queryOptions: { name, ns: namespace } },
      { dryRun },
    ),
  ).catch(ignoreMissingResource);
  try {
    await deleteConfigs(dryRun);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const cleanupError = new Error(
      dryRun
        ? `Configuration deletion dry run failed. ${message}`
        : `Model deletion was accepted, but configuration cleanup failed. ${message}`,
    );
    throw Object.assign(cleanupError, { cause: error });
  }
};
