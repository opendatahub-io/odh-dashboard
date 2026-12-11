import { MetadataAnnotation } from '@odh-dashboard/k8s-core';
import { ModelLocationType } from '@odh-dashboard/model-serving/shared/types/form-data';
import {
  mockConnectionTypeConfigMapObj,
  mockModelServingFields,
  mockOciConnectionType,
} from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';

import { mockLLMInferenceServiceK8sResource } from '../../__mocks__/mockLLMInferenceServiceK8sResource';
import {
  applyDefaultScheduler,
  applyK8sNameAndNamespace,
  applyModelLocation,
  extractCreateConnectionData,
  extractModelLocationData,
  getModelLocationConnectionName,
} from '../model';
import { validateExtraction } from '../validateExtraction';

describe('getModelLocationConnectionName', () => {
  it.each([
    [' annotated ', ' selected ', 'annotated'],
    [' ', ' selected ', 'selected'],
    [undefined, ' ', undefined],
  ])(
    'should resolve the connection for annotation %j and submission name %j',
    (annotation, selected, expected) => {
      const service = mockLLMInferenceServiceK8sResource({ secretName: annotation });
      service.spec.template = { imagePullSecrets: [{ name: 'image-pull-secret' }] };
      expect(getModelLocationConnectionName(service, selected)).toBe(expected);
    },
  );
});

describe('extractModelLocationData', () => {
  it.each([undefined, [], [{ name: ' ' }]])(
    'should report a missing source in extraction validation (baseRefs=%j)',
    (baseRefs) => {
      const model = mockLLMInferenceServiceK8sResource({});
      model.spec = { baseRefs, template: { imagePullSecrets: [{ name: 'runtime-registry' }] } };

      expect(extractModelLocationData({ model }).fieldValues).toEqual({});
      expect(validateExtraction({ model, modelServingPlatformId: 'llmd-serving' })).toEqual([
        'No model location could be read from this deployment.',
      ]);
    },
  );

  it.each(['hf://org/model', 'oci://registry.example.com/model:v1'])(
    'should preserve the unannotated %s URI and keep runtime credentials separate',
    (uri) => {
      const model = mockLLMInferenceServiceK8sResource({ modelUri: uri });
      const imagePullSecrets = [{ name: 'runtime-registry' }];
      model.spec.template = { ...model.spec.template, imagePullSecrets };

      const location = extractModelLocationData({ model });
      const result = applyModelLocation(model, location);

      expect(location).toMatchObject({ type: ModelLocationType.NEW, fieldValues: { URI: uri } });
      expect(location.connection).toBeUndefined();
      expect(result.spec.model?.uri).toBe(uri);
      expect(result.spec.template?.imagePullSecrets).toEqual(imagePullSecrets);
      expect(getModelLocationConnectionName(result)).toBeUndefined();
      expect(
        extractCreateConnectionData({ model, modelServingPlatformId: 'llmd-serving' }),
      ).toEqual({
        saveConnection: false,
      });
      expect(validateExtraction({ model, modelServingPlatformId: 'llmd-serving' })).toEqual([
        'A direct model URI without a connection can be edited in YAML.',
      ]);
    },
  );

  it('should extract a named connection when the model section is absent', () => {
    const model = mockLLMInferenceServiceK8sResource({ secretName: 'test-connection' });
    model.spec = {};

    expect(extractModelLocationData({ model })).toMatchObject({
      type: ModelLocationType.EXISTING,
      connection: 'test-connection',
    });
  });

  it.each(['hf://org/model', 's3://bucket/model', 'oci://registry.example.com/model:v1'])(
    'should extract the deployed URI for a connection regardless of the URI scheme: %s',
    (uri) => {
      const model = mockLLMInferenceServiceK8sResource({
        modelUri: uri,
        secretName: 'secret-k6kilc',
      });

      expect(extractModelLocationData({ model })).toMatchObject({
        type: ModelLocationType.EXISTING,
        connection: 'secret-k6kilc',
        fieldValues: { URI: uri },
      });
    },
  );

  it('should extract the annotated S3 path before the controller resolves the URI', () => {
    const model = mockLLMInferenceServiceK8sResource({
      modelUri: '',
      secretName: 's3-connection',
      additionalAnnotations: { 'opendatahub.io/connection-path': 'models/weights' },
    });

    expect(extractModelLocationData({ model })).toMatchObject({
      connection: 's3-connection',
      additionalFields: { modelPath: 'models/weights' },
    });
  });

  it('should leave a model location inherited from a config in YAML', () => {
    const model = mockLLMInferenceServiceK8sResource({});
    delete model.spec.model;
    model.spec.baseRefs = [{ name: 'model-location-preset' }];
    model.spec.template = {
      ...model.spec.template,
      imagePullSecrets: [{ name: 'runtime-registry' }],
    };

    const location = extractModelLocationData({ model });
    expect(location.fieldValues.URI).toBeUndefined();
    expect(location.connection).toBeUndefined();
    expect(validateExtraction({ model, modelServingPlatformId: 'llmd-serving' })).toContain(
      'A model location inherited from a configuration can be edited in YAML.',
    );
  });
});

