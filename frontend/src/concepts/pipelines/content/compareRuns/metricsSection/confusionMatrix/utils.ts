import { ConfusionMatrixInput } from '#~/concepts/pipelines/content/artifacts/charts/confusionMatrix/types';

const isNamedAnnotation = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  'displayName' in value &&
  typeof value.displayName === 'string' &&
  value.displayName.length > 0;

const isNumericMatrixRow = (value: unknown): value is { row: unknown[] } =>
  typeof value === 'object' &&
  value !== null &&
  'row' in value &&
  Array.isArray(value.row) &&
  value.row.every((cell: unknown) => typeof cell === 'number');

export const isConfusionMatrix = (obj: unknown): obj is ConfusionMatrixInput => {
  if (
    typeof obj !== 'object' ||
    obj === null ||
    !('annotationSpecs' in obj) ||
    !('rows' in obj) ||
    !Array.isArray(obj.annotationSpecs) ||
    !Array.isArray(obj.rows) ||
    obj.annotationSpecs.length === 0 ||
    obj.rows.length !== obj.annotationSpecs.length
  ) {
    return false;
  }
  const width = obj.annotationSpecs.length;
  return (
    obj.annotationSpecs.every(isNamedAnnotation) &&
    obj.rows.every((row) => isNumericMatrixRow(row) && row.row.length === width)
  );
};
