/* eslint-disable camelcase -- KFP v2beta1 field names */
import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { PipelineArtifactTypeKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { CompareRunArtifacts } from '#~/concepts/pipelines/content/compareRuns/metricsSection/types';
import RocCurveCompare from '#~/concepts/pipelines/content/compareRuns/metricsSection/roc/RocCurveCompare';

jest.mock('#~/concepts/pipelines/content/artifacts/charts/ROCCurve', () => ({
  __esModule: true,
  default: () => <div>roc chart</div>,
}));

jest.mock('#~/concepts/pipelines/content/compareRuns/metricsSection/roc/RocCurveTable', () => ({
  __esModule: true,
  default: () => <div>roc table</div>,
}));

const run = { run_id: 'run-a', display_name: 'Run A' } as PipelineRunKF;

const rocArtifacts = (confidenceMetrics: unknown): CompareRunArtifacts[] => [
  {
    run,
    artifacts: [
      {
        id: 'run-a:task:classification_metrics:roc-id',
        run,
        taskName: 'eval',
        artifactKey: 'classification_metrics',
        artifact: {
          artifact_id: 'roc-id',
          name: 'classification_metrics',
          type: PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
          metadata: { confidenceMetrics },
        },
      },
    ],
  },
];

const wrappedMetrics = {
  list: [{ confidenceThreshold: '0.5', falsePositiveRate: '0.1', recall: '0.9' }],
};

describe('RocCurveCompare', () => {
  it('should render a confidenceMetrics object that wraps the list', () => {
    render(
      <RocCurveCompare isLoaded isEmpty={false} runArtifacts={rocArtifacts(wrappedMetrics)} />,
    );

    expect(screen.getByText('roc chart')).toBeVisible();
    expect(screen.queryByTestId('compare-runs-roc-curve-no-data-state')).not.toBeInTheDocument();
  });

  it('should show the empty state when confidence metrics are an empty list', () => {
    const { rerender } = render(
      <RocCurveCompare isLoaded isEmpty={false} runArtifacts={rocArtifacts([])} />,
    );

    expect(screen.getByTestId('compare-runs-roc-curve-no-data-state')).toBeVisible();
    expect(screen.queryByText('roc chart')).not.toBeInTheDocument();

    rerender(
      <RocCurveCompare isLoaded isEmpty={false} runArtifacts={rocArtifacts({ list: [] })} />,
    );
    expect(screen.getByTestId('compare-runs-roc-curve-no-data-state')).toBeVisible();
  });

  it('should render confidence metrics encoded as a JSON string', () => {
    render(
      <RocCurveCompare
        isLoaded
        isEmpty={false}
        runArtifacts={rocArtifacts(JSON.stringify(wrappedMetrics.list))}
      />,
    );

    expect(screen.getByText('roc chart')).toBeVisible();
  });
});