describe('applyDefaultScheduler', () => {
  it('should preserve a configured scheduler when llm-d is selected', () => {
    const scheduler = {
      config: {
        ref: {
          name: 'llm-scheduler-config',
          key: 'default-scheduler',
        },
      },
      template: {
        containers: [{ name: 'main', args: ['--grpc-port', '9002'] }],
      },
    };
    const service = mockLLMInferenceServiceK8sResource({ isLLMd: false });
    service.spec.router = { ...service.spec.router, scheduler };

    const result = applyDefaultScheduler(service, true);

    expect(result.spec.router?.scheduler).toEqual(scheduler);
  });

  it('should add an empty scheduler when llm-d is selected and none exists', () => {
    const service = mockLLMInferenceServiceK8sResource({ isLLMd: false });

    const result = applyDefaultScheduler(service, true);

    expect(result.spec.router?.scheduler).toEqual({});
  });

  it('should remove the scheduler when simple vLLM is selected', () => {
    const service = mockLLMInferenceServiceK8sResource({});

    const result = applyDefaultScheduler(service, false);

    expect(result.spec.router?.scheduler).toBeUndefined();
  });

  it('should remove the scheduler when no deployment method is selected', () => {
    const service = mockLLMInferenceServiceK8sResource({});

    const result = applyDefaultScheduler(service);

    expect(result.spec.router?.scheduler).toBeUndefined();
  });

  it('should not add a router when simple vLLM is selected', () => {
    const service = mockLLMInferenceServiceK8sResource({});
    delete service.spec.router;

    const result = applyDefaultScheduler(service, false);

    expect(result.spec.router).toBeUndefined();
  });
});

describe('applyK8sNameAndNamespace', () => {
  it('should keep the name and namespace of a resource that already exists', () => {
    const service = mockLLMInferenceServiceK8sResource({ name: 'existing', modelName: 'existing' });

    const result = applyK8sNameAndNamespace(service, 'renamed', 'other-project');

    expect(result.metadata.name).toBe('existing');
    expect(result.metadata.namespace).toBe('test-project');
    expect(result.spec.model?.name).toBe('existing');
  });

  it('should apply the name and namespace to a resource that does not exist yet', () => {
    const service = mockLLMInferenceServiceK8sResource({
      name: 'from-yaml',
      modelName: 'from-yaml',
      isExistingResource: false,
    });

    const result = applyK8sNameAndNamespace(service, 'renamed', 'other-project');

    expect(result.metadata.name).toBe('renamed');
    expect(result.metadata.namespace).toBe('other-project');
    // The served model name followed the resource name, so it follows the rename
    expect(result.spec.model?.name).toBe('renamed');
  });

  it('should keep a served model name that was set apart from the resource name', () => {
    const service = mockLLMInferenceServiceK8sResource({
      name: 'from-yaml',
      modelName: 'facebook/opt-125m',
      isExistingResource: false,
    });

    const result = applyK8sNameAndNamespace(service, 'renamed', 'test-project');

    expect(result.metadata.name).toBe('renamed');
    expect(result.spec.model?.name).toBe('facebook/opt-125m');
  });

  it('should rename a resource whose model is inherited from a config', () => {
    const service = mockLLMInferenceServiceK8sResource({
      name: 'from-yaml',
      isExistingResource: false,
    });
    service.spec = { baseRefs: [{ name: 'model-location-preset' }] };

    const result = applyK8sNameAndNamespace(service, 'renamed', 'other-project');

    expect(result.metadata.name).toBe('renamed');
    expect(result.metadata.namespace).toBe('other-project');
    expect(result.spec).toEqual({ baseRefs: [{ name: 'model-location-preset' }] });
  });
});

