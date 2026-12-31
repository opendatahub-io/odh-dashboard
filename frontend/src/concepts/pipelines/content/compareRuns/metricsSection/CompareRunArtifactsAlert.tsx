import React from 'react';
import { Alert, AlertActionLink } from '@patternfly/react-core';
import { PipelineRunKF } from '#~/concepts/pipelines/kfTypes';

type CompareRunArtifactsAlertProps = {
  runs: PipelineRunKF[];
  failedRunIds: string[];
  partialRunIds: string[];
  onRetry?: () => void;
};

const runName = (runs: PipelineRunKF[], runId: string): string =>
  runs.find((run) => run.run_id === runId)?.display_name || runId;

const listNames = (names: string[]): string => {
  if (names.length <= 1) {
    return names[0] ?? '';
  }
  if (names.length === 2) {
    return `${names[0]} and ${names[1]}`;
  }
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
};

/** Names runs whose metrics failed to load, or loaded without every linked artifact. */
export const CompareRunArtifactsAlert: React.FC<CompareRunArtifactsAlertProps> = ({
  runs,
  failedRunIds,
  partialRunIds,
  onRetry,
}) => {
  if (failedRunIds.length === 0 && partialRunIds.length === 0) {
    return null;
  }

  const failedNames = listNames(failedRunIds.map((runId) => runName(runs, runId)));
  const partialNames = listNames(partialRunIds.map((runId) => runName(runs, runId)));
  const title =
    failedRunIds.length > 0
      ? `Metrics could not be loaded for ${failedNames}.`
      : `Some artifacts could not be loaded for ${partialNames}.`;

  return (
    <Alert
      isInline
      variant="warning"
      title={title}
      className="pf-v6-u-mb-md"
      data-testid="compare-run-artifacts-alert"
      actionLinks={onRetry ? <AlertActionLink onClick={onRetry}>Retry</AlertActionLink> : undefined}
    >
      {failedRunIds.length > 0 && partialRunIds.length > 0
        ? `Some artifacts could not be loaded for ${partialNames}.`
        : undefined}
    </Alert>
  );
};
