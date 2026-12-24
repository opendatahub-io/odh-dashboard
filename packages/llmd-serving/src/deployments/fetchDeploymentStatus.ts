import { k8sGetResource, k8sListResourceItems } from '@openshift/dynamic-plugin-sdk-utils';
import { applyK8sAPIOptions, type K8sAPIOptions, type PodKind } from '@odh-dashboard/k8s-core';
import { getGenericErrorCode } from '@odh-dashboard/k8s-core/api/errorUtils';
import { PodModel } from '@odh-dashboard/k8s-core/api/models';
import { resolveKueueStatusForInferenceService } from '@odh-dashboard/model-serving/shared/kueue/workloads';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { getLLMdDeploymentStatus } from './status';
import { getLLMDStatusPodSelector, isLLMDStatusPod } from './podLabels';
import {
  LLMInferenceServiceModel,
  type LLMInferenceServiceKind,
  type LLMdDeployment,
} from '../types';

export const fetchDeploymentStatus = async (
  name: string,
  namespace: string,
  opts?: K8sAPIOptions,
  config?: { includeKueueStatus?: boolean },
): Promise<LLMdDeployment> => {
  const [model, pods] = await Promise.all([
    k8sGetResource<LLMInferenceServiceKind>(
      applyK8sAPIOptions(
        { model: LLMInferenceServiceModel, queryOptions: { name, ns: namespace } },
        opts,
      ),
    ),
    k8sListResourceItems<PodKind>(
      applyK8sAPIOptions(
        {
          model: PodModel,
          queryOptions: {
            ns: namespace,
            queryParams: {
              labelSelector: getLLMDStatusPodSelector(name),
            },
          },
        },
        opts,
      ),
    ).catch((error: unknown) => {
      if (getGenericErrorCode(error) === 403) return [];
      throw error;
    }),
  ]);
  const statusPods = pods.filter((pod) => isLLMDStatusPod(pod, name));
  const kueueStatus =
    config?.includeKueueStatus !== false
      ? await resolveKueueStatusForInferenceService(model, statusPods, 'LLMInferenceService')
      : null;
  return {
    modelServingPlatformId: SupportedArea.LLMD_SERVING,
    model,
    status: getLLMdDeploymentStatus(model, statusPods, kueueStatus),
  };
};
