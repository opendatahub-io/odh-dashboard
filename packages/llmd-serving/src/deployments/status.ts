import type {
  DeploymentCondition,
  DeploymentStatus,
  DeploymentStatusFetchOptions,
} from '@odh-dashboard/model-serving/extension-points';
import { toConditionStatus } from '@odh-dashboard/model-serving/extension-points';
import {
  ModelDeploymentState,
  checkModelPodStatus,
  type ModelStatus,
} from '@odh-dashboard/model-serving/shared';
import {
  k8sGetResource,
  k8sListResourceItems,
  k8sPatchResource,
  K8sStatusError as SdkK8sStatusError,
} from '@openshift/dynamic-plugin-sdk-utils';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import type { K8sAPIOptions, K8sWatchResult, PodKind } from '@odh-dashboard/k8s-core';
import { applyK8sAPIOptions } from '@odh-dashboard/k8s-core';
import { getGenericErrorCode } from '@odh-dashboard/k8s-core/api/errorUtils';
import { PodModel } from '@odh-dashboard/k8s-core/api/models';
import { groupVersionKind } from '@odh-dashboard/k8s-core/api/k8sUtils';
import useK8sWatchResourceList from '@odh-dashboard/ui-core/hooks/useK8sWatchResourceList';
import { getModelDeploymentStoppedStates } from '@odh-dashboard/model-serving/utils';
import { getKueueSchedulingSubStep } from '@odh-dashboard/ui-core/kueue/statusInfo';
import { KUEUE_STATUSES_PAST_ADMISSION } from '@odh-dashboard/k8s-core/kueue/types';
import type { KueueWorkloadStatusWithMessage } from '@odh-dashboard/k8s-core/kueue/types';
import { KUEUE_QUEUE_LABEL } from '@odh-dashboard/k8s-core/kueue/workloadStatus';
import { resolveKueueStatusForModel } from '@odh-dashboard/model-serving/shared/kueue/workloads';
import {
  LLMdDeployment,
  LLMInferenceServiceKind,
  LLMInferenceServiceModel,
  LLMInferenceServiceReadyConditionReason,
} from '../types';

const EMPTY_LLM_INFERENCE_SERVICE_PODS_RESULT: K8sWatchResult<PodKind[]> = [[], true, undefined];

export const useLLMInferenceServicePods = (
  namespace: string,
  opts?: K8sAPIOptions,
  enabled = true,
): K8sWatchResult<PodKind[]> => {
  const result = useK8sWatchResourceList<PodKind[]>(
    enabled
      ? {
          isList: true,
          groupVersionKind: groupVersionKind(PodModel),
          namespace,
          selector: {
            matchLabels: {
              'app.kubernetes.io/part-of': 'llminferenceservice',
            },
          },
        }
      : null,
    PodModel,
    opts,
  );

  return enabled ? result : EMPTY_LLM_INFERENCE_SERVICE_PODS_RESULT;
};

type LLMdConditionSpec = {
  type: string;
  label: string;
  children?: { type: string; label: string }[];
};

const LLMD_CONDITION_SPECS: LLMdConditionSpec[] = [
  { type: 'PresetsCombined', label: 'Presets combined' },
  {
    type: 'WorkloadsReady',
    label: 'Model workload',
    children: [
      { type: 'MainWorkloadReady', label: 'Main workload ready' },
      { type: 'WorkerWorkloadReady', label: 'Worker workload ready' },
      { type: 'PrefillWorkloadReady', label: 'Prefill workload ready' },
      { type: 'PrefillWorkerWorkloadReady', label: 'Prefill worker workload ready' },
      { type: 'ScalingReady', label: 'Scaling ready' },
      { type: 'PrefillScalingReady', label: 'Prefill scaling ready' },
    ],
  },
  {
    type: 'RouterReady',
    label: 'Router / scheduler',
    children: [
      { type: 'GatewaysReady', label: 'Gateway ready' },
      { type: 'HTTPRoutesReady', label: 'HTTP routes ready' },
      { type: 'InferencePoolReady', label: 'Inference pool ready' },
      { type: 'SchedulerWorkloadReady', label: 'Scheduler workload ready' },
    ],
  },
];

const buildConditionFromRaw = (
  rawConditions: NonNullable<LLMInferenceServiceKind['status']>['conditions'],
  spec: { type: string; label: string },
): DeploymentCondition | undefined => {
  const conditions = rawConditions ?? [];
  const raw = conditions.find((c) => c.type === spec.type);
  if (!raw) {
    return undefined;
  }
  if (raw.reason === 'Stopped') {
    return undefined;
  }
  return {
    type: raw.type ?? spec.type,
    label: spec.label,
    status: toConditionStatus(raw.status),
    reason: raw.reason,
    message: raw.status === 'False' ? raw.message : undefined,
    lastTransitionTime: raw.lastTransitionTime,
  };
};

