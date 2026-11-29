import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useNotification,
  NotificationResponseStatus,
  NotificationWatcherContext,
} from '@odh-dashboard/ui-core';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import { FAST_POLL_INTERVAL } from '@odh-dashboard/ui-core/utilities';
import { ModelDeploymentState } from '@odh-dashboard/model-serving/shared';
import { Deployment, isModelServingPlatformFetchDeploymentStatus } from '../../extension-points';

/** Bound the wait for lazy-loaded fetch-status extensions: after this many REPOLLs
 * (~90s at the 3s fast-poll interval), stop silently instead of polling forever.
 * Extensions resolve well within this budget; exceeding it means something is
 * structurally wrong and no toast would ever fire anyway. */
const MAX_EXTENSION_WAIT_POLLS = 30;

/** Total poll cap for the outcome watcher — bounds the time the watcher can spend
 * REPOLLing on a non-terminal state (e.g. a Kueue-gated deployment that is never
 * admitted, or a pod-list 403 that suppresses the fast-failure signal). After
 * this many total polls (~12.5 min at the 3s interval), emit a timeout
 * notification and STOP, so the user always gets feedback. Distinct from
 * MAX_EXTENSION_WAIT_POLLS (which only bounds extension resolution).
 *
 * The cap only applies to deployments that never showed progress (PENDING/UNKNOWN
 * for their whole lifetime — see isProgressingState). A deployment observed in
 * LOADING is doing real work (weights download has no k8s deadline) and keeps
 * polling until its outcome arrives.
 *
 * The cap must exceed the worst-case time for a legitimate failure verdict to
 * surface: k8s's default ProgressDeadlineSeconds is 600s (200 polls at 3s), so
 * a large model that legitimately fails via ProgressDeadlineExceeded still
 * gets its 'Model deployment failed' toast before the cap fires. The extra
 * margin covers controller latency and the extension-wait budget (30 polls).
 * Never-admitted Kueue deployments wait ~12.5 min for the timeout warning
 * instead of hanging forever — an accepted tradeoff. */
const MAX_TOTAL_POLLS = 250;

/** Whether a polled state proves the deployment got past scheduling/admission —
 * pods were created and the model load began (LOADING) or completed (LOADED).
 * States before that (PENDING/UNKNOWN) can mean a Kueue-gated deployment that
 * will never be admitted, which is what the poll cap exists to bound. STANDBY
 * is a scale-to-zero resting state and proves nothing — it is excluded. */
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
};

/**
 * Registers a notification watcher for a deployment's outcome. Resolves the platform's
 * status-fetch extension at call time, so the registrar can be invoked with a deployment
 * that only becomes known then (e.g. the wizard's created deployment).
 */
