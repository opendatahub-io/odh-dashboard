import { isConfidenceMetric } from '#~/concepts/pipelines/content/compareRuns/metricsSection/roc/utils';
import { ConfidenceMetric } from '#~/concepts/pipelines/content/compareRuns/metricsSection/roc/types';

const asRecord = (value: unknown): unknown => {
  if (typeof value !== 'string') {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

const finiteNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
};

const isMatrixRow = (value: unknown): value is { row?: unknown[] } =>
  typeof value === 'object' &&
  value !== null &&
  (!('row' in value) || value.row === undefined || Array.isArray(value.row));

const isConfusionMatrixRecord = (
  value: unknown,
): value is { rows?: { row?: unknown[] }[]; annotationSpecs?: unknown } =>
  typeof value === 'object' &&
  value !== null &&
  (!('rows' in value) ||
    value.rows === undefined ||
    (Array.isArray(value.rows) && value.rows.every(isMatrixRow)));

/** Parse a JSON-string matrix and coerce numeric-string cells before validation. */
export const confusionMatrixValue = (value: unknown): unknown => {
  const parsed = asRecord(value);
  if (!isConfusionMatrixRecord(parsed) || !parsed.rows) {
    return parsed;
  }
  return {
    ...parsed,
    rows: parsed.rows.map((row) => ({
      ...row,
      row: Array.isArray(row.row) ? row.row.map((cell) => finiteNumber(cell) ?? cell) : row.row,
    })),
  };
};

const isConfidenceMetricRecord = (
  value: unknown,
): value is {
  confidenceThreshold: unknown;
  falsePositiveRate: unknown;
  recall: unknown;
} =>
  typeof value === 'object' &&
  value !== null &&
  'confidenceThreshold' in value &&
  'falsePositiveRate' in value &&
  'recall' in value;

/**
 * Accept a bare array, `{ list: [...] }`, or a JSON string of either.
 * Numeric-string rates are coerced. An empty or partial list is not a curve.
 */
export const confidenceMetricsValue = (value: unknown): ConfidenceMetric[] | undefined => {
  const parsed = asRecord(value);
  let list: unknown[] | undefined;
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (
    parsed &&
    typeof parsed === 'object' &&
    'list' in parsed &&
    Array.isArray(parsed.list)
  ) {
    list = parsed.list;
  }
  if (!list || list.length === 0) {
    return undefined;
  }
  const metrics = list.flatMap((item) => {
    if (!isConfidenceMetricRecord(item)) {
      return [];
    }
    const metric = {
      confidenceThreshold: finiteNumber(item.confidenceThreshold),
      falsePositiveRate: finiteNumber(item.falsePositiveRate),
      recall: finiteNumber(item.recall),
    };
    if (
      metric.confidenceThreshold === undefined ||
      metric.falsePositiveRate === undefined ||
      metric.recall === undefined
    ) {
      return [];
    }
    const confidenceMetric: ConfidenceMetric = {
      confidenceThreshold: metric.confidenceThreshold,
      falsePositiveRate: metric.falsePositiveRate,
      recall: metric.recall,
    };
    return isConfidenceMetric(confidenceMetric) ? [confidenceMetric] : [];
  });
  return metrics.length === list.length ? metrics : undefined;
};
