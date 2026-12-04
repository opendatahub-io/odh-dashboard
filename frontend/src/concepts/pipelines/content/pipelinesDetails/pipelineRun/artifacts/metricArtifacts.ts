import { ArtifactKF, ArtifactType, PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';

export type ScalarMetricRow = {
  name: string;
  value: string;
};

const CHART_METADATA_KEYS = new Set(['confusionMatrix', 'confidenceMetrics']);

/** A Metric artifact's name is the key of its scalar value. */
export const combineMetricArtifacts = (artifacts: ArtifactKF[]): ArtifactKF | undefined => {
  if (artifacts.length === 0) {
    return undefined;
  }
  const first = artifacts[0];
  if (artifacts.length === 1) {
    return first;
  }

  const metadata: Record<string, unknown> = {};
  artifacts.forEach((artifact) => {
    Object.assign(metadata, artifact.metadata);
  });
  artifacts.forEach((artifact) => {
    if (artifact.name && typeof artifact.number_value === 'number') {
      metadata[artifact.name] = artifact.number_value;
    }
  });

  return {
    ...first,
    // eslint-disable-next-line camelcase -- ArtifactKF field
    number_value: undefined,
    metadata,
  };
};

export const formatMetricValue = (value: number): string =>
  new Intl.NumberFormat('en', { maximumFractionDigits: 6, useGrouping: false }).format(value);

export const scalarMetricRows = (artifact: ArtifactKF): ScalarMetricRow[] => {
  const rows = Object.entries(artifact.metadata ?? {}).flatMap(([name, value]) => {
    if (name.startsWith('_kfp_') || CHART_METADATA_KEYS.has(name)) {
      return [];
    }
    if (typeof value === 'number') {
      return [{ name, value: formatMetricValue(value) }];
    }
    if (typeof value === 'string' || typeof value === 'boolean') {
      return [{ name, value: String(value) }];
    }
    return [];
  });

  if (typeof artifact.number_value === 'number') {
    const name = artifact.name || 'value';
    if (!rows.some((row) => row.name === name)) {
      rows.unshift({ name, value: formatMetricValue(artifact.number_value) });
    }
  }

  return rows;
};

export const isDocumentArtifact = (type?: string, schemaTitle?: string): boolean =>
  type === PipelineArtifactTypeKF.HTML ||
  type === PipelineArtifactTypeKF.MARKDOWN ||
  schemaTitle === ArtifactType.HTML ||
  schemaTitle === ArtifactType.MARKDOWN;
