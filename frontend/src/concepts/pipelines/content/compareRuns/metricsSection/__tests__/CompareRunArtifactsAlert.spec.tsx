/* eslint-disable camelcase -- KFP v2beta1 field names */
import * as React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { CompareRunArtifactsAlert } from '#~/concepts/pipelines/content/compareRuns/metricsSection/CompareRunArtifactsAlert';

const run = (runId: string, displayName: string): PipelineRunKF =>
  ({ run_id: runId, display_name: displayName } as PipelineRunKF);

const runs = [run('run-a', 'Run A'), run('run-b', 'Run B'), run('run-c', 'Run C')];

describe('CompareRunArtifactsAlert', () => {
  it('should render nothing when every run loaded', () => {
    render(<CompareRunArtifactsAlert runs={runs} failedRunIds={[]} partialRunIds={[]} />);

    expect(screen.queryByTestId('compare-run-artifacts-alert')).not.toBeInTheDocument();
  });

  it('should name every run when no task list loaded and retry', async () => {
    const onRetry = jest.fn();
    render(
      <CompareRunArtifactsAlert
        runs={runs}
        failedRunIds={['run-a', 'run-b']}
        partialRunIds={[]}
        onRetry={onRetry}
      />,
    );

    expect(screen.getByTestId('compare-run-artifacts-alert')).toHaveTextContent(
      'Metrics could not be loaded for Run A and Run B.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('should name a run whose artifacts loaded only in part', () => {
    render(<CompareRunArtifactsAlert runs={runs} failedRunIds={[]} partialRunIds={['run-b']} />);

    expect(screen.getByTestId('compare-run-artifacts-alert')).toHaveTextContent(
      'Some artifacts could not be loaded for Run B.',
    );
  });

  it('should describe a task-list failure and a partial artifact load together', () => {
    render(
      <CompareRunArtifactsAlert
        runs={runs}
        failedRunIds={['run-a']}
        partialRunIds={['run-b', 'run-c']}
      />,
    );

    const alert = screen.getByTestId('compare-run-artifacts-alert');
    expect(alert).toHaveTextContent('Metrics could not be loaded for Run A.');
    expect(alert).toHaveTextContent('Some artifacts could not be loaded for Run B and Run C.');
  });
});
