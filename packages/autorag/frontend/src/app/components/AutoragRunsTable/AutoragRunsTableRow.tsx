import * as React from 'react';
import { EllipsisVIcon } from '@patternfly/react-icons';
import { Label, MenuToggle, type LabelProps } from '@patternfly/react-core';
import { ActionsColumn, Td, Tr } from '@patternfly/react-table';
import { Link } from 'react-router-dom';
import { DeleteRunModal, StopRunModal } from '@odh-dashboard/autox-core/ui/components/feature';
import { fireFormTrackingEvent } from '@odh-dashboard/internal/concepts/analyticsTracking/segmentIOUtils';
import RunStartTimestamp from '@odh-dashboard/internal/concepts/pipelines/content/tables/RunStartTimestamp';
import type { PipelineRun } from '~/app/types';
import { useAutoragRunActions } from '~/app/hooks/useAutoragRunActions';
import { autoragReconfigurePathname, autoragResultsPathname } from '~/app/utilities/routes';
import { AUTORAG_EVENTS, TrackingOutcome } from '~/app/utilities/tracking';
import { isRunTerminatable, isRunRetryable, isRunDeletable } from '~/app/utilities/utils';
import { autoragRunsColumns } from './columns';

/** Run state values (API / display). Use lowercase for case-insensitive matching. */
export const RUN_STATE = {
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  RUNNING: 'running',
  PENDING: 'pending',
  INCOMPLETE: 'incomplete',
  COMPLETE: 'complete',
} as const;

type AutoragRunsTableRowProps = {
  run: PipelineRun;
  namespace: string;
  onActionComplete?: () => void | Promise<void>;
};

const getStatusLabelProps = (
  state: string | undefined,
): { status?: LabelProps['status']; color?: LabelProps['color'] } => {
  const s = (state ?? '').toLowerCase();
  if (s === RUN_STATE.SUCCEEDED || s === RUN_STATE.COMPLETE || s.includes(RUN_STATE.SUCCEEDED)) {
    return { status: 'success' };
  }
  if (s === RUN_STATE.FAILED || s.includes(RUN_STATE.FAILED)) {
    return { status: 'danger' };
  }
  if (s === RUN_STATE.RUNNING || s.includes(RUN_STATE.RUNNING)) {
    return { color: 'blue' };
  }
  if (s === RUN_STATE.PENDING || s.includes(RUN_STATE.PENDING)) {
    return { color: 'purple' };
  }
  if (s === RUN_STATE.INCOMPLETE) {
    return { status: 'warning' };
  }
  return { color: 'grey' };
};

