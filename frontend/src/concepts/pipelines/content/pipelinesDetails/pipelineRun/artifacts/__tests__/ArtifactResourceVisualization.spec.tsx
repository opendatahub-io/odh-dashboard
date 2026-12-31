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

jest.mock('#~/concepts/pipelines/content/artifacts/charts/ROCCurve', () => ({
  __esModule: true,
  default: () => <div>roc chart</div>,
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

  it('should fall back to raw metadata when confidence metrics are empty', () => {
    render(
      <ArtifactResourceVisualization
        artifact={{
          artifact_id: 'roc',
          name: 'classification_metrics',
          type: PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
          metadata: { confidenceMetrics: { list: [] } },
        }}
      />,
    );

    expect(screen.getByRole('heading', { name: 'ROC curve' })).toBeVisible();
    expect(document.querySelector('.pf-v6-c-code-editor')).toBeInTheDocument();
    expect(screen.queryByText('roc chart')).not.toBeInTheDocument();
  });

  it('should render a confusion matrix and an ROC curve from the same artifact', () => {
    render(
      <ArtifactResourceVisualization
        artifact={{
          artifact_id: 'both',
          name: 'classification_metrics',
          type: PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
          metadata: {
            confusionMatrix: {
              annotationSpecs: [{ displayName: '0' }],
              rows: [{ row: [1] }],
            },
            confidenceMetrics: [{ confidenceThreshold: 1, falsePositiveRate: 0, recall: 1 }],
            evaluationDataset: 'validation',
          },
        }}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Confusion matrix metrics' })).toBeVisible();
    expect(screen.getByText('confusion chart')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'ROC curve' })).toBeVisible();
    expect(screen.getByText('roc chart')).toBeVisible();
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
