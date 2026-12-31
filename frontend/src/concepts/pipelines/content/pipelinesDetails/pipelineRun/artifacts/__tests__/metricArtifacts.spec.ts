/* eslint-disable camelcase -- ArtifactKF fields */
import { ArtifactKF, PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';
import {
  combineMetricArtifacts,
  compareScalarMetricValues,
  formatMetricValue,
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

  it('should keep a numeric metric whose name matches a chart field', () => {
    const combined = combineMetricArtifacts([
      metric('accuracy', 0.91),
      metric('confidenceMetrics', 0.5),
    ]);

    expect(scalarMetricRows(combined ?? metric('accuracy', 0)).map((row) => row.name)).toEqual([
      'accuracy',
      'confidenceMetrics',
    ]);
  });

  it('should omit a chart payload stored under a chart field name', () => {
    expect(
      scalarMetricRows({
        artifact_id: 'metrics-id',
        name: 'metrics',
        type: PipelineArtifactTypeKF.METRIC,
        metadata: {
          accuracy: 0.91,
          confidenceMetrics: [{ confidenceThreshold: 0.5, falsePositiveRate: 0.1, recall: 0.9 }],
        },
      }).map((row) => row.name),
    ).toEqual(['accuracy']);
  });
});

describe('formatMetricValue', () => {
  it('should keep ordinary metrics at six decimal places', () => {
    expect(formatMetricValue(0.91)).toBe('0.91');
    expect(formatMetricValue(0.08999999999999997)).toBe('0.09');
    expect(formatMetricValue(0)).toBe('0');
  });

  it('should keep small nonzero metrics visible', () => {
    expect(formatMetricValue(1e-7)).toBe('1e-7');
    expect(formatMetricValue(1e-8)).toBe('1e-8');
    expect(formatMetricValue(-1e-7)).toBe('-1e-7');
    expect(formatMetricValue(-1e-8)).toBe('-1e-8');
  });
});

describe('compareScalarMetricValues', () => {
  it('should sort numeric metrics by magnitude and other values as text', () => {
    const [ten] = scalarMetricRows({
      artifact_id: 'ten-id',
      name: 'count',
      type: PipelineArtifactTypeKF.METRIC,
      metadata: { count: 10 },
    });
    const [two] = scalarMetricRows({
      artifact_id: 'two-id',
      name: 'count',
      type: PipelineArtifactTypeKF.METRIC,
      metadata: { count: 2 },
    });
    const label = { name: 'note', value: 'beta' };
    const otherLabel = { name: 'note', value: 'alpha' };

    expect(compareScalarMetricValues(two, ten)).toBeLessThan(0);
    expect(compareScalarMetricValues(ten, two)).toBeGreaterThan(0);
    expect(compareScalarMetricValues(otherLabel, label)).toBeLessThan(0);
  });

  it('should sort numbers ahead of text so mixed values stay in one order', () => {
    const numeric = (value: number): { name: string; value: string; numericValue: number } => ({
      name: 'count',
      value: formatMetricValue(value),
      numericValue: value,
    });
    const text = { name: 'label', value: '15' };
    const sorted = [text, numeric(10), numeric(2)]
      .toSorted(compareScalarMetricValues)
      .map((row) => row.value);

    expect(sorted).toEqual(['2', '10', '15']);
    expect(compareScalarMetricValues(numeric(10), text)).toBeLessThan(0);
    expect(compareScalarMetricValues(text, numeric(2))).toBeGreaterThan(0);
  });
});
