import type { MaaSModelRefSummary } from '~/app/types/subscriptions';
import { hasInternalModelKind, isInternalModel } from '~/app/utilities/subscriptions';

const modelOfKind = (kind: string): MaaSModelRefSummary => ({
  name: 'test-model',
  namespace: 'models',
  modelRef: { kind, name: 'test-model' },
});

describe('isInternalModel', () => {
  it.each([
    ['LLMInferenceService', true],
    ['', true],
    ['ExternalModel', false],
    ['InferenceService', false],
  ])('should tell for the kind "%s" whether the model counts as internal: %s', (kind, expected) => {
    expect(isInternalModel(modelOfKind(kind))).toBe(expected);
  });
});

describe('hasInternalModelKind', () => {
  it.each([
    ['an external and an internal model', ['ExternalModel', 'LLMInferenceService'], true],
    ['an external model and one of unknown kind', ['ExternalModel', ''], true],
    ['only external models', ['ExternalModel', 'ExternalModel'], false],
    ['no models', [], false],
  ])('should check %s', (_name, kinds, expected) => {
    expect(hasInternalModelKind(kinds.map(modelOfKind))).toBe(expected);
  });
});