export const getLLMdDeploymentConditions = (
  inferenceService: LLMInferenceServiceKind,
  kueueStatus?: KueueWorkloadStatusWithMessage | null,
): DeploymentCondition[] => {
  const rawConditions = inferenceService.status?.conditions;
  // "Create pod" needs a real "the pod is up" signal. Rather than cross-referencing a separate
  // pod watch (fragile for multi-replica: has to require *every* pod scheduled, not just one,
  // and duplicates correlation logic that already exists for the Kueue watch), use Kueue's own
  // Workload conditions directly. `kueueStatus` is already the worst-of-all-Workloads aggregate
  // (see aggregateKueueStatusForModel), so once it reaches Admitted or later (quota reserved,
  // Kueue's scheduling gate lifted for every replica) the pod creation step Kueue was gating is
  // done — normal k8s scheduling takes over from there. Statuses before that
  // (Queued/Inadmissible/Preempted/Evicted/Requeued/BlockedOnPreemptionGates/Failed) mean at
  // least one replica is still blocked, so keep showing the Kueue sub-step.
  const isPastAdmission = Boolean(
    kueueStatus?.status && KUEUE_STATUSES_PAST_ADMISSION.includes(kueueStatus.status),
  );
  const kueueSubStep =
    kueueStatus?.status && !isPastAdmission ? getKueueSchedulingSubStep(kueueStatus) : null;

  const conditions: DeploymentCondition[] = [
    {
      type: 'DeploymentRequested',
      label: 'Deployment requested',
      status: 'True',
      lastTransitionTime: inferenceService.metadata.creationTimestamp,
    },
  ];

  if (kueueStatus) {
    conditions.push({
      type: 'CreatePod',
      label: 'Create pod',
      status: isPastAdmission ? 'True' : kueueSubStep ? kueueSubStep.messageStatus : 'Unknown',
      messageStatus: isPastAdmission ? undefined : kueueSubStep?.messageStatus,
      inProgress:
        !isPastAdmission && (kueueSubStep ? kueueSubStep.messageStatus === 'Unknown' : true),
      message: isPastAdmission ? undefined : kueueSubStep?.label,
      lastTransitionTime: kueueSubStep?.lastTransitionTime ?? kueueStatus.timestamp,
    });
  }

  for (const spec of LLMD_CONDITION_SPECS) {
    const parentCondition = buildConditionFromRaw(rawConditions, spec);
    if (!parentCondition) {
      continue;
    }

    if (spec.children) {
      const children: DeploymentCondition[] = [];
      for (const childSpec of spec.children) {
        const child = buildConditionFromRaw(rawConditions, childSpec);
        if (child) {
          children.push(child);
        }
      }
      if (children.length > 0) {
        parentCondition.children = children;
      }
    }

    conditions.push(parentCondition);
  }

  const readyRaw = (rawConditions ?? []).find((c) => c.type === 'Ready');
  if (readyRaw) {
    if (readyRaw.reason === 'Stopped') {
      conditions.push({
        type: 'Stopped',
        label: 'Deployment stopped',
        status: 'True',
        reason: readyRaw.reason,
        message: readyRaw.message,
        lastTransitionTime: readyRaw.lastTransitionTime,
      });
    } else {
      conditions.push({
        type: 'Ready',
        label: 'Deployment ready',
        status: toConditionStatus(readyRaw.status),
        reason: readyRaw.reason,
        message: readyRaw.status === 'False' ? readyRaw.message : undefined,
        lastTransitionTime: readyRaw.lastTransitionTime,
      });
    }
  }

  return conditions;
};

export const getLLMdDeploymentStatus = (
  inferenceService: LLMInferenceServiceKind,
  deploymentPods: PodKind[],
  kueueStatus?: KueueWorkloadStatusWithMessage | null,
): DeploymentStatus => {
  const deploymentPod = deploymentPods.length > 0 ? deploymentPods[0] : undefined;

  const modelPodStatus = deploymentPod ? checkModelPodStatus(deploymentPod) : undefined;

  const state = getLLMInferenceServiceModelState(inferenceService, modelPodStatus);
  const message = getLLMInferenceServiceStatusMessage(inferenceService, modelPodStatus);

  const stoppedStates = getModelDeploymentStoppedStates(
    state,
    inferenceService.metadata.annotations,
    deploymentPod,
    kueueStatus,
  );

  const conditions = getLLMdDeploymentConditions(inferenceService, kueueStatus);

  return { state, message, stoppedStates, conditions, kueueStatus };
};

