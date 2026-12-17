import { mockLLMInferenceServiceK8sResource } from '../../__mocks__/mockLLMInferenceServiceK8sResource';
import type { LLMdDeployment } from '../../types';
import { validateExtraction } from '../validateExtraction';

const deployment = (
  options: {
    modelUri?: string;
    secretName?: string;
    imagePullSecrets?: { name: string }[];
  } = {},
): LLMdDeployment => {
  const model = mockLLMInferenceServiceK8sResource({
    modelUri: options.modelUri,
    secretName: options.secretName,
  });
  if (options.imagePullSecrets) {
    model.spec.template = {
      ...model.spec.template,
      imagePullSecrets: options.imagePullSecrets,
    };
  }
  return {
    modelServingPlatformId: 'llmd-serving',
    model,
  };
};

describe('validateExtraction', () => {
  it('should report an unreadable model location', () => {
    expect(validateExtraction(deployment({ modelUri: '' }))).toStrictEqual([
      'No connection could be resolved for this deployment.',
    ]);
  });

  it('should report a direct model URI without a connection annotation as unreadable', () => {
    expect(validateExtraction(deployment({ modelUri: 'https://test.io/model' }))).toStrictEqual([
      'No connection could be resolved for this deployment.',
    ]);
  });

  it('should accept a PVC URI', () => {
    expect(
      validateExtraction(deployment({ modelUri: 'pvc://test-pvc/path/to/model' })),
    ).toStrictEqual([]);
  });

  it('should accept a connection annotation', () => {
    expect(
      validateExtraction(deployment({ modelUri: '', secretName: 'test-connection' })),
    ).toStrictEqual([]);
  });

  it('should accept an image pull secret', () => {
    expect(
      validateExtraction(
        deployment({ modelUri: '', imagePullSecrets: [{ name: 'test-pull-secret' }] }),
      ),
    ).toStrictEqual([]);
  });

  it('should report multiple main-container templates separately', () => {
    const result = deployment({ modelUri: 'https://test.io/model', secretName: 'test-connection' });
    result.model.spec.template?.containers?.push({ name: 'other' });

    expect(validateExtraction(result)).toStrictEqual([
      'Multiple containers (2) are configured. The wizard form only supports a single main container.',
    ]);
  });
});
