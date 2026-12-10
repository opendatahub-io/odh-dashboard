import { isDatasetSamplingValidationError } from '~/app/utilities/datasetSampling';

describe('isDatasetSamplingValidationError', () => {
  it.each([
    ['CSV_VALIDATION', true],
    ['CSV_SAMPLE_LIMIT', true],
    ['UNKNOWN', false],
    [undefined, false],
  ])('should classify error code %s independently of its message', (code, expected) => {
    const error = Object.assign(new Error('CSV validation error: changed wording'), { code });
    expect(isDatasetSamplingValidationError(error)).toBe(expected);
  });

  it('should leave missing errors retryable', () => {
    expect(isDatasetSamplingValidationError()).toBe(false);
    expect(isDatasetSamplingValidationError(null)).toBe(false);
  });
});
