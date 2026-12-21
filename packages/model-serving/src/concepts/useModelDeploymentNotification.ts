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
import {
  ALERT_STATUSES,
  notifyKueueDeploymentStatus,
  resetKueueDeploymentAlerts,
} from '../hooks/useKueueDeploymentAlerts';
import { deploymentsLegacyPath } from '../components/global/deploymentsPaths';
import {
  Deployment,
  isModelServingPlatformFetchDeploymentStatus,
  ModelServingPlatformFetchDeploymentStatus,
} from '../../extension-points';

type ModelDeploymentNotification = {
  watchDeployment: (savedDeployment?: Deployment) => void;
  loaded: boolean;
};

export const useModelDeploymentNotification = (
  deployment?: Deployment,
  namespace = deployment?.model.metadata.namespace,
): ModelDeploymentNotification => {
  const { projects } = React.useContext(ProjectsContext);
  const { isKueueFeatureEnabled, isProjectKueueEnabled } = useKueueConfiguration(
    projects.find((project) => project.metadata.name === namespace),
  );
  // Registered poll callbacks must read the latest configuration after project loading.
  const kueueAlertsEnabled = React.useRef(false);
  kueueAlertsEnabled.current = isKueueFeatureEnabled && isProjectKueueEnabled;

  const resolvedFetchers = useResolvedExtensions<ModelServingPlatformFetchDeploymentStatus>(
    isModelServingPlatformFetchDeploymentStatus,
  );
  const fetchers = React.useRef(resolvedFetchers);
  fetchers.current = resolvedFetchers;

  const navigate = useNavigate();
  const notification = useNotification();
  const { registerNotification } = React.useContext(NotificationWatcherContext);
  // Holds initial deployment state when the notification is registered, and updates when the deployment state changes
  const lastSeenState = React.useRef<ModelDeploymentState | null>(null);

  const registerDeployment = (savedDeployment?: Deployment): void => {
    const target = savedDeployment ?? deployment;
    if (!target) return;
    let previousFailure = deployment?.status?.kueueStatus;
    if (previousFailure?.status !== KueueWorkloadStatus.Failed) previousFailure = undefined;
    let previousKueueStatus = deployment?.status?.kueueStatus?.status;
    registerNotification({
      callbackDelay: FAST_POLL_INTERVAL,
      callback: async () => {
        try {
          const [extensions, loaded] = fetchers.current;
          if (!loaded) {
            return { status: NotificationResponseStatus.REPOLL };
          }

          const fetchDeploymentExtension = extensions.find(
            (extension) => extension.properties.platform === target.modelServingPlatformId,
          );
          if (!fetchDeploymentExtension) {
            return { status: NotificationResponseStatus.STOP };
          }

          const fetchedDeployment = await fetchDeploymentExtension.properties.fetch(
            target.model.metadata.name,
            target.model.metadata.namespace,
          );
          if (fetchedDeployment?.model.metadata.uid !== target.model.metadata.uid) {
            return { status: NotificationResponseStatus.STOP };
          }
          const currentStatus = fetchedDeployment?.status;
          if (!currentStatus) {
            return { status: NotificationResponseStatus.STOP };
          }

          // Kueue can reject or preempt the workload while the deployment itself remains Pending.
          const { kueueStatus } = currentStatus;
          if (kueueAlertsEnabled.current && previousFailure && kueueStatus) {
            if (
              kueueStatus.status === KueueWorkloadStatus.Failed &&
              kueueStatus.workloadName === previousFailure.workloadName &&
              kueueStatus.timestamp === previousFailure.timestamp
            )
              return { status: NotificationResponseStatus.REPOLL, callbackDelay: POLL_INTERVAL };
            resetKueueDeploymentAlerts(target.model);
            previousFailure = undefined;
          }
          if (
            kueueAlertsEnabled.current &&
            kueueStatus &&
            previousKueueStatus &&
            ALERT_STATUSES.has(previousKueueStatus) &&
            !ALERT_STATUSES.has(kueueStatus.status)
          ) {
            resetKueueDeploymentAlerts(target.model);
          }
          previousKueueStatus = kueueStatus?.status ?? previousKueueStatus;
          if (kueueAlertsEnabled.current && kueueStatus && ALERT_STATUSES.has(kueueStatus.status)) {
            notifyKueueDeploymentStatus(target.model, kueueStatus, notification, navigate);
            lastSeenState.current = currentStatus.state;
            return kueueStatus.status === KueueWorkloadStatus.Failed
              ? { status: NotificationResponseStatus.STOP }
              : { status: NotificationResponseStatus.REPOLL, callbackDelay: POLL_INTERVAL };
          }

          const deploymentState = currentStatus.state;
          const {
            isStarting: isStartingState,
            isRunning: isRunningState,
            isStopped: isStoppedState,
          } = currentStatus.stoppedStates || {};
          const isFailedState = deploymentState === ModelDeploymentState.FAILED_TO_LOAD;

          // Track previous state of the deployment
          let lastState = lastSeenState.current;

          // Reset lastState if we're transitioning from a failed state to a starting state
          if (
            lastState === ModelDeploymentState.FAILED_TO_LOAD &&
            (deploymentState === ModelDeploymentState.UNKNOWN ||
              deploymentState === ModelDeploymentState.PENDING)
          ) {
            lastSeenState.current = null;
            lastState = null;
          } else {
            lastSeenState.current = deploymentState;
          }

          // Only consider it failed if it's not stopped, the state is FAILED_TO_LOAD, and the last state was PENDING
          const isFailed = isFailedState && lastState === ModelDeploymentState.PENDING;

          if (isFailed) {
            notification.error(
              'Model deployment failed',
              currentStatus.message ||
                'Failed to load the model. Please check the model configuration and try again.',
              [
                {
                  title: 'View deployment',
                  onClick: () => navigate(deploymentsLegacyPath(target.model.metadata.namespace)),
                },
              ],
            );
            return { status: NotificationResponseStatus.STOP };
          }

          if (isRunningState && lastState === ModelDeploymentState.LOADED) {
            // Model is running, stop polling
            return { status: NotificationResponseStatus.STOP };
          }

          if (isStoppedState) {
            // Model appears stopped, but let's continue polling for a bit to see if it's just in transition
            // Only stop if we've seen the same stopped state multiple times
            if (lastState === ModelDeploymentState.UNKNOWN || lastState === null) {
              // First time seeing this state, continue polling
              return { status: NotificationResponseStatus.REPOLL };
            }
            // Model is genuinely stopped, stop polling
            return { status: NotificationResponseStatus.STOP };
          }

          if (
            isStartingState ||
            lastState === ModelDeploymentState.PENDING ||
            lastState === ModelDeploymentState.LOADING
          ) {
            // Model is still starting/loading, continue polling
            return { status: NotificationResponseStatus.REPOLL };
          }

          return { status: NotificationResponseStatus.STOP };
        } catch (error: unknown) {
          // If we can't fetch the inference service, it was probably deleted
          const errorMessage = error instanceof Error ? error.message : String(error);
          if (errorMessage.includes('404') || errorMessage.includes('not found')) {
            // Model was deleted, stop polling
            return { status: NotificationResponseStatus.STOP };
          }

          notification.error('Error checking model deployment', errorMessage);
          return {
            status: NotificationResponseStatus.STOP,
          };
        }
      },
    });
  };

  const watchDeployment = React.useCallback(registerDeployment, [
    registerNotification,
    deployment,
    navigate,
    notification,
  ]);

  return { watchDeployment, loaded: resolvedFetchers[1] };
};
