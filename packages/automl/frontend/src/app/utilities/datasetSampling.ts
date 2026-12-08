export function isDatasetSamplingValidationError(error?: Error | null): boolean {
  const code = error && 'code' in error ? error.code : undefined;
  return code === 'CSV_VALIDATION' || code === 'CSV_SAMPLE_LIMIT';
}
