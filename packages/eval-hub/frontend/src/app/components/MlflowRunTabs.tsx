import * as React from 'react';
import { Alert, AlertActionLink, Bullseye, Spinner } from '@patternfly/react-core';
import { loadRemote } from '@module-federation/runtime';
import { EVAL_HUB_EVENTS } from '~/app/tracking/evalhubTrackingConstants';
import { useEvalHubTracking } from '~/app/tracking/useEvalHubTracking';
import './MlflowRunTabs.scss';

export interface MlflowRunTabsProps {
  experimentId: string;
  runUuid: string;
  workspace?: string;
}

type MlflowRemoteProps = MlflowRunTabsProps & {
  onTabChange?: (tabName: string) => void;
};

type MlflowRunSlotProps = {
  Remote: React.ComponentType<MlflowRemoteProps>;
  run: MlflowRunTabsProps;
  runKey: string;
  isPending: boolean;
  onRunReady: (runKey: string) => void;
};

const getRunKey = ({ workspace, experimentId, runUuid }: MlflowRunTabsProps): string =>
  JSON.stringify([workspace, experimentId, runUuid]);

const MlflowRunSlot: React.FC<MlflowRunSlotProps> = ({
  Remote,
  run,
  runKey,
  isPending,
  onRunReady,
}) => {
  const handleTabChange = React.useCallback(() => onRunReady(runKey), [onRunReady, runKey]);

  return (
    <div
      className={isPending ? 'evalhub-mlflow-run-tabs__pending' : undefined}
      aria-hidden={isPending || undefined}
      data-testid={isPending ? 'mlflow-run-tabs-pending' : 'mlflow-run-tabs-active'}
    >
      <Remote {...run} onTabChange={handleTabChange} />
    </div>
  );
};

const REMOTE_NAME = 'mlflowEmbedded/MlflowRunTabsWrapper';

// Total attempts (initial load + silent retries) before the error state is shown.
const MAX_LOAD_ATTEMPTS = 3;
// Backoff between silent retries, multiplied by the attempt number (1s, 2s, ...).
const RETRY_DELAY_MS = 1000;

/**
 * Renders the federated MLflow run tabs for a benchmark run.
 *
 * The remote is loaded statefully (not via React.lazy, which permanently caches
 * a rejected promise) so that a load failure — e.g. a stale cached remote entry
 * referencing chunks the MLflow server no longer ships after an update, or a
 * transient MLflow blip while a new pod rolls out — is retried automatically
 * with backoff, and only surfaces as a retryable error once the retries are
 * exhausted, instead of a silently blank section.
 */
const MlflowRunTabs: React.FC<MlflowRunTabsProps> = (props) => {
  const { trackEvalHubEvent } = useEvalHubTracking();

  const [attempt, setAttempt] = React.useState(0);
  const [remoteComponent, setRemoteComponent] =
    React.useState<React.ComponentType<MlflowRemoteProps> | null>(null);
  const [loadState, setLoadState] = React.useState<'loading' | 'loaded' | 'error'>('loading');
  const [displayedRun, setDisplayedRun] = React.useState(props);
  const requestedRunRef = React.useRef(props);
  requestedRunRef.current = props;
  const requestedRunKey = JSON.stringify([props.workspace, props.experimentId, props.runUuid]);
  const requestedRunKeyRef = React.useRef(requestedRunKey);
  requestedRunKeyRef.current = requestedRunKey;

  const handleRunReady = React.useCallback((runKey: string) => {
    if (runKey === requestedRunKeyRef.current) {
      setDisplayedRun((current) =>
        getRunKey(current) === runKey ? current : requestedRunRef.current,
      );
    }
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    setLoadState('loading');

    const attemptLoad = (loadAttempt: number): void => {
      loadRemote<{ default: React.ComponentType<MlflowRemoteProps> }>(REMOTE_NAME)
        .then((mod) => {
          if (cancelled) {
            return;
          }
          // Wrap in an updater: passing the component function directly would make
          // React call it as `setState(prev => component(prev))` and store its return
          // value instead of the component itself.
          setRemoteComponent(() => mod?.default ?? null);
          setLoadState('loaded');
        })
        .catch(() => {
          if (cancelled) {
            return;
          }
          if (loadAttempt < MAX_LOAD_ATTEMPTS) {
            // Transient failures often clear on a quick retry — stay in the
            // loading state and retry silently, with backoff, before showing
            // an error.
            retryTimer = setTimeout(
              () => attemptLoad(loadAttempt + 1),
              RETRY_DELAY_MS * loadAttempt,
            );
            return;
          }
          setLoadState('error');
          trackEvalHubEvent(EVAL_HUB_EVENTS.MLFLOW_RUN_TABS_LOAD_FAILED, {});
        });
    };

    attemptLoad(1);

    return () => {
      cancelled = true;
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer);
      }
    };
  }, [trackEvalHubEvent, attempt]);

  if (loadState === 'error') {
    return (
      <Alert
        isInline
        variant="danger"
        title="MLflow run charts could not be loaded"
        data-testid="mlflow-run-tabs-error"
        actionLinks={
          <>
            <AlertActionLink onClick={() => setAttempt((a) => a + 1)}>Try again</AlertActionLink>
            <AlertActionLink onClick={() => window.location.reload()}>Reload page</AlertActionLink>
          </>
        }
      >
        The MLflow charts for this run failed to load. This can happen temporarily after an MLflow
        server update. Try again, or reload the page.
      </Alert>
    );
  }

  if (loadState === 'loading') {
    return (
      <Bullseye>
        <Spinner data-testid="mlflow-run-tabs-loading" />
      </Bullseye>
    );
  }

  const Remote = remoteComponent;
  if (!Remote) {
    return null;
  }

  const displayedRunKey = getRunKey(displayedRun);
  const isSwitchingRuns = displayedRunKey !== requestedRunKey;
  const runs = isSwitchingRuns ? [displayedRun, props] : [displayedRun];

  return (
    <div className="evalhub-mlflow-run-tabs" aria-busy={isSwitchingRuns}>
      {runs.map((run) => {
        const runKey = getRunKey(run);
        return (
          <MlflowRunSlot
            key={runKey}
            Remote={Remote}
            run={run}
            runKey={runKey}
            isPending={runKey !== displayedRunKey}
            onRunReady={handleRunReady}
          />
        );
      })}
      {isSwitchingRuns && (
        <Bullseye className="evalhub-mlflow-run-tabs__loading">
          <Spinner aria-label="Loading selected benchmark charts" />
        </Bullseye>
      )}
    </div>
  );
};

export default MlflowRunTabs;
