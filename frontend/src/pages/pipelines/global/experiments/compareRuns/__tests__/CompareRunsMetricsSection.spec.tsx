/* eslint-disable camelcase -- KFP v2beta1 field names */
import * as React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { useCompareRuns } from '#~/concepts/pipelines/content/compareRuns/CompareRunsContext';
import useCompareRunArtifacts from '#~/concepts/pipelines/content/compareRuns/metricsSection/useCompareRunArtifacts';
import { CompareRunMetricsSection } from '#~/pages/pipelines/global/experiments/compareRuns/CompareRunsMetricsSection';

jest.mock('#~/concepts/pipelines/content/compareRuns/CompareRunsContext', () => ({
  useCompareRuns: jest.fn(),
}));

jest.mock(
  '#~/concepts/pipelines/content/compareRuns/metricsSection/useCompareRunArtifacts',
  () => ({
    __esModule: true,
    default: jest.fn(),
  }),
);

jest.mock(
  '#~/concepts/pipelines/content/compareRuns/metricsSection/markdown/useFetchMarkdownMaps',
  () => ({
    __esModule: true,
    default: () => ({ configMap: {}, runMap: {}, configsLoaded: true }),
  }),
);

jest.mock(
  '#~/concepts/pipelines/content/compareRuns/metricsSection/scalar/ScalarMetricTable',
  () => ({
    __esModule: true,
    default: () => <div>scalar metrics</div>,
  }),
);

jest.mock('#~/concepts/pipelines/content/compareRuns/metricsSection/roc/RocCurveCompare', () => ({
  __esModule: true,
  default: () => <div>roc metrics</div>,
}));

jest.mock(
  '#~/concepts/pipelines/content/compareRuns/metricsSection/confusionMatrix/ConfusionMatrixCompare',
  () => ({
    __esModule: true,
    default: () => <div>confusion metrics</div>,
  }),
);

jest.mock(
  '#~/concepts/pipelines/content/compareRuns/metricsSection/markdown/MarkdownCompare',
  () => ({
    __esModule: true,
    default: () => <div>document metrics</div>,
  }),
);

const run = (runId: string, displayName: string): PipelineRunKF =>
  ({ run_id: runId, display_name: displayName } as PipelineRunKF);

const runs = [run('run-a', 'Run A'), run('run-b', 'Run B')];

describe('CompareRunMetricsSection', () => {
  const refresh = jest.fn();
  const mockUseCompareRuns = jest.mocked(useCompareRuns);
  const mockUseCompareRunArtifacts = jest.mocked(useCompareRunArtifacts);

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseCompareRuns.mockReturnValue({
      runs,
      selectedRuns: runs,
      loaded: true,
      setRuns: jest.fn(),
      setSelectedRuns: jest.fn(),
    });
  });

  it('should keep loaded metrics visible and name the run whose task list failed', async () => {
    mockUseCompareRunArtifacts.mockReturnValue([
      {
        runs: [{ run: runs[0], artifacts: [] }],
        failedRunIds: ['run-b'],
        partialRunIds: [],
      },
      true,
      undefined,
      refresh,
    ]);

    render(<CompareRunMetricsSection />);

    expect(screen.getByText('scalar metrics')).toBeVisible();
    expect(screen.getByTestId('compare-run-artifacts-alert')).toHaveTextContent(
      'Metrics could not be loaded for Run B.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('should name every run when every task list failed', () => {
    mockUseCompareRunArtifacts.mockReturnValue([
      { runs: [], failedRunIds: ['run-a', 'run-b'], partialRunIds: [] },
      true,
      undefined,
      refresh,
    ]);

    render(<CompareRunMetricsSection />);

    expect(screen.getByText('scalar metrics')).toBeVisible();
    expect(screen.getByTestId('compare-run-artifacts-alert')).toHaveTextContent(
      'Metrics could not be loaded for Run A and Run B.',
    );
  });

  it('should name a run whose linked artifacts did not all load', () => {
    mockUseCompareRunArtifacts.mockReturnValue([
      {
        runs: [
          { run: runs[0], artifacts: [] },
          { run: runs[1], artifacts: [] },
        ],
        failedRunIds: [],
        partialRunIds: ['run-a'],
      },
      true,
      undefined,
      refresh,
    ]);

    render(<CompareRunMetricsSection />);

    expect(screen.getByText('scalar metrics')).toBeVisible();
    expect(screen.getByTestId('compare-run-artifacts-alert')).toHaveTextContent(
      'Some artifacts could not be loaded for Run A.',
    );
  });
});