describe('applyModelLocation', () => {
  it.each(['hf://org/model', 'https://example.com/model', 'pvc://models/weights'])(
    'should include the entered URI in the resource: %s',
    (uri) => {
      const service = mockLLMInferenceServiceK8sResource({ modelUri: '' });
      const result = applyModelLocation(service, {
        type: uri.startsWith('pvc:') ? ModelLocationType.PVC : ModelLocationType.NEW,
        fieldValues: { URI: uri },
        additionalFields: {},
      });
      expect(result.spec.model?.uri).toBe(uri);
      expect(service.spec.model?.uri).toBe('');
    },
  );

  it('should clear the previous URI when the entered URI is cleared', () => {
    const service = mockLLMInferenceServiceK8sResource({ modelUri: 'hf://org/old-model' });
    const result = applyModelLocation(service, {
      type: ModelLocationType.NEW,
      fieldValues: { URI: '' },
      additionalFields: {},
    });
    expect(result.spec.model?.uri).toBe('');
  });

  it('should retain connection-based resolution when selecting an existing connection', () => {
    const service = mockLLMInferenceServiceK8sResource({ modelUri: '' });
    const result = applyModelLocation(
      service,
      {
        type: ModelLocationType.EXISTING,
        connection: 'existing-connection',
        fieldValues: {},
        additionalFields: {},
      },
      'existing-connection',
    );
    expect(result.metadata.annotations?.[MetadataAnnotation.ConnectionName]).toBe(
      'existing-connection',
    );
    expect(result.spec.model?.uri).toBe('');
  });

  it('should clear a direct URI when the new model connection only matches a runtime pull Secret', () => {
    const service = mockLLMInferenceServiceK8sResource({
      modelUri: 'https://example.com/old-model',
    });
    delete service.metadata.annotations?.[MetadataAnnotation.ConnectionName];
    service.spec.template = { imagePullSecrets: [{ name: 'new-connection' }] };
    const result = applyModelLocation(service, {
      type: ModelLocationType.EXISTING,
      connection: 'new-connection',
      fieldValues: {},
      additionalFields: {},
    });

    expect(result.spec.model?.uri).toBe('');
    expect(result.metadata.annotations?.[MetadataAnnotation.ConnectionName]).toBe('new-connection');
    expect(result.spec.template?.imagePullSecrets).toEqual([{ name: 'new-connection' }]);
  });

  it.each([false, true])('should apply a URI-compatible connection field (dryRun=%s)', (dryRun) => {
    const result = applyModelLocation(
      mockLLMInferenceServiceK8sResource({ modelUri: '' }),
      {
        type: ModelLocationType.NEW,
        connectionTypeObject: mockConnectionTypeConfigMapObj({
          fields: [{ type: 'uri', name: 'URI', envVar: 'URI', required: true, properties: {} }],
        }),
        fieldValues: { URI: '  hf://org/model  ' },
        additionalFields: {},
      },
      'new-connection',
      undefined,
      dryRun,
    );
    expect(result.spec.model?.uri).toBe('hf://org/model');
    expect(result.metadata.annotations?.[MetadataAnnotation.ConnectionName]).toBe(
      dryRun ? undefined : 'new-connection',
    );
  });

  it('should remove a stale connection reference when changing to a PVC', () => {
    const result = applyModelLocation(
      mockLLMInferenceServiceK8sResource({
        secretName: 'old-connection',
        additionalAnnotations: { 'opendatahub.io/connection-path': 'models/weights' },
      }),
      {
        type: ModelLocationType.PVC,
        fieldValues: { URI: 'pvc://models/weights' },
        additionalFields: {},
      },
      'old-connection',
    );
    expect(result.spec.model?.uri).toBe('pvc://models/weights');
    expect(result.metadata.annotations?.[MetadataAnnotation.ConnectionName]).toBeUndefined();
    expect(result.metadata.annotations?.['opendatahub.io/connection-path']).toBeUndefined();
  });

  it.each(['s3-connection', 'other-connection'])(
    'should preserve an unresolved S3 model path only for the original connection (%s)',
    (connection) => {
      const service = mockLLMInferenceServiceK8sResource({
        secretName: 's3-connection',
        additionalAnnotations: { 'opendatahub.io/connection-path': 'models/weights' },
      });
      const result = applyModelLocation(
        service,
        { type: ModelLocationType.EXISTING, connection, fieldValues: {}, additionalFields: {} },
        connection,
      );

      expect(result.metadata.annotations?.['opendatahub.io/connection-path']).toBe(
        connection === 's3-connection' ? 'models/weights' : undefined,
      );
    },
  );

  it('should retain the S3 path annotation and connection resolution', () => {
    const result = applyModelLocation(
      mockLLMInferenceServiceK8sResource({ modelUri: '' }),
      {
        type: ModelLocationType.EXISTING,
        connectionTypeObject: mockConnectionTypeConfigMapObj({ fields: mockModelServingFields }),
        fieldValues: {},
        additionalFields: { modelPath: 'models/weights' },
      },
      's3-connection',
    );
    expect(result.spec.model?.uri).toBe('');
    expect(result.metadata.annotations).toEqual(
      expect.objectContaining({
        [MetadataAnnotation.ConnectionName]: 's3-connection',
        'opendatahub.io/connection-path': 'models/weights',
      }),
    );
  });

  it('should let S3 admission resolve a mixed connection instead of using its URI field', () => {
    const service = mockLLMInferenceServiceK8sResource({
      modelUri: 'hf://org/old-model',
      secretName: 'old-connection',
    });
    const result = applyModelLocation(service, {
      type: ModelLocationType.NEW,
      connection: 'new-connection',
      connectionTypeObject: mockConnectionTypeConfigMapObj({
        fields: [
          ...mockModelServingFields,
          { type: 'uri', name: 'URI', envVar: 'URI', required: true, properties: {} },
        ],
      }),
      fieldValues: { URI: 'hf://org/other-model' },
      additionalFields: { modelPath: 'weights' },
    });
    expect(result.spec.model?.uri).toBe('');
    expect(result.metadata.annotations?.['opendatahub.io/connection-path']).toBe('weights');
  });

  it.each(['models/old', 'models/new', ''])(
    'should let admission resolve an edited S3 path %s',
    (modelPath) => {
      const deployedUri = 's3://bucket/models/old';
      const service = mockLLMInferenceServiceK8sResource({
        modelUri: deployedUri,
        secretName: 's3-connection',
        additionalAnnotations: { 'opendatahub.io/connection-path': 'models/old' },
      });
      const result = applyModelLocation(service, {
        type: ModelLocationType.EXISTING,
        connection: 's3-connection',
        connectionTypeObject: mockConnectionTypeConfigMapObj({ fields: mockModelServingFields }),
        fieldValues: {},
        additionalFields: { modelPath },
      });
      expect(result.spec.model?.uri).toBe(modelPath === 'models/old' ? deployedUri : '');
      expect(result.metadata.annotations?.['opendatahub.io/connection-path']).toBe(
        modelPath || undefined,
      );
    },
  );

  it('should preserve the OCI model URI field', () => {
    const result = applyModelLocation(mockLLMInferenceServiceK8sResource({ modelUri: '' }), {
      type: ModelLocationType.NEW,
      connectionTypeObject: mockOciConnectionType(),
      fieldValues: {},
      additionalFields: { modelUri: 'oci://registry.example.com/model:v1' },
    });
    expect(result.spec.model?.uri).toBe('oci://registry.example.com/model:v1');
  });
});
