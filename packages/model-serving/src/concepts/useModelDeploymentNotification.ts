import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useNotification,
  ProjectsContext,
  NotificationResponseStatus,
  NotificationWatcherContext,
} from '@odh-dashboard/ui-core';
import { useKueueConfiguration } from '@odh-dashboard/hardware-profiles/shared/kueueUtils';
import { FAST_POLL_INTERVAL, POLL_INTERVAL } from '@odh-dashboard/ui-core/utilities';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import { KueueWorkloadStatus } from '@odh-dashboard/k8s-core/kueue/types';
import { ModelDeploymentState } from '@odh-dashboard/model-serving/shared';
import { ALERT_STATUSES, notifyKueueDeploymentStatus } from '../hooks/useKueueDeploymentAlerts';
import { deploymentsLegacyPath } from '../components/global/deploymentsPaths';
import {
  Deployment,
  isModelServingPlatformFetchDeploymentStatus,
  ModelServingPlatformFetchDeploymentStatus,
} from '../../extension-points';

type ModelDeploymentNotification = {
  watchDeployment: (savedDeployment?: Deployment) => void;
  loaded: boolean;
  kueueEnabled: boolean;
};

const WATCH_DEADLINE_MS = 10 * 60 * 1000;
const activeWatchers = new Map<string, { id: symbol; unregister: () => void }>();

