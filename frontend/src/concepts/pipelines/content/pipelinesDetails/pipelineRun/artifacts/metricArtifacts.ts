import { ArtifactKF, ArtifactType, PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';

export type ScalarMetricRow = {
  name: string;
  value: string;
  numericValue?: number;
};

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

const metricNumberFormat = new Intl.NumberFormat('en', {
  maximumFractionDigits: 6,
  useGrouping: false,
});

/** Six decimal places for ordinary values. A nonzero value that would display as 0 keeps its full form. */
export const formatMetricValue = (value: number): string => {
  if (!Number.isFinite(value)) {
    return String(value);
  }
  const formatted = metricNumberFormat.format(value);
  if (value !== 0 && Number(formatted) === 0) {
    return value.toString();
  }
  return formatted;
};

const scalarMetricRow = (name: string, value: unknown): ScalarMetricRow | undefined => {
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? { name, value: formatMetricValue(value), numericValue: value }
      : { name, value: formatMetricValue(value) };
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return { name, value: String(value) };
  }
  return undefined;
};

export const scalarMetricRows = (artifact: ArtifactKF): ScalarMetricRow[] => {
  const rows = Object.entries(artifact.metadata ?? {}).flatMap(([name, value]) => {
    if (name.startsWith('_kfp_') || (typeof value === 'object' && value !== null)) {
      return [];
    }
    const row = scalarMetricRow(name, value);
    return row ? [row] : [];
  });

  if (typeof artifact.number_value === 'number') {
    const name = artifact.name || 'value';
    if (!rows.some((row) => row.name === name)) {
      const row = scalarMetricRow(name, artifact.number_value);
      if (row) {
        rows.unshift(row);
      }
    }
  }

  return rows;
};

/** Numbers sort by magnitude, ahead of text. Text sorts within its own group. */
export const compareScalarMetricValues = (a: ScalarMetricRow, b: ScalarMetricRow): number => {
  if (typeof a.numericValue === 'number' && typeof b.numericValue === 'number') {
    return a.numericValue - b.numericValue;
  }
  if (typeof a.numericValue === 'number') {
    return -1;
  }
  if (typeof b.numericValue === 'number') {
    return 1;
  }
  return a.value.localeCompare(b.value);
};

export const isDocumentArtifact = (type?: string, schemaTitle?: string): boolean =>
  type === PipelineArtifactTypeKF.HTML ||
  type === PipelineArtifactTypeKF.MARKDOWN ||
  schemaTitle === ArtifactType.HTML ||
  schemaTitle === ArtifactType.MARKDOWN;
