import { mockOciConnectionType } from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import {
  ModelLocationType,
  type ModelLocationData,
} from '@odh-dashboard/model-serving/shared/types/form-data';
import { MetadataAnnotation } from '@odh-dashboard/k8s-core';
import type { LLMdDeployment } from '../../types';
import { mockLLMInferenceServiceK8sResource } from '../../__mocks__/mockLLMInferenceServiceK8sResource';
import { prepareLLMdDeployment } from '../prepareDeployment';

const registry = 'registry.example.com:5000';
const originalUri = 'oci://registry.example.com:5000/models/model:v1';
const ociLocation: ModelLocationData = {
  type: ModelLocationType.NEW,
  connectionTypeObject: mockOciConnectionType(),
  fieldValues: { OCI_HOST: registry, '.dockerconfigjson': 'fixture' },
  additionalFields: { modelUri: originalUri },
};

describe('prepareLLMdDeployment', () => {
  it.each([
    { uri: 'oci://registry.example.com:5000/models/model:v2', expected: undefined },
    { uri: originalUri, expected: undefined },
    { uri: 'oci://other-registry.example.com:5000/models/model:v2', expected: {} },
    { uri: 'oci://registry.example.com:5001/models/model:v2', expected: {} },
    { uri: 'hf://org/model', expected: {} },
    {
      uri: 'oci://registry.example.com:5000/models/model:v2',
      secret: 'new-connection',
      expected: { connectionName: 'new-connection' },
    },
  ])(
    'should select the connection for an OCI YAML edit to $uri ($expected)',
    ({ uri, secret, expected }) => {
      const modelAtEntry = mockLLMInferenceServiceK8sResource({
        modelUri: originalUri,
        baseRefs: [{ name: 'first-preset' }],
      });
      const model = mockLLMInferenceServiceK8sResource({
        modelUri: uri,
        baseRefs: [{ name: 'second-preset' }],
        secretName: secret,
      });

      expect(
        prepareLLMdDeployment({
          model,
          yamlSource: { modelAtEntry },
          formLocation: ociLocation,
          saveConnection: false,
        }),
      ).toEqual(expected);
      expect(model.spec.model?.uri).toBe(uri);
    },
  );

  it('should let a changed preset supply the location when the URI is empty', () => {
    const modelAtEntry = mockLLMInferenceServiceK8sResource({
      modelUri: '',
      baseRefs: [{ name: 'first-preset' }],
    });
    const model = mockLLMInferenceServiceK8sResource({
      modelUri: '',
      baseRefs: [{ name: 'shared-model-config' }],
    });

    expect(prepareLLMdDeployment({ model, yamlSource: { modelAtEntry } })).toEqual({});
    expect(
      prepareLLMdDeployment({ model: modelAtEntry, yamlSource: { modelAtEntry } }),
    ).toBeUndefined();
  });

  it('should reject YAML without a model source even when the form contains credentials', () => {
    const model = mockLLMInferenceServiceK8sResource({ modelUri: '' });
    model.spec.template = { imagePullSecrets: [{ name: 'runtime-registry' }] };

    expect(() =>
      prepareLLMdDeployment({ model, yamlSource: {}, formLocation: ociLocation }),
    ).toThrow('Provide a model URI, a connection, or a configuration reference');
  });

  it('should allow the form to create an unnamed connection when the generated URI is empty', () => {
    const model = mockLLMInferenceServiceK8sResource({ modelUri: '' });
    const formLocation: ModelLocationData = {
      type: ModelLocationType.NEW,
      fieldValues: { AWS_S3_BUCKET: 'models' },
      additionalFields: { modelPath: 'weights' },
    };

    expect(prepareLLMdDeployment({ model, formLocation })).toBeUndefined();
  });

  it('should use an explicit YAML replacement connection over the form connection', () => {
    const modelAtEntry = mockLLMInferenceServiceK8sResource({ secretName: 'form-connection' });
    const model = mockLLMInferenceServiceK8sResource({ secretName: 'yaml-connection' });

    expect(
      prepareLLMdDeployment({
        model,
        yamlSource: { modelAtEntry },
        formConnectionName: 'form-connection',
      }),
    ).toEqual({ connectionName: 'yaml-connection' });
  });

  it.each([undefined, 'pvc://models/old-weights'])(
    'should submit a direct PVC with no connection when previous URI=%s',
    (previousUri) => {
      const model = mockLLMInferenceServiceK8sResource({
        modelUri: 'pvc://models/new-weights',
        secretName: 'stale-connection',
      });
      const existingDeployment: LLMdDeployment | undefined = previousUri
        ? {
            modelServingPlatformId: 'llmd-serving',
            model: mockLLMInferenceServiceK8sResource({ modelUri: previousUri }),
          }
        : undefined;

      expect(
        prepareLLMdDeployment({
          model,
          existingDeployment,
          formConnectionName: 'stale-connection',
        }),
      ).toEqual({});
    },
  );

  it.each(['s3://old-bucket/models', 'https://example.com/model', 'pvc://models/weights'])(
    'should reject direct PVC transitions from %s in Form and YAML',
    (previousUri) => {
      const modelAtEntry = mockLLMInferenceServiceK8sResource({
        modelUri: previousUri,
        secretName: 'old-connection',
      });
      const existingDeployment: LLMdDeployment = {
        modelServingPlatformId: 'llmd-serving',
        model: modelAtEntry,
      };
      const model = mockLLMInferenceServiceK8sResource({ modelUri: 'pvc://models/weights' });

      for (const yamlSource of [undefined, { modelAtEntry }]) {
        expect(() => prepareLLMdDeployment({ model, existingDeployment, yamlSource })).toThrow(
          'cannot be saved with a direct PVC location',
        );
      }
    },
  );

  it.each(['s3://old-bucket/models', 'https://example.com/model'])(
    'should reject removing an existing connection with URI %s in YAML before a direct save',
    (previousUri) => {
      const modelAtEntry = mockLLMInferenceServiceK8sResource({
        modelUri: previousUri,
        secretName: 'old-connection',
      });
      const existingDeployment: LLMdDeployment = {
        modelServingPlatformId: 'llmd-serving',
        model: modelAtEntry,
      };
      const model = mockLLMInferenceServiceK8sResource({ modelUri: 'hf://org/model' });

      expect(() =>
        prepareLLMdDeployment({
          model,
          existingDeployment,
          yamlSource: { modelAtEntry },
          formConnectionName: 'old-connection',
        }),
      ).toThrow('cannot be saved with a direct model URI');

      const inheritedModel = { ...model, spec: { baseRefs: [{ name: 'shared-model-config' }] } };
      expect(
        prepareLLMdDeployment({
          model: inheritedModel,
          existingDeployment,
          yamlSource: { modelAtEntry },
          formConnectionName: 'old-connection',
        }),
      ).toEqual({});
    },
  );

  it('should preserve a direct form URI without adopting a runtime image pull Secret', () => {
    const model = mockLLMInferenceServiceK8sResource({ modelUri: 'hf://org/model' });
    model.spec.template = { imagePullSecrets: [{ name: 'runtime-registry' }] };
    expect(
      prepareLLMdDeployment({
        model,
        formLocation: {
          type: ModelLocationType.NEW,
          fieldValues: { URI: 'hf://org/model' },
          additionalFields: {},
        },
      }),
    ).toEqual({});
    expect(model.metadata.annotations?.[MetadataAnnotation.ConnectionName]).toBeUndefined();
    expect(model.spec.template.imagePullSecrets).toEqual([{ name: 'runtime-registry' }]);
  });
});
