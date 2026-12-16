import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useNotification,
  ProjectsContext,
  NotificationResponseStatus,
  NotificationWatcherContext,
} from '@odh-dashboard/ui-core';
import { useKueueConfiguration } from '@odh-dashboard/hardware-profiles/shared/kueueUtils';
import { FAST_POLL_INTERVAL } from '@odh-dashboard/ui-core/utilities';
import { KueueWorkloadStatus } from '@odh-dashboard/k8s-core/kueue/types';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import { ModelDeploymentState } from '@odh-dashboard/model-serving/shared';
import { notifyKueueDeploymentStatus } from '../hooks/useKueueDeploymentAlerts';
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

  const [fetchDeploymentExtensions, fetchDeploymentExtensionLoaded] =
    useResolvedExtensions<ModelServingPlatformFetchDeploymentStatus>(
      isModelServingPlatformFetchDeploymentStatus,
    );

  const navigate = useNavigate();
  const notification = useNotification();
  const { registerNotification } = React.useContext(NotificationWatcherContext);
  // Holds initial deployment state when the notification is registered, and updates when the deployment state changes
  const lastSeenState = React.useRef<ModelDeploymentState | null>(null);

  const registerDeployment = (savedDeployment?: Deployment): void => {
    const target = savedDeployment ?? deployment;
    if (!target) return;
    const fetchDeploymentExtension = fetchDeploymentExtensions.find(
      (extension) => extension.properties.platform === target.modelServingPlatformId,
    );
    registerNotification({
      callbackDelay: FAST_POLL_INTERVAL,
      callback: async () => {
        try {
          if (!fetchDeploymentExtensionLoaded) {
            return { status: NotificationResponseStatus.REPOLL };
          }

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
          const deploymentStatus = fetchedDeployment?.status;

          const currentStatus = deploymentStatus;
          if (!currentStatus) {
            return { status: NotificationResponseStatus.STOP };
          }

          // Kueue can reject the workload while the deployment itself remains Pending.
          if (
            kueueAlertsEnabled.current &&
            (currentStatus.kueueStatus?.status === KueueWorkloadStatus.Failed ||
              currentStatus.kueueStatus?.status === KueueWorkloadStatus.Inadmissible)
          ) {
            notifyKueueDeploymentStatus(
              target.model,
              currentStatus.kueueStatus,
              notification,
              navigate,
            );
            return { status: NotificationResponseStatus.STOP };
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
                  onClick: () =>
                    navigate(`/ai-hub/models/deployments/${target.model.metadata.namespace}`),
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
    fetchDeploymentExtensions,
    fetchDeploymentExtensionLoaded,
  ]);

  return { watchDeployment, loaded: fetchDeploymentExtensionLoaded };
};