export const useDeploymentOutcomeRegistrar = (): ((
  deployment: Deployment,
  options?: DeploymentOutcomeWatchOptions,
) => void) => {
  const navigate = useNavigate();
  const notification = useNotification();
  const { registerNotification } = React.useContext(NotificationWatcherContext);
  const [fetchDeploymentExtensions, fetchDeploymentExtensionsLoaded] = useResolvedExtensions(
    isModelServingPlatformFetchDeploymentStatus,
  );

  return React.useCallback(
    (deployment: Deployment, options?: DeploymentOutcomeWatchOptions) => {
      const { immediateFailure = false } = options ?? {};
      const { namespace } = deployment.model.metadata;
      let extensionWaitPolls = 0;
      let totalPolls = 0;
      // Set once the deployment is observed doing real work. A large model can
      // legitimately spend an unbounded time in LOADING (weights download has no
      // k8s deadline), so progress evidence exempts it from the poll cap — its
      // outcome toast must still fire when the load finally succeeds or fails.
      let hasObservedProgress = false;

      registerNotification({
        callbackDelay: FAST_POLL_INTERVAL,
        callback: async () => {
          try {
            totalPolls += 1;
            if (
              totalPolls > MAX_TOTAL_POLLS &&
              // A deployment that never showed progress (only PENDING/UNKNOWN) is
              // stuck waiting — e.g. a Kueue-gated deployment that was never admitted,
              // or a pod-list denial suppressing the fast-failure signal. The watcher
              // has been polling for ~12.5 minutes without reaching a terminal state:
              // emit a timeout notification so the user gets feedback, then stop.
              // A deployment that DID show progress keeps polling — its eventual
              // success/failure toast is still expected and must not be lost.
              !hasObservedProgress
            ) {
              notification.warning(
                'Deployment status unknown',
                'The deployment outcome could not be determined. Check the deployment details for more information.',
              );
              return { status: NotificationResponseStatus.STOP };
            }

            if (!fetchDeploymentExtensionsLoaded) {
              if (extensionWaitPolls >= MAX_EXTENSION_WAIT_POLLS) {
                return { status: NotificationResponseStatus.STOP };
              }
              extensionWaitPolls += 1;
              return { status: NotificationResponseStatus.REPOLL };
            }

            const fetchDeploymentExtension =
              fetchDeploymentExtensions.find(
                (ext) => ext.properties.platform === deployment.modelServingPlatformId,
              ) ?? null;
            if (!fetchDeploymentExtension) {
              return { status: NotificationResponseStatus.STOP };
            }

            const fetchedDeployment = await fetchDeploymentExtension.properties.fetch(
              deployment.model.metadata.name,
              deployment.model.metadata.namespace,
            );
            const deploymentStatus = fetchedDeployment?.status;

            const currentStatus = deploymentStatus;
            if (!currentStatus) {
              return { status: NotificationResponseStatus.STOP };
            }

            const deploymentState = currentStatus.state;
            if (isProgressingState(deploymentState)) {
              hasObservedProgress = true;
            }
            const {
              isStarting: isStartingState,
              isRunning: isRunningState,
              isStopped: isStoppedState,
            } = currentStatus.stoppedStates || {};
            const isFailedState = deploymentState === ModelDeploymentState.FAILED_TO_LOAD;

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
            // PENDING — or, for freshly created deployments, that nothing was observed yet
            // (fast failures can settle before a PENDING poll ever runs).
            const isFailed =
              isFailedState &&
              (lastState === ModelDeploymentState.PENDING ||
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
    },
    [
      registerNotification,
      navigate,
      notification,
      fetchDeploymentExtensions,
      fetchDeploymentExtensionsLoaded,
    ],
  );
};

// Last-seen state keyed by the deployment identity, mirroring the per-registration ref the
// row-scoped hook used. Keyed weakly so registrations for unmounted rows can be collected.
//
// IDENTITY CONSTRAINT: the key is the specific object passed to registerOutcomeWatch —
// the callback closure holds that reference, so the entry is stable for the registration's
// lifetime. If a caller ever re-registers with a recreated deployment object (e.g. a fresh
// watch emission), the new registration starts with lastState = null (WeakMap miss), which
// resets the transition tracking. With immediateFailure this can re-enable a first-poll
// failure toast; without it, the PENDING precondition is reset. No current caller
// re-registers with recreated objects — the wizard passes its created deployment once,
// and the Start button passes the row's current deployment once per click.
const lastSeenStates = new WeakMap<Deployment, ModelDeploymentState | null>();

const lastSeenState = (deployment: Deployment): ModelDeploymentState | null =>
  lastSeenStates.get(deployment) ?? null;

const setLastSeenState = (deployment: Deployment, state: ModelDeploymentState | null): void => {
  lastSeenStates.set(deployment, state);
};

export const useModelDeploymentNotification = (
  deployment: Deployment,
): ModelDeploymentNotification => {
  const registerOutcomeWatch = useDeploymentOutcomeRegistrar();

  const watchDeployment = React.useCallback(() => {
    registerOutcomeWatch(deployment);
  }, [registerOutcomeWatch, deployment]);

  return { watchDeployment };
};
