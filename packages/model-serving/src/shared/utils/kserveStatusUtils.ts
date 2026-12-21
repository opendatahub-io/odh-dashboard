import { asEnumMember } from '@odh-dashboard/foundation';
import type { PodKind } from '@odh-dashboard/k8s-core';
import { ModelDeploymentState, type InferenceServiceKind, type ModelStatus } from '../types';

export const CONTAINER_FAILURE_REASONS = new Set<string>([
  'CrashLoopBackOff',
  'ImagePullBackOff',
  'ErrImagePull',
  'CreateContainerConfigError',
  'CreateContainerError',
  'InvalidImageName',
]);

/**
 * Get the model state of an InferenceService.
 * It prioritizes the targetModelState, then activeModelState, and defaults to UNKNOWN.
 * Pod scheduling failures and container failures in a non-serving model return FAILED_TO_LOAD.
 *
 * @param is The InferenceService custom resource.
 * @param podStatus Optional status of the pod associated with the model.
 * @returns The state of the model.
 */
export const getInferenceServiceModelState = (
  is: InferenceServiceKind,
  podStatus?: ModelStatus | null,
): ModelDeploymentState => {
  if (
    podStatus?.failedToSchedule ||
    (podStatus?.containerFailed &&
      is.status?.modelStatus?.states?.activeModelState !== ModelDeploymentState.LOADED)
  ) {
    return ModelDeploymentState.FAILED_TO_LOAD;
  }
  return (
    asEnumMember(is.status?.modelStatus?.states?.targetModelState, ModelDeploymentState) ||
    asEnumMember(is.status?.modelStatus?.states?.activeModelState, ModelDeploymentState) ||
    ModelDeploymentState.UNKNOWN
  );
};

/**
 * Get the last failure reason for an InferenceService.
 * It checks for a reason first, then a message, and defaults to 'Unknown'.
 *
 * @param is The InferenceService custom resource.
 * @returns The last failure reason string.
 */
export const getInferenceServiceLastFailureReason = (is: InferenceServiceKind): string =>
  is.status?.modelStatus?.lastFailureInfo?.reason ||
  is.status?.modelStatus?.lastFailureInfo?.message ||
  'Unknown';

/**
 * Get a status message for an InferenceService.
 * This message provides more context than just the model state.
 * For example, it can indicate if the model is redeploying or if there were resource issues.
 *
 * @param is The InferenceService custom resource.
 * @param podStatus Optional status of the pod associated with the model.
 * @returns A descriptive status message.
 */
export const getInferenceServiceStatusMessage = (
  is: InferenceServiceKind,
  podStatus?: ModelStatus | null,
): string => {
  if (podStatus?.failedToSchedule) {
    return podStatus.failureMessage || 'Insufficient resources';
  }
  const activeModelState = is.status?.modelStatus?.states?.activeModelState;
  const targetModelState = is.status?.modelStatus?.states?.targetModelState;

  if (podStatus?.containerFailed && activeModelState !== ModelDeploymentState.LOADED) {
    return podStatus.failureMessage || 'Container failed';
  }

  const stateMessage = (targetModelState || activeModelState) ?? 'Unknown';

  if (
    activeModelState === ModelDeploymentState.FAILED_TO_LOAD ||
    targetModelState === ModelDeploymentState.FAILED_TO_LOAD
  ) {
    const lastFailureMessage = is.status?.modelStatus?.lastFailureInfo?.message;
    return lastFailureMessage || stateMessage;
  }

  if (
    activeModelState === ModelDeploymentState.LOADED &&
    (targetModelState === ModelDeploymentState.LOADING ||
      targetModelState === ModelDeploymentState.PENDING)
  ) {
    return 'Redeploying';
  }

  return stateMessage;
};

/**
 * Check a model pod for scheduling and init or regular container failures.
 * Scheduling failures take priority over container failures.
 *
 * @param model The Pod custom resource.
 * @returns Pod failure flags and an actionable failure message, if applicable.
 */
export const checkModelPodStatus = (model?: PodKind): ModelStatus => {
  const conditions = model?.status?.conditions ?? [];
  const unschedulableCondition = conditions.find(
    (condition) => condition.reason === 'Unschedulable',
  );

  const failedToSchedule = model?.status?.phase === 'Pending' && !!unschedulableCondition;
  if (failedToSchedule) {
    return {
      failedToSchedule: true,
      failureMessage: unschedulableCondition.message || null,
    };
  }

  const containerStatuses = [
    ...(model?.status?.initContainerStatuses ?? []),
    ...(model?.status?.containerStatuses ?? []),
  ];
  for (const container of containerStatuses) {
    const waiting = container.state?.waiting;
    if (
      typeof waiting !== 'object' ||
      !waiting.reason ||
      !CONTAINER_FAILURE_REASONS.has(waiting.reason)
    ) {
      continue;
    }

    let failureMessage = `Container ${container.name} is in ${waiting.reason}`;
    const terminated = container.lastState?.terminated;
    if (waiting.reason === 'CrashLoopBackOff' && typeof terminated === 'object') {
      const lastExit = [terminated.reason, `code ${terminated.exitCode}`]
        .filter(Boolean)
        .join(', ');
      failureMessage += ` (last exit: ${lastExit})`;
    }
    if (waiting.message) {
      failureMessage += `: ${waiting.message}`;
    }

    return { failedToSchedule: false, containerFailed: true, failureMessage };
  }

  return { failedToSchedule: false, failureMessage: null };
};
