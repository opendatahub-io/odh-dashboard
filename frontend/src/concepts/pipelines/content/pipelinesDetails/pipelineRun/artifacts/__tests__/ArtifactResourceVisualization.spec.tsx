/* eslint-disable camelcase */
import * as React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';
import {
  ArtifactResourceVisualization,
  hasArtifactResourceVisualization,
} from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/ArtifactResourceVisualization';

jest.mock(
  '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/ArtifactResourceDocument',
  () => ({
    ArtifactResourceDocument: () => null,
  }),
);

jest.mock('#~/concepts/pipelines/content/artifacts/charts/confusionMatrix/ConfusionMatrix', () => ({
  __esModule: true,
  default: () => <div>confusion chart</div>,
}));

describe('ArtifactResourceVisualization', () => {
  it('falls back to raw metadata when a confusion matrix entry is null', () => {
    render(
      <ArtifactResourceVisualization
        artifact={{
          artifact_id: 'cm',
          name: 'classification_metrics',
          type: PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
          metadata: {
            confusionMatrix: { annotationSpecs: [null], rows: [{ row: [1] }] },
          },
        }}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Confusion matrix metrics' })).toBeVisible();
    expect(document.querySelector('.pf-v6-c-code-editor')).toBeInTheDocument();
    expect(screen.queryByText('confusion chart')).not.toBeInTheDocument();
  });

  it('does not open a visualization for sliced classification metrics', () => {
    expect(
      hasArtifactResourceVisualization({
        artifact_id: 'slices',
        name: 'slices',
        type: PipelineArtifactTypeKF.SLICED_CLASSIFICATION_METRIC,
        metadata: { evaluationSlices: [{ slice: 'age' }] },
      }),
    ).toBe(false);
  });
});
