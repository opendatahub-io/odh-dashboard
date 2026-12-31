import { PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';
import { CompareArtifact, CompareRunArtifacts } from './types';
import { MetricsType } from './const';

const matchesMetricsType = (artifact: CompareArtifact, metricsType: MetricsType): boolean => {
  const { type } = artifact.artifact;
  const metadata = artifact.artifact.metadata ?? {};
  switch (metricsType) {
    case MetricsType.SCALAR_METRICS:
      return type === PipelineArtifactTypeKF.METRIC;
    case MetricsType.CONFUSION_MATRIX:
      return (
        type === PipelineArtifactTypeKF.CLASSIFICATION_METRIC && metadata.confusionMatrix != null
      );
    case MetricsType.ROC_CURVE:
      return (
        type === PipelineArtifactTypeKF.CLASSIFICATION_METRIC && metadata.confidenceMetrics != null
      );
    case MetricsType.HTML:
      return type === PipelineArtifactTypeKF.HTML;
    case MetricsType.MARKDOWN:
      return type === PipelineArtifactTypeKF.MARKDOWN;
    default:
      return false;
  }
};

export const filterCompareArtifacts = (
  runs: CompareRunArtifacts[],
  metricsType: MetricsType,
): CompareRunArtifacts[] =>
  runs.flatMap((runArtifacts) => {
    const artifacts = runArtifacts.artifacts.filter((artifact) =>
      matchesMetricsType(artifact, metricsType),
    );
    return artifacts.length > 0 ? [{ run: runArtifacts.run, artifacts }] : [];
  });

export const getCompareArtifactId = (artifact: CompareArtifact): string => artifact.id;

export const getCompareArtifactLabel = (artifact: CompareArtifact): string =>
  `${artifact.taskName} > ${artifact.artifactKey}`;

export const flattenCompareArtifacts = (runs: CompareRunArtifacts[]): CompareArtifact[] =>
  runs.flatMap((runArtifacts) => runArtifacts.artifacts);
