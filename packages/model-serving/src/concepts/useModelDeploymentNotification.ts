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
import { ModelDeploymentState } from '@odh-dashboard/model-serving/shared';
import { useResolvedDeploymentExtension } from '../concepts/extensionUtils';
import { notifyKueueDeploymentStatus } from '../hooks/useKueueDeploymentAlerts';
import {
  Deployment,
  isModelServingPlatformFetchDeploymentStatus,
  ModelServingPlatformFetchDeploymentStatus,
} from '../../extension-points';

type ModelDeploymentNotification = {
  watchDeployment: () => void;
};

export const useModelDeploymentNotification = (
  deployment: Deployment,
): ModelDeploymentNotification => {
  const { namespace } = deployment.model.metadata;
  const { projects } = React.useContext(ProjectsContext);
  const { isKueueFeatureEnabled, isProjectKueueEnabled } = useKueueConfiguration(
    projects.find((project) => project.metadata.name === namespace),
  );
  // Registered poll callbacks must read the latest configuration after project loading.
  const kueueAlertsEnabled = React.useRef(false);
  kueueAlertsEnabled.current = isKueueFeatureEnabled && isProjectKueueEnabled;

  const [fetchDeploymentExtension, fetchDeploymentExtensionLoaded] =
    useResolvedDeploymentExtension<ModelServingPlatformFetchDeploymentStatus>(
      isModelServingPlatformFetchDeploymentStatus,
      deployment,
    );

  const navigate = useNavigate();
  const notification = useNotification();
  const { registerNotification } = React.useContext(NotificationWatcherContext);
  // Holds initial deployment state when the notification is registered, and updates when the deployment state changes
  const lastSeenState = React.useRef<ModelDeploymentState | null>(null);

  const watchDeployment = React.useCallback(() => {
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
            deployment.model.metadata.name,
            deployment.model.metadata.namespace,
          );
          if (fetchedDeployment?.model.metadata.uid !== deployment.model.metadata.uid) {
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
              deployment.model,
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
                  onClick: () => navigate(`/ai-hub/models/deployments/${namespace}`),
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
  }, [
    registerNotification,
    deployment.model,
    navigate,
    namespace,
    notification,
    fetchDeploymentExtension,
    fetchDeploymentExtensionLoaded,
  ]);

  return { watchDeployment };
};
