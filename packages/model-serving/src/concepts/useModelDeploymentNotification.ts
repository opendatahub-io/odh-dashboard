import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { isK8sNotFoundError } from '@odh-dashboard/k8s-core/api/errorUtils';
import {
  useNotification,
  NotificationResponseStatus,
  NotificationWatcherContext,
  type RepollNotificationWatcherResponse,
} from '@odh-dashboard/ui-core';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { FAST_POLL_INTERVAL } from '@odh-dashboard/ui-core/utilities';
import { ModelDeploymentState } from '@odh-dashboard/model-serving/shared';
import { ModelServingDataContext } from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';
import { Deployment, isModelServingPlatformFetchDeploymentStatus } from '../../extension-points';

/** Bound the wait for lazy-loaded fetch-status extensions: after this many REPOLLs
 * (~90s at the 3s fast-poll interval), stop instead of polling forever. Extensions
 * resolve well within this budget; exceeding it means something is structurally
 * wrong and no toast would ever fire anyway. */
const MAX_EXTENSION_WAIT_POLLS = 30;
const MAX_EDIT_RECONCILIATION_POLLS = 10;

/** Fast-poll budget for the outcome watcher. All continued polling slows down
 * after this point. Warn and stop after MAX_SLOW_POLLS only if the deployment
 * has never shown progress, such as a Kueue-gated deployment awaiting admission.
 *
 * The cap must exceed the worst-case time for a legitimate failure verdict to
 * surface: k8s's default ProgressDeadlineSeconds is 600s (200 polls at 3s), so
 * a large model that legitimately fails via ProgressDeadlineExceeded still
 * gets its 'Model deployment failed' toast before the cap fires. The extra
 * margin covers controller latency and the extension-wait budget (30 polls). */
const MAX_TOTAL_POLLS = 250;

/** Poll interval after the fast-poll budget. */
const SLOW_POLL_INTERVAL = 30_000;

/** Slow-phase hard stop, sized in wall-clock terms (~1 h at SLOW_POLL_INTERVAL):
 * a never-admitted deployment reaches no terminal state, so the watcher must
 * still be bounded. */
const MAX_SLOW_POLLS = 120;

/** States that prove the deployment got past scheduling/admission. PENDING/UNKNOWN
 * can mean a Kueue-gated deployment that will never be admitted — what the poll
 * cap exists to bound. STANDBY is a resting state and proves nothing. */
const isProgressingState = (state: ModelDeploymentState): boolean =>
  state === ModelDeploymentState.LOADING || state === ModelDeploymentState.LOADED;

type ModelDeploymentNotification = {
  watchDeployment: () => void;
};

export type DeploymentOutcomeWatchOptions = {
  /**
   * Count a failure observed before any non-failed state was seen (null/UNKNOWN last
   * state) as a notifiable transition. Intended for freshly created deployments, where a
   * fast failure (e.g. an unschedulable pod) can settle before a PENDING state is ever
   * observed. Leave off for restart flows, where the pre-existing status may be stale.
   */
  immediateFailure?: boolean;
  waitForEditReconciliation?: boolean;
  previousGeneration?: number;
};

/**
 * Registers a notification watcher for a deployment's outcome. Resolves the platform's
 * status-fetch extension at call time, so the registrar can be invoked with a deployment
 * that only becomes known then (e.g. the wizard's created deployment).
 *
 * Also exposes whether those extensions have resolved: the wizard must not submit
 * (and unmount) before they have, or the ref backing the registered callback would
 * freeze at its unmounted value and the watcher could never fetch status.
 */
export type DeploymentOutcomeRegistrar = {
  registerDeploymentOutcome: (
    deployment: Deployment,
    options?: DeploymentOutcomeWatchOptions,
  ) => void;
  outcomeExtensionsLoaded: boolean;
};

