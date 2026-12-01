import * as React from 'react';
import { useNavigate } from 'react-router-dom';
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

/** Total poll cap for the outcome watcher — bounds the time the watcher can spend
 * REPOLLing on a non-terminal state (e.g. a Kueue-gated deployment that is never
 * admitted, or a pod-list 403 that suppresses the fast-failure signal). When it
 * fires, warn once and switch to SLOW_POLL_INTERVAL polling so a verdict landing
 * after the cap (e.g. admission of a long-pending deployment) is still reported,
 * up to MAX_SLOW_POLLS.
 *
 * The cap only applies to deployments that never showed progress (see
 * isProgressingState); a deployment doing real work keeps polling until its
 * outcome arrives.
 *
 * The cap must exceed the worst-case time for a legitimate failure verdict to
 * surface: k8s's default ProgressDeadlineSeconds is 600s (200 polls at 3s), so
 * a large model that legitimately fails via ProgressDeadlineExceeded still
 * gets its 'Model deployment failed' toast before the cap fires. The extra
 * margin covers controller latency and the extension-wait budget (30 polls). */
const MAX_TOTAL_POLLS = 250;

/** Poll interval used once the total cap fires on a never-progressed deployment. */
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
      const { namespace, generation } = deployment.model.metadata;
      const expectedGeneration =
        previousGeneration != null && generation != null && generation > previousGeneration
          ? generation
          : undefined;
      let awaitingEdit = waitForEditReconciliation;
      let extensionWaitPolls = 0;
      let totalPolls = 0;
      let slowPolls = 0;
      // Progress evidence exempts the deployment from the poll cap — see MAX_TOTAL_POLLS.
      let hasObservedProgress = false;
      let hasWarnedTimeout = false;

      registerNotification({
        callbackDelay: FAST_POLL_INTERVAL,
        callback: async (signal) => {
          try {
            totalPolls += 1;
            // Cap applies only to never-progressed deployments (see MAX_TOTAL_POLLS);
            // a progressing deployment's eventual outcome toast must not be lost.
            const pastCap = totalPolls > MAX_TOTAL_POLLS && !hasObservedProgress;
            if (pastCap) {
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
              pastCap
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
            const deploymentStatus = fetchedDeployment?.status;

            const currentStatus = deploymentStatus;
            if (!currentStatus) {
              return { status: NotificationResponseStatus.STOP };
            }

            const deploymentState = currentStatus.state;
            const {
              isStarting: isStartingState,
              isRunning: isRunningState,
              isStopped: isStoppedState,
            } = currentStatus.stoppedStates || {};
            const isFailedState = deploymentState === ModelDeploymentState.FAILED_TO_LOAD;
            const isLoadedState = deploymentState === ModelDeploymentState.LOADED;
            if (isStartingState && (isFailedState || isLoadedState)) {
              return repoll();
            }

            let observedEditGeneration = false;
            if (awaitingEdit && !isStoppedState) {
              const observedGeneration = fetchedDeployment.model.status?.observedGeneration;
              if (expectedGeneration != null && typeof observedGeneration === 'number') {
                if (observedGeneration < expectedGeneration) {
                  return repoll();
                }
                observedEditGeneration = true;
              } else if (isFailedState || isLoadedState) {
                if (totalPolls <= MAX_EDIT_RECONCILIATION_POLLS) {
                  return repoll();
                }
              }
              awaitingEdit =
                !observedEditGeneration &&
                deploymentState !== ModelDeploymentState.PENDING &&
                deploymentState !== ModelDeploymentState.LOADING;
            }
            if (isProgressingState(deploymentState)) {
              hasObservedProgress = true;
            }

            // Track previous state of the deployment
            let lastState = lastSeenState(deployment);

            // Reset lastState if we're transitioning from a failed state to a starting state
            if (
              lastState === ModelDeploymentState.FAILED_TO_LOAD &&
              (deploymentState === ModelDeploymentState.UNKNOWN ||
                deploymentState === ModelDeploymentState.PENDING)
            ) {
              setLastSeenState(deployment, null);
              lastState = null;
            } else {
              setLastSeenState(deployment, deploymentState);
            }

            // Only consider it failed if the state is FAILED_TO_LOAD and the last state was
            // PENDING or LOADING — or, for freshly created deployments, that nothing was
            // observed yet (fast failures can settle before a PENDING poll ever runs).
            const isFailed =
              isFailedState &&
              (lastState === ModelDeploymentState.PENDING ||
                lastState === ModelDeploymentState.LOADING ||
                observedEditGeneration ||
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

            if (
              isRunningState &&
              (lastState === ModelDeploymentState.LOADED || observedEditGeneration)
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

            if (
              isStartingState ||
              lastState === ModelDeploymentState.PENDING ||
              lastState === ModelDeploymentState.LOADING
            ) {
              // Model is still starting/loading, continue polling
              return repoll();
            }

            return { status: NotificationResponseStatus.STOP };
          } catch (error: unknown) {
            if (signal.aborted) {
              return { status: NotificationResponseStatus.STOP };
            }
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
    },
    [registerNotification, navigate, notification, includeKueue, allowForbiddenPodList],
  );

  return { registerDeploymentOutcome, outcomeExtensionsLoaded: fetchDeploymentExtensionsLoaded };
};

// Last-seen state keyed weakly by the exact object passed to registerOutcomeWatch,
// so registrations for unmounted rows can be collected. Re-registering with a
// recreated deployment object resets the transition tracking (WeakMap miss →
// lastState = null); no current caller does this.
const lastSeenStates = new WeakMap<Deployment, ModelDeploymentState | null>();

const lastSeenState = (deployment: Deployment): ModelDeploymentState | null =>
  lastSeenStates.get(deployment) ?? null;

const setLastSeenState = (deployment: Deployment, state: ModelDeploymentState | null): void => {
  lastSeenStates.set(deployment, state);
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
