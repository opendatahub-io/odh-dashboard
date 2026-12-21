import type {
  DeploymentCondition,
  DeploymentStatus,
} from '@odh-dashboard/model-serving/extension-points';
import { toConditionStatus } from '@odh-dashboard/model-serving/extension-points';
import {
  ModelDeploymentState,
  checkModelPodStatus,
  type ModelStatus,
} from '@odh-dashboard/model-serving/shared';
import { k8sPatchResource } from '@openshift/dynamic-plugin-sdk-utils';
import type { K8sAPIOptions, K8sWatchResult, PodKind } from '@odh-dashboard/k8s-core';
import { PodModel } from '@odh-dashboard/k8s-core/api/models';
import { groupVersionKind } from '@odh-dashboard/k8s-core/api/k8sUtils';
import useK8sWatchResourceList from '@odh-dashboard/ui-core/hooks/useK8sWatchResourceList';
import { getModelDeploymentStoppedStates } from '@odh-dashboard/model-serving/utils';
import { getKueueSchedulingSubStep } from '@odh-dashboard/ui-core/kueue/statusInfo';
import { KUEUE_STATUSES_PAST_ADMISSION } from '@odh-dashboard/k8s-core/kueue/types';
import type { KueueWorkloadStatusWithMessage } from '@odh-dashboard/k8s-core/kueue/types';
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
      label: 'Request deployment',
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

// Controllers also report ordinary workload and gateway readiness waits as False/Error.
const PENDING_CONDITION_REASONS = new Set<string>([
  LLMInferenceServiceReadyConditionReason.PROGRESSING,
  LLMInferenceServiceReadyConditionReason.MINIMUM_REPLICAS_UNAVAILABLE,
  LLMInferenceServiceReadyConditionReason.STOPPED,
  'GatewaysNotReady',
  'HTTPRouteNotObserved',
  'HTTPRoutesNotReady',
  'WaitingForGateway',
  'InferencePoolNotReady',
]);

// Knative omits the default error severity when serializing these conditions.
const HARD_FAILURE_CONDITION_REASONS = new Set<string>([
  LLMInferenceServiceReadyConditionReason.PROGRESS_DEADLINE_EXCEEDED,
  'ConfigNotFound',
  'ScalingCRDNotFound',
]);

const getFailedCondition = (service: LLMInferenceServiceKind) => {
  const conditions = service.status?.conditions ?? [];
  const ready = conditions.find((condition) => condition.type === 'Ready');
  // Child conditions can retain errors from a previous rollout while Ready reports progress.
  if (
    ready?.status === 'True' ||
    ready?.reason === LLMInferenceServiceReadyConditionReason.STOPPED ||
    (ready?.status === 'False' && PENDING_CONDITION_REASONS.has(ready.reason ?? ''))
  ) {
    return undefined;
  }
  return conditions.find(
    (condition) =>
      (condition.type === 'Ready' ||
        LLMD_CONDITION_SPECS.some(
          (spec) =>
            spec.type === condition.type ||
            spec.children?.some((child) => child.type === condition.type),
        )) &&
      condition.status === 'False' &&
      (HARD_FAILURE_CONDITION_REASONS.has(condition.reason ?? '') ||
        (condition.severity === 'Error' && !PENDING_CONDITION_REASONS.has(condition.reason ?? ''))),
  );
};

export const getLLMInferenceServiceModelState = (
  is: LLMInferenceServiceKind,
  modelPodStatus?: ModelStatus | null,
): ModelDeploymentState => {
  if (is.metadata.deletionTimestamp) {
    return ModelDeploymentState.DELETING;
  }
  const readyCondition = is.status?.conditions?.find((condition) => condition.type === 'Ready');
  if (modelPodStatus?.failedToSchedule) {
    return ModelDeploymentState.FAILED_TO_LOAD;
  }
  if (modelPodStatus?.containerFailed && readyCondition?.status !== 'True') {
    return ModelDeploymentState.FAILED_TO_LOAD;
  }
  if (getFailedCondition(is)) {
    return ModelDeploymentState.FAILED_TO_LOAD;
  }
  switch (readyCondition?.status) {
    case 'False':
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
  if (is.metadata.deletionTimestamp) {
    return 'Waiting for Kubernetes and serving controllers to finish deleting this deployment.';
  }
  if (modelPodStatus?.failedToSchedule) {
    return modelPodStatus.failureMessage || 'Insufficient resources';
  }
  const readyCondition = is.status?.conditions?.find((condition) => condition.type === 'Ready');
  if (modelPodStatus?.containerFailed && readyCondition?.status !== 'True') {
    return modelPodStatus.failureMessage || 'Deployment failed';
  }
  const failure = getFailedCondition(is);
  if (failure) {
    return failure.message || failure.reason || 'Deployment failed';
  }
  const stateMessage =
    is.status?.conditions?.find((condition) => condition.type === 'Ready')?.message ?? 'Unknown';

  return stateMessage;
};
