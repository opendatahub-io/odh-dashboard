/* eslint-disable camelcase -- ArtifactKF fields */
import { ArtifactKF, PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';
import {
  combineMetricArtifacts,
  scalarMetricRows,
} from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/metricArtifacts';

const metric = (name: string, value: number): ArtifactKF => ({
  artifact_id: `${name}-id`,
  name,
  type: PipelineArtifactTypeKF.METRIC,
  number_value: value,
  metadata: {
    _kfp_schema_version: '0.0.1',
    [name]: value,
  },
});

describe('combineMetricArtifacts', () => {
  it('should keep each metric name once when a task logs several scalars', () => {
    const combined = combineMetricArtifacts([
      metric('accuracy', 0.91),
      metric('loss', 0.08999999999999997),
    ]);

    expect(combined).toBeDefined();
    expect(
      scalarMetricRows(combined ?? metric('accuracy', 0)).map((row) => [row.name, row.value]),
    ).toEqual([
      ['accuracy', '0.91'],
      ['loss', '0.09'],
    ]);
  });

  it('should merge scalars that are stored only in metadata', () => {
    const combined = combineMetricArtifacts([
      {
        artifact_id: 'accuracy-id',
        name: 'accuracy',
        type: PipelineArtifactTypeKF.METRIC,
        metadata: { accuracy: 0.9 },
      },
      {
        artifact_id: 'loss-id',
        name: 'loss',
        type: PipelineArtifactTypeKF.METRIC,
        metadata: { loss: 0.2 },
      },
    ]);

    expect(
      scalarMetricRows(combined ?? metric('accuracy', 0)).map((row) => [row.name, row.value]),
    ).toEqual([
      ['accuracy', '0.9'],
      ['loss', '0.2'],
    ]);
  });

  it('should not repeat a single metric that is stored as both a name and a number', () => {
    expect(scalarMetricRows(metric('accuracy', 0.91)).map((row) => row.name)).toEqual(['accuracy']);
  });
});