export const useDeploymentOutcomeRegistrar = (): DeploymentOutcomeRegistrar => {
  const navigate = useNavigate();
  const notification = useNotification();
  const { registerNotification } = React.useContext(NotificationWatcherContext);
  const { status: includeKueue } = useIsAreaAvailable(SupportedArea.KUEUE);
  const { deploymentPolicy } = React.useContext(ModelServingDataContext);
  const allowForbiddenPodList = deploymentPolicy?.allowForbiddenPodList;
  const confirmDeploymentReadiness = deploymentPolicy?.confirmDeploymentReadiness;
  const [fetchDeploymentExtensions, fetchDeploymentExtensionsLoaded] = useResolvedExtensions(
    isModelServingPlatformFetchDeploymentStatus,
  );
  // The registered callback outlives this component (the wizard unmounts after
  // submit), so it must read the extensions through a ref updated each render.
  const extensionsRef = React.useRef({
    extensions: fetchDeploymentExtensions,
    loaded: fetchDeploymentExtensionsLoaded,
  });
  React.useEffect(() => {
    extensionsRef.current = {
      extensions: fetchDeploymentExtensions,
      loaded: fetchDeploymentExtensionsLoaded,
    };
  });

  const registerDeploymentOutcome = React.useCallback(
    (deployment: Deployment, options?: DeploymentOutcomeWatchOptions) => {
      const {
        immediateFailure = false,
        waitForEditReconciliation = false,
        previousGeneration,
      } = options ?? {};
      const { namespace, generation, uid } = deployment.model.metadata;
      const expectedGeneration =
        previousGeneration != null && generation != null && generation > previousGeneration
          ? generation
          : undefined;
      let awaitingEdit = waitForEditReconciliation;
      let editGenerationConfirmed = false;
      let extensionWaitPolls = 0;
      let totalPolls = 0;
      let slowPolls = 0;
      // Progress exempts the deployment from the timeout warning and hard stop.
      let hasObservedProgress = false;
      let hasWarnedTimeout = false;
      let hasWarnedPodList = false;
      let previousState: ModelDeploymentState | null = null;
      let awaitingReadinessConfirmation = false;
      let requiresReadinessConfirmation = confirmDeploymentReadiness === true;

      registerNotification({
        callbackDelay: FAST_POLL_INTERVAL,
        callback: async (signal) => {
          try {
            signal.throwIfAborted();
            totalPolls += 1;
            const shouldPollSlowly = totalPolls > MAX_TOTAL_POLLS;
            if (shouldPollSlowly && !hasObservedProgress) {
              if (!hasWarnedTimeout) {
                hasWarnedTimeout = true;
                notification.warning(
                  'Deployment status unknown',
                  'The deployment outcome could not be determined yet. It is still being monitored; check the deployment details for more information.',
                );
              }
              slowPolls += 1;
              if (slowPolls > MAX_SLOW_POLLS) {
                return { status: NotificationResponseStatus.STOP };
              }
            }
            const repoll = (): RepollNotificationWatcherResponse =>
              shouldPollSlowly
                ? { status: NotificationResponseStatus.REPOLL, callbackDelay: SLOW_POLL_INTERVAL }
                : { status: NotificationResponseStatus.REPOLL };

            const { extensions, loaded } = extensionsRef.current;
            if (!loaded) {
              if (extensionWaitPolls >= MAX_EXTENSION_WAIT_POLLS) {
                notification.warning(
                  'Deployment status unknown',
                  'The deployment status could not be checked. Check the deployment details for more information.',
                );
                return { status: NotificationResponseStatus.STOP };
              }
              extensionWaitPolls += 1;
              return repoll();
            }

            const fetchDeploymentExtension =
              extensions.find(
                (ext) => ext.properties.platform === deployment.modelServingPlatformId,
              ) ?? null;
            if (!fetchDeploymentExtension) {
              return { status: NotificationResponseStatus.STOP };
            }

            const fetchedDeployment = await fetchDeploymentExtension.properties.fetch(
              deployment.model.metadata.name,
              deployment.model.metadata.namespace,
              { signal, includeKueue, allowForbiddenPodList },
            );
            if (signal.aborted) {
              return { status: NotificationResponseStatus.STOP };
            }
            const currentStatus = fetchedDeployment?.status;
            if (!currentStatus) {
              return { status: NotificationResponseStatus.STOP };
            }
            const fetchedUid = fetchedDeployment.model.metadata.uid;
            const isReplacementDeployment =
              uid !== undefined && fetchedUid !== undefined && fetchedUid !== uid;
            if (isReplacementDeployment) {
              return { status: NotificationResponseStatus.STOP };
            }
            const podListError = fetchedDeployment.podDiscovery?.error;
            if (podListError && !hasWarnedPodList) {
              hasWarnedPodList = true;
              notification.warning(
                'Deployment pod diagnostics unavailable',
                `Unable to list deployment pods. Monitoring will continue using the deployment status. ${podListError.message}`,
              );
            }

            const deploymentState = currentStatus.state;
            const {
              isStarting: isStartingState,
              isRunning: isRunningState,
              isStopped: isStoppedState,
            } = currentStatus.stoppedStates || {};
            const isFailedState = deploymentState === ModelDeploymentState.FAILED_TO_LOAD;
            const isLoadedState = deploymentState === ModelDeploymentState.LOADED;
            const wasAwaitingReadinessConfirmation = awaitingReadinessConfirmation;
            const isQueuedWithStaleStatus = isStartingState && (isFailedState || isLoadedState);
            if (isQueuedWithStaleStatus && wasAwaitingReadinessConfirmation) {
              requiresReadinessConfirmation = true;
            }
            if (requiresReadinessConfirmation) {
              awaitingReadinessConfirmation = false;
            }
            if (isQueuedWithStaleStatus) {
              return repoll();
            }

            let observedEditGeneration = false;
            const shouldCheckEditGeneration =
              (awaitingEdit || editGenerationConfirmed) && !isStoppedState;
            if (shouldCheckEditGeneration) {
              const observedGeneration = fetchedDeployment.model.status?.observedGeneration;
              const canCheckGeneration =
                expectedGeneration != null && typeof observedGeneration === 'number';
              if (canCheckGeneration) {
                const isStaleGeneration = observedGeneration < expectedGeneration;
                if (isStaleGeneration) {
                  return repoll();
                }
                observedEditGeneration = awaitingEdit;
                editGenerationConfirmed = true;
              }
              const isAwaitingTerminalEditReconciliation =
                awaitingEdit &&
                !canCheckGeneration &&
                (isFailedState || isLoadedState) &&
                totalPolls <= MAX_EDIT_RECONCILIATION_POLLS;
              if (isAwaitingTerminalEditReconciliation) {
                return repoll();
              }
              const isEditInProgress =
                deploymentState === ModelDeploymentState.PENDING ||
                deploymentState === ModelDeploymentState.LOADING;
              awaitingEdit = awaitingEdit && !observedEditGeneration && !isEditInProgress;
            }
            if (isProgressingState(deploymentState)) {
              hasObservedProgress = true;
            }

            // Track previous state of the deployment
            let lastState = previousState;
            awaitingReadinessConfirmation = false;

            // Reset lastState if we're transitioning from a failed state to a starting state
            if (
              lastState === ModelDeploymentState.FAILED_TO_LOAD &&
              (deploymentState === ModelDeploymentState.UNKNOWN ||
                deploymentState === ModelDeploymentState.PENDING)
            ) {
              previousState = null;
              lastState = null;
            } else {
              previousState = deploymentState;
            }

            // An unconfirmed ready poll can still be followed by a failure.
            const isStatusFromConfirmedEdit = editGenerationConfirmed && !isStoppedState;
            const isFailed =
              isFailedState &&
              (lastState === ModelDeploymentState.PENDING ||
                lastState === ModelDeploymentState.LOADING ||
                wasAwaitingReadinessConfirmation ||
                observedEditGeneration ||
                isStatusFromConfirmedEdit ||
                (immediateFailure &&
                  (lastState === null || lastState === ModelDeploymentState.UNKNOWN)));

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

            const isUnattributedEditFailure =
              confirmDeploymentReadiness === true &&
              awaitingEdit &&
              isFailedState &&
              !isStoppedState;
            if (isUnattributedEditFailure) {
              notification.warning(
                'Deployment update status unknown',
                'The outcome of your deployment changes could not be verified. Check the deployment details before retrying.',
              );
              return { status: NotificationResponseStatus.STOP };
            }

            if (
              isLoadedState &&
              isRunningState &&
              (requiresReadinessConfirmation
                ? wasAwaitingReadinessConfirmation
                : observedEditGeneration || lastState === ModelDeploymentState.LOADED)
            ) {
              // Model is running, stop polling
              return { status: NotificationResponseStatus.STOP };
            }

            if (isStoppedState) {
              // Model appears stopped, but let's continue polling for a bit to see if it's just in transition
              // Only stop if we've seen the same stopped state multiple times
              if (lastState === ModelDeploymentState.UNKNOWN || lastState === null) {
                // First time seeing this state, continue polling
                return repoll();
              }
              // Model is genuinely stopped, stop polling
              return { status: NotificationResponseStatus.STOP };
            }

            const isConfirmedEditStillUnknown =
              isStatusFromConfirmedEdit && deploymentState === ModelDeploymentState.UNKNOWN;
            if (
              (requiresReadinessConfirmation && isLoadedState && isRunningState) ||
              isConfirmedEditStillUnknown ||
              isStartingState ||
              lastState === ModelDeploymentState.PENDING ||
              lastState === ModelDeploymentState.LOADING
            ) {
              // Model is still starting/loading, continue polling
              awaitingReadinessConfirmation = isLoadedState && !!isRunningState;
              return repoll();
            }

            return { status: NotificationResponseStatus.STOP };
          } catch (error: unknown) {
            if (signal.aborted) {
              return { status: NotificationResponseStatus.STOP };
            }
            if (isK8sNotFoundError(error)) {
              return { status: NotificationResponseStatus.STOP };
            }

            const errorMessage = error instanceof Error ? error.message : String(error);
            notification.error('Error checking model deployment', errorMessage);
            return {
              status: NotificationResponseStatus.STOP,
            };
          }
        },
      });
    },
    [
      registerNotification,
      navigate,
      notification,
      includeKueue,
      allowForbiddenPodList,
      confirmDeploymentReadiness,
    ],
  );

  return { registerDeploymentOutcome, outcomeExtensionsLoaded: fetchDeploymentExtensionsLoaded };
};

export const useModelDeploymentNotification = (
  deployment: Deployment,
): ModelDeploymentNotification => {
  const { registerDeploymentOutcome: registerOutcomeWatch } = useDeploymentOutcomeRegistrar();

  const watchDeployment = React.useCallback(() => {
    registerOutcomeWatch(deployment);
  }, [registerOutcomeWatch, deployment]);

  return { watchDeployment };
};
