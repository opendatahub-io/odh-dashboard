/* eslint-disable camelcase */
import {
  ArtifactKF,
  ListArtifactsResponseKF,
  PipelineArtifactTypeKF,
} from '#~/concepts/pipelines/kfTypes';

export const buildMockArtifactKF = (artifact: Partial<ArtifactKF> = {}): ArtifactKF => ({
  artifact_id: 'artifact-uuid-1',
  name: 'scalar metrics',
  type: PipelineArtifactTypeKF.METRIC,
  created_at: '2021-01-23T00:00:00Z',
  ...artifact,
});

export const mockedArtifactResources: ArtifactKF[] = [
  buildMockArtifactKF({
    number_value: 92,
    metadata: { accuracy: 92, _kfp_schema_version: '0.0.1' },
  }),
  buildMockArtifactKF({
    artifact_id: 'artifact-uuid-2',
    name: 'dataset',
    type: PipelineArtifactTypeKF.DATASET,
    uri: 's3://dataset-uri',
  }),
  buildMockArtifactKF({
    artifact_id: 'artifact-uuid-3',
    name: 'confidence metrics',
    type: PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
    metadata: { confidenceMetrics: { auc: 0.87 } },
  }),
  buildMockArtifactKF({
    artifact_id: 'artifact-uuid-4',
    name: 'confusion matrix',
    type: PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
    metadata: {
      confusionMatrix: [
        [15, 7],
        [11, 12],
      ],
    },
  }),
  buildMockArtifactKF({
    artifact_id: 'artifact-uuid-6',
    name: 'html metrics',
    type: PipelineArtifactTypeKF.HTML,
    uri: 's3://html-metrics-uri',
  }),
  buildMockArtifactKF({
    artifact_id: 'artifact-uuid-7',
    name: 'unnamed artifact',
    type: PipelineArtifactTypeKF.METRIC,
  }),
  buildMockArtifactKF({
    artifact_id: 'artifact-uuid-8',
    name: 'registered model metrics',
    type: PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
    metadata: {
      registeredModelName: 'model',
      registeredModelId: '1',
      modelVersionName: '1',
      modelVersionId: '1',
      modelRegistryName: 'model-registry',
    },
  }),
];

export const buildMockArtifactResourcesResponse = (
  artifacts: ArtifactKF[] = mockedArtifactResources,
  nextPageToken?: string,
): ListArtifactsResponseKF => ({
  artifacts,
  next_page_token: nextPageToken,
});
