import { ModelLocationType } from '@odh-dashboard/model-serving/shared/types/form-data';
import { mockLLMInferenceServiceK8sResource } from '../../__mocks__/mockLLMInferenceServiceK8sResource';
import type { LLMdDeployment } from '../../types';
import { validateExtraction } from '../validateExtraction';

const deployment = (
  options: {
    modelUri?: string;
    secretName?: string;
    connectionPath?: string;
    imagePullSecrets?: { name: string }[];
    modelLocation?: LLMdDeployment['modelLocation'];
  } = {},
): LLMdDeployment => {
  const model = mockLLMInferenceServiceK8sResource({
    modelUri: options.modelUri,
    secretName: options.secretName,
    additionalAnnotations: options.connectionPath
      ? { 'opendatahub.io/connection-path': options.connectionPath }
      : undefined,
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
    ...(options.modelLocation ? { modelLocation: options.modelLocation } : {}),
  };
};

describe('validateExtraction', () => {
  it('should report an unreadable model location', () => {
    expect(validateExtraction(deployment({ modelUri: '' }))).toStrictEqual([
      'No connection could be resolved for this deployment.',
    ]);
  });

  it('should accept a direct model URI', () => {
    expect(validateExtraction(deployment({ modelUri: 'https://test.io/model' }))).toStrictEqual([]);
  });

  it('should accept an S3 connection path even when the backend has not filled the model URI', () => {
    expect(
      validateExtraction(deployment({ modelUri: '', connectionPath: 'path/to/model' })),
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

  it('should accept extension-managed NIM state', () => {
    expect(
      validateExtraction(
        deployment({
          modelUri: '',
          modelLocation: {
            form: { type: ModelLocationType.NIM, fieldValues: {}, additionalFields: {} },
            entryIdentity: 'nim',
          },
        }),
      ),
    ).toStrictEqual([]);
  });

  it('should report multiple main-container templates separately', () => {
    const result = deployment({ modelUri: 'https://test.io/model' });
    result.model.spec.template?.containers?.push({ name: 'other' });

    expect(validateExtraction(result)).toStrictEqual([
      'Multiple containers (2) are configured. The wizard form only supports a single main container.',
    ]);
  });
});
