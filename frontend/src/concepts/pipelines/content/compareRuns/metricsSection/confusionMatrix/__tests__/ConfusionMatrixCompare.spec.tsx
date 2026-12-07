/* eslint-disable camelcase -- KFP v2beta1 field names */
import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { PipelineArtifactTypeKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { CompareRunArtifacts } from '#~/concepts/pipelines/content/compareRuns/metricsSection/types';
import ConfusionMatrixCompare from '#~/concepts/pipelines/content/compareRuns/metricsSection/confusionMatrix/ConfusionMatrixCompare';

jest.mock('#~/concepts/pipelines/content/artifacts/charts/confusionMatrix/ConfusionMatrix', () => ({
  __esModule: true,
  default: () => <div>confusion chart</div>,
}));

const run = { run_id: 'run-a', display_name: 'Run A' } as PipelineRunKF;

const matrixArtifacts = (confusionMatrix: unknown): CompareRunArtifacts[] => [
  {
    run,
    artifacts: [
      {
        id: 'run-a:task:classification_metrics:matrix-id',
        run,
        taskName: 'eval',
        artifactKey: 'classification_metrics',
        artifact: {
          artifact_id: 'matrix-id',
          name: 'classification_metrics',
          type: PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
          metadata: { confusionMatrix },
        },
      },
    ],
  },
];

describe('ConfusionMatrixCompare', () => {
  it('should render a JSON-string matrix with numeric-string cells', () => {
    render(
      <ConfusionMatrixCompare
        isLoaded
        isEmpty={false}
        runArtifacts={matrixArtifacts(
          JSON.stringify({
            annotationSpecs: [{ displayName: '0' }],
            rows: [{ row: ['1'] }],
          }),
        )}
      />,
    );

    expect(screen.getByText('confusion chart')).toBeVisible();
    expect(
      screen.queryByTestId('compare-runs-confusion-matrix-no-data-state'),
    ).not.toBeInTheDocument();
  });
});
