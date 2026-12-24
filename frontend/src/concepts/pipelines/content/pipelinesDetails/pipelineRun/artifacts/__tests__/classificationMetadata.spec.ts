import { confidenceMetricsValue } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/classificationMetadata';

describe('confidenceMetricsValue', () => {
  const point = { confidenceThreshold: 0.5, falsePositiveRate: 0.1, recall: 0.9 };

  it('should accept a list of confidence metrics', () => {
    expect(confidenceMetricsValue([point])).toEqual([point]);
    expect(confidenceMetricsValue({ list: [point] })).toEqual([point]);
  });

  it('should reject an empty list', () => {
    expect(confidenceMetricsValue([])).toBeUndefined();
    expect(confidenceMetricsValue({ list: [] })).toBeUndefined();
  });

  it('should reject a list that contains a non-metric', () => {
    expect(confidenceMetricsValue([point, { confidenceThreshold: 1 }])).toBeUndefined();
  });
});
