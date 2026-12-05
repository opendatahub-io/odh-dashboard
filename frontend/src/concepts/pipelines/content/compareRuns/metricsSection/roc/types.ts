import { ROCCurveConfig } from '#~/concepts/pipelines/content/artifacts/charts/ROCCurve';
import { CompareArtifact } from '#~/concepts/pipelines/content/compareRuns/metricsSection/types';

export type ConfidenceMetric = {
  confidenceThreshold: number;
  falsePositiveRate: number;
  recall: number;
};

export type RocArtifactConfig = {
  artifact: CompareArtifact;
  config: ROCCurveConfig;
};
