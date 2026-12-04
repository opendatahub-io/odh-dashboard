import { isConfusionMatrix } from '#~/concepts/pipelines/content/compareRuns/metricsSection/confusionMatrix/utils';

describe('isConfusionMatrix', () => {
  it('accepts a matrix with named annotations and numeric rows', () => {
    expect(
      isConfusionMatrix({
        annotationSpecs: [{ displayName: 'cat' }],
        rows: [{ row: [1] }],
      }),
    ).toBe(true);
  });

  it('rejects null annotation or row entries without throwing', () => {
    expect(
      isConfusionMatrix({
        annotationSpecs: [null],
        rows: [{ row: [1] }],
      }),
    ).toBe(false);
    expect(
      isConfusionMatrix({
        annotationSpecs: [{ displayName: 'cat' }],
        rows: [null],
      }),
    ).toBe(false);
  });
});