const AutoragRunsTableRow: React.FC<AutoragRunsTableRowProps> = ({
  run,
  namespace,
  onActionComplete,
}) => {
  const [isStopModalOpen, setIsStopModalOpen] = React.useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = React.useState(false);
  const [stopInitiated, setStopInitiated] = React.useState(false);
  const { handleRetry, handleConfirmStop, handleDelete, isRetrying, isTerminating, isDeleting } =
    useAutoragRunActions(namespace, run.run_id, 'runsList', onActionComplete);

  const baseRunTerminatable = isRunTerminatable(run.state);
  const runTerminatable = baseRunTerminatable && !stopInitiated;
  const runRetryable = isRunRetryable(run.state);
  const runDeletable = isRunDeletable(run.state);

  // Track previous terminatable state to detect transitions
  const prevBaseRunTerminatable = React.useRef(baseRunTerminatable);
  React.useEffect(() => {
    // Reset stopInitiated only when transitioning from non-terminatable to terminatable (e.g., after retry)
    if (baseRunTerminatable && !prevBaseRunTerminatable.current) {
      setStopInitiated(false);
    }
    prevBaseRunTerminatable.current = baseRunTerminatable;
  }, [baseRunTerminatable]);

  const handleStop = React.useCallback(async () => {
    try {
      await handleConfirmStop();
      setStopInitiated(true);
      setIsStopModalOpen(false);
    } catch {
      // Keep modal open on failure; error notification is shown by the hook.
    }
  }, [handleConfirmStop]);

  const handleConfirmDelete = React.useCallback(async () => {
    try {
      await handleDelete();
      setIsDeleteModalOpen(false);
    } catch {
      // Modal stays open; error toast is shown by handleDelete.
    }
  }, [handleDelete]);

  const actions = React.useMemo(() => {
    const items: React.ComponentProps<typeof ActionsColumn>['items'] = [];

    if (runTerminatable) {
      items.push({
        title: <span data-testid="stop-run-action">Stop</span>,
        onClick: () => setIsStopModalOpen(true),
        isDisabled: isTerminating || isStopModalOpen,
      });
    }

    if (runRetryable) {
      items.push({
        title: <span data-testid="retry-run-action">Retry</span>,
        onClick: () => void handleRetry().catch(() => undefined),
        isDisabled: isRetrying,
      });
    }

    items.push({
      title: <span data-testid="reconfigure-run-action">Reconfigure</span>,
      component: Link,
      to: `${autoragReconfigurePathname}/${namespace}/${run.run_id}`,
    });

    if (runDeletable) {
      if (runTerminatable || runRetryable) {
        items.push({ isSeparator: true });
      }
      items.push({
        title: <span data-testid="delete-run-action">Delete</span>,
        onClick: () => setIsDeleteModalOpen(true),
        isDisabled: isDeleting,
      });
    }

    return items;
  }, [
    runTerminatable,
    runRetryable,
    runDeletable,
    handleRetry,
    isRetrying,
    isTerminating,
    isStopModalOpen,
    isDeleting,
    namespace,
    run.run_id,
  ]);

  return (
    <>
      <Tr>
        <Td dataLabel={autoragRunsColumns[0].label}>
          <Link
            to={`${autoragResultsPathname}/${namespace}/${run.run_id}`}
            state={{ entrySource: 'experimentsList' }}
            data-testid={`run-name-${run.run_id}`}
          >
            {run.display_name}
          </Link>
        </Td>
        <Td dataLabel={autoragRunsColumns[1].label}>{run.description ?? '—'}</Td>
        <Td dataLabel={autoragRunsColumns[2].label}>
          <RunStartTimestamp run={run} />
        </Td>
        <Td dataLabel={autoragRunsColumns[3].label}>
          {run.state ? (
            <Label variant="outline" isCompact {...getStatusLabelProps(run.state)}>
              {run.state}
            </Label>
          ) : (
            '—'
          )}
        </Td>
        <Td isActionCell>
          {actions.length > 0 ? (
            <ActionsColumn
              actionsToggle={({ onToggle, isOpen, isDisabled, toggleRef }) => (
                <MenuToggle
                  ref={toggleRef}
                  variant="plain"
                  aria-label="Kebab toggle"
                  icon={<EllipsisVIcon />}
                  isExpanded={isOpen}
                  isDisabled={isDisabled}
                  data-testid={`run-actions-toggle-${run.run_id}`}
                  onClick={(event) => onToggle(event)}
                />
              )}
              items={actions}
            />
          ) : null}
        </Td>
      </Tr>
      <StopRunModal
        isOpen={isStopModalOpen}
        onClose={() => setIsStopModalOpen(false)}
        onConfirm={handleStop}
        isTerminating={isTerminating}
        runName={run.display_name}
        onCancel={() =>
          fireFormTrackingEvent(AUTORAG_EVENTS.RUN_STOPPED, {
            outcome: TrackingOutcome.cancel,
            source: 'runsList',
          })
        }
      />
      <DeleteRunModal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        onConfirm={handleConfirmDelete}
        isDeleting={isDeleting}
        runName={run.display_name}
        productName="AutoRAG"
        onCancel={() =>
          fireFormTrackingEvent(AUTORAG_EVENTS.EXPERIMENT_DELETED, {
            outcome: TrackingOutcome.cancel,
            source: 'runsList',
          })
        }
      />
    </>
  );
};

export default AutoragRunsTableRow;