export const patchDeploymentStoppedStatus = (
  deployment: LLMdDeployment,
  isStopped: boolean,
): Promise<LLMdDeployment['model']> =>
  k8sPatchResource({
    model: LLMInferenceServiceModel,
    queryOptions: {
      name: deployment.model.metadata.name,
      ns: deployment.model.metadata.namespace,
    },
    patches: [
      {
        op: 'add',
        path: '/metadata/annotations/serving.kserve.io~1stop',
        value: isStopped ? 'true' : 'false',
      },
    ],
  });

export const getLLMInferenceServiceModelState = (
  is: LLMInferenceServiceKind,
  modelPodStatus?: ModelStatus | null,
): ModelDeploymentState => {
  const readyCondition = is.status?.conditions?.find((condition) => condition.type === 'Ready');
  if (modelPodStatus?.failedToSchedule) {
    return ModelDeploymentState.FAILED_TO_LOAD;
  }
  switch (readyCondition?.status) {
    case 'False':
      if (
        readyCondition.reason === LLMInferenceServiceReadyConditionReason.PROGRESS_DEADLINE_EXCEEDED
      ) {
        return ModelDeploymentState.FAILED_TO_LOAD;
      }
      if (readyCondition.reason === LLMInferenceServiceReadyConditionReason.STOPPED) {
        // if the service is actually stopped it overrides this, checking for stopped here prevents a false failure while the status is updating after hitting start
        return ModelDeploymentState.PENDING;
      }
      return ModelDeploymentState.PENDING;
    case 'True':
      return ModelDeploymentState.LOADED;
    default:
      return ModelDeploymentState.UNKNOWN;
  }
};

export const getLLMInferenceServiceStatusMessage = (
  is: LLMInferenceServiceKind,
  modelPodStatus?: ModelStatus | null,
): string => {
  if (modelPodStatus?.failedToSchedule) {
    return modelPodStatus.failureMessage || 'Insufficient resources';
  }
  const stateMessage =
    is.status?.conditions?.find((condition) => condition.type === 'Ready')?.message ?? 'Unknown';

  return stateMessage;
};

export const fetchLLMdDeploymentStatus = async (
  name: string,
  namespace: string,
  options?: DeploymentStatusFetchOptions,
): Promise<LLMdDeployment | null> => {
  let inferenceService: LLMInferenceServiceKind;
  try {
    inferenceService = await k8sGetResource<LLMInferenceServiceKind>(
      applyK8sAPIOptions(
        { model: LLMInferenceServiceModel, queryOptions: { name, ns: namespace } },
        options,
      ),
    );
  } catch (error) {
    if (error instanceof Error && error.message.includes('404')) {
      return null;
    }
    throw error;
  }

  // Always compute status from the resource when auxiliary Pod diagnostics fail.
  let deploymentPods: PodKind[] = [];
  let podListError: Error | undefined;
  try {
    deploymentPods = await k8sListResourceItems<PodKind>(
      applyK8sAPIOptions(
        {
          model: PodModel,
          queryOptions: {
            ns: namespace,
            queryParams: {
              labelSelector: `app.kubernetes.io/part-of=llminferenceservice,app.kubernetes.io/name=${name},app.kubernetes.io/component=llminferenceservice-workload`,
            },
          },
        },
        options,
      ),
    );
  } catch (error) {
    options?.signal?.throwIfAborted();
    // Hosts that omit the policy keep the legacy best-effort behavior.
    if (options?.allowForbiddenPodList !== undefined) {
      const code =
        error instanceof SdkK8sStatusError ? error.status.code : getGenericErrorCode(error);
      const isForbidden =
        code === undefined
          ? error instanceof Error && error.message === 'Kubernetes request failed (HTTP 403)'
          : code === 403;
      if (!options.allowForbiddenPodList || !isForbidden) {
        podListError = error instanceof Error ? error : new Error(String(error));
      }
    }
  }

  const kueueStatus =
    options?.includeKueue &&
    deploymentPods.length > 0 &&
    (inferenceService.metadata.labels?.[KUEUE_QUEUE_LABEL] ||
      deploymentPods.some((pod) => pod.metadata.labels?.[KUEUE_QUEUE_LABEL]))
      ? await resolveKueueStatusForModel(
          'LLMInferenceService',
          inferenceService,
          deploymentPods,
          options,
        )
      : null;

  return {
    modelServingPlatformId: SupportedArea.LLMD_SERVING,
    model: inferenceService,
    status: getLLMdDeploymentStatus(inferenceService, deploymentPods, kueueStatus),
    ...(podListError && { podDiscovery: { pods: [], loaded: true, error: podListError } }),
  };
};