export const useModelDeploymentNotification = (
  existingDeployment?: Deployment,
  namespace = existingDeployment?.model.metadata.namespace,
): ModelDeploymentNotification => {
  const { projects } = React.useContext(ProjectsContext);
  const { isKueueFeatureEnabled, isProjectKueueEnabled } = useKueueConfiguration(
    projects.find((project) => project.metadata.name === namespace),
  );
  const kueueEnabled = isKueueFeatureEnabled && isProjectKueueEnabled;
  // Registered poll callbacks must read the latest configuration after project loading.
  const kueueAlertsEnabled = React.useRef(false);
  kueueAlertsEnabled.current = kueueEnabled;

  const resolvedFetchers = useResolvedExtensions<ModelServingPlatformFetchDeploymentStatus>(
    isModelServingPlatformFetchDeploymentStatus,
  );
  const fetchers = React.useRef(resolvedFetchers);
  fetchers.current = resolvedFetchers;

  const navigate = useNavigate();
  const notification = useNotification();
  const { registerNotification, unregisterNotification } = React.useContext(
    NotificationWatcherContext,
  );

  const registerDeployment = (savedDeployment?: Deployment): void => {
    const deployment = savedDeployment ?? existingDeployment;
    if (!deployment) return;
    const { uid } = deployment.model.metadata;
    if (!uid) return;
    const key = `${deployment.model.metadata.namespace}/${uid}`;
    activeWatchers.get(key)?.unregister();
    const id = Symbol(key);
    const unregister = () => unregisterNotification(id);
    activeWatchers.set(key, { id, unregister });
    const deadline = Date.now() + WATCH_DEADLINE_MS;
    let previousFailure =
      existingDeployment?.status?.kueueStatus?.status === KueueWorkloadStatus.Failed
        ? existingDeployment.status.kueueStatus
        : undefined;
    let previousKueueStatus = existingDeployment?.status?.kueueStatus?.status;
    let lastState = existingDeployment?.status?.state;
    const waitingForRollout = existingDeployment?.status?.state === ModelDeploymentState.LOADED;
    let attemptStarted = !existingDeployment;
    const active = (signal: AbortSignal): boolean =>
      !signal.aborted && activeWatchers.get(key)?.id === id && Date.now() < deadline;
    const stop = (): { status: NotificationResponseStatus.STOP } => {
      if (activeWatchers.get(key)?.id === id) activeWatchers.delete(key);
      return { status: NotificationResponseStatus.STOP };
    };
    const repoll = (
      signal: AbortSignal,
      callbackDelay?: number,
    ):
      | { status: NotificationResponseStatus.REPOLL; callbackDelay?: number }
      | { status: NotificationResponseStatus.STOP } => {
      if (!active(signal)) return stop();
      if (callbackDelay === undefined) return { status: NotificationResponseStatus.REPOLL };
      return { status: NotificationResponseStatus.REPOLL, callbackDelay };
    };
    registerNotification({
      id,
      callbackDelay: FAST_POLL_INTERVAL,
      callback: async (signal) => {
        try {
          if (!active(signal)) return stop();
          const [extensions, loaded] = fetchers.current;
          if (!loaded) {
            return repoll(signal);
          }

          const fetchDeploymentExtension = extensions.find(
            (extension) => extension.properties.platform === deployment.modelServingPlatformId,
          );
          if (!fetchDeploymentExtension) {
            return stop();
          }

          const fetchedDeployment = await fetchDeploymentExtension.properties.fetch(
            deployment.model.metadata.name,
            deployment.model.metadata.namespace,
            undefined,
            { includeKueueStatus: kueueAlertsEnabled.current },
          );
          if (!active(signal)) return stop();
          const currentStatus = fetchedDeployment?.status;
          if (
            !currentStatus ||
            fetchedDeployment.model.metadata.uid !== deployment.model.metadata.uid
          ) {
            return stop();
          }

          // Kueue can reject or preempt the workload while the deployment itself remains Pending.
          const { kueueStatus } = currentStatus;
          let kueuePollDelay: number | undefined;
          if (kueueAlertsEnabled.current && kueueStatus) {
            const isAlert = ALERT_STATUSES.has(kueueStatus.status);
            const isPreviousFailure =
              previousFailure &&
              kueueStatus.status === KueueWorkloadStatus.Failed &&
              kueueStatus.workloadName === previousFailure.workloadName &&
              kueueStatus.timestamp === previousFailure.timestamp;
            if (isPreviousFailure) {
              return repoll(signal, POLL_INTERVAL);
            }
            if (previousFailure && kueueStatus.status !== KueueWorkloadStatus.Failed) {
              attemptStarted = true;
              previousFailure = undefined;
            }
            if (previousKueueStatus && ALERT_STATUSES.has(previousKueueStatus) && !isAlert) {
              attemptStarted = true;
            }
            previousKueueStatus = kueueStatus.status;
            if (isAlert) {
              notifyKueueDeploymentStatus(deployment.model, kueueStatus, notification, navigate);
              if (kueueStatus.status === KueueWorkloadStatus.Failed) {
                return stop();
              }
              kueuePollDelay = POLL_INTERVAL;
            }
          }

          const deploymentState = currentStatus.state;
          const previousState = lastState;
          const {
            isStarting: isStartingState,
            isRunning: isRunningState,
            isStopped: isStoppedState,
          } = currentStatus.stoppedStates || {};
          const isFailedState = deploymentState === ModelDeploymentState.FAILED_TO_LOAD;

          if (previousState === ModelDeploymentState.FAILED_TO_LOAD && !isFailedState) {
            attemptStarted = true;
          }
          if (waitingForRollout && !attemptStarted) {
            if (deploymentState === ModelDeploymentState.LOADED) {
              return repoll(signal, kueuePollDelay);
            }
            attemptStarted = true;
          }
          const isFailed =
            isFailedState && (attemptStarted || previousState === ModelDeploymentState.PENDING);
          lastState = deploymentState;

          if (isFailed) {
            notification.error(
              'Model deployment failed',
              currentStatus.message ||
                'Failed to load the model. Please check the model configuration and try again.',
              [
                {
                  title: 'View deployment',
                  onClick: () =>
                    navigate(deploymentsLegacyPath(deployment.model.metadata.namespace)),
                },
              ],
            );
            return stop();
          }

          if (isRunningState && previousState === ModelDeploymentState.LOADED) {
            return stop();
          }

          if (isStoppedState) {
            // Model appears stopped, but let's continue polling for a bit to see if it's just in transition
            // Only stop if we've seen the same stopped state multiple times
            if (previousState === ModelDeploymentState.UNKNOWN || previousState === undefined) {
              // First time seeing this state, continue polling
              return repoll(signal, kueuePollDelay);
            }
            // Model is genuinely stopped, stop polling
            return stop();
          }

          if (
            isStartingState ||
            previousState === ModelDeploymentState.PENDING ||
            previousState === ModelDeploymentState.LOADING
          ) {
            // Model is still starting/loading, continue polling
            return repoll(signal, kueuePollDelay);
          }

          return stop();
        } catch (error: unknown) {
          if (!active(signal)) return stop();
          // If we can't fetch the inference service, it was probably deleted
          const errorMessage = error instanceof Error ? error.message : String(error);
          if (errorMessage.includes('404') || errorMessage.includes('not found')) {
            // Model was deleted, stop polling
            return stop();
          }

          notification.error('Error checking model deployment', errorMessage);
          return stop();
        }
      },
    });
  };

  const watchDeployment = React.useCallback(registerDeployment, [
    registerNotification,
    existingDeployment,
    navigate,
    notification,
    unregisterNotification,
  ]);

  return { watchDeployment, loaded: resolvedFetchers[1], kueueEnabled };
};
