import { mockConnectionTypeConfigMapObj } from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import { ModelLocationType } from '@odh-dashboard/model-serving/shared/types/form-data';
import { mockLLMInferenceServiceK8sResource } from '../../__mocks__/mockLLMInferenceServiceK8sResource';
import {
  applyDefaultScheduler,
  applyK8sNameAndNamespace,
  applyModelLocation,
  extractModelLocationData,
} from '../model';

const s3ConnectionType = mockConnectionTypeConfigMapObj({ name: 's3', fields: [] });
const ociConnectionType = mockConnectionTypeConfigMapObj({ name: 'oci-v1', fields: [] });
const uriConnectionType = mockConnectionTypeConfigMapObj({ name: 'uri-v1', fields: [] });

const modelWithStaleLocation = () => {
  const model = mockLLMInferenceServiceK8sResource({
    modelUri: 'oci://old-host/model:old',
    secretName: 'old-connection',
    additionalAnnotations: { 'opendatahub.io/connection-path': 'old/path' },
  });
  return model;
};

describe('applyModelLocation', () => {
  it('should normalize an existing S3 location and remove stale OCI fields', () => {
    const result = applyModelLocation(modelWithStaleLocation(), {
      type: ModelLocationType.EXISTING,
      connectionTypeObject: s3ConnectionType,
      connection: 'existing-s3',
      fieldValues: {},
      additionalFields: { modelPath: 's3/path' },
    });

    expect(result.metadata.annotations).toMatchObject({
      'opendatahub.io/connections': 'existing-s3',
      'opendatahub.io/connection-path': 's3/path',
    });
    expect(result.spec.model.uri).toBe('');
  });

  it('should normalize an existing OCI location and remove a stale S3 path', () => {
    const result = applyModelLocation(modelWithStaleLocation(), {
      type: ModelLocationType.EXISTING,
      connectionTypeObject: ociConnectionType,
      connection: 'existing-oci',
      fieldValues: {},
      additionalFields: { modelUri: 'oci://new-host/model:new' },
    });

    expect(result.metadata.annotations).toMatchObject({
      'opendatahub.io/connections': 'existing-oci',
    });
    expect(result.metadata.annotations).not.toHaveProperty('opendatahub.io/connection-path');
    expect(result.spec.model.uri).toBe('oci://new-host/model:new');
  });

  it('should apply a saved new URI connection', () => {
    const result = applyModelLocation(
      modelWithStaleLocation(),
      {
        type: ModelLocationType.NEW,
        connectionTypeObject: uriConnectionType,
        connection: 'typed-connection',
        fieldValues: { URI: 'https://new-host/model' },
        additionalFields: {},
      },
      undefined,
      { saveConnection: true, nameDesc: undefined },
    );

    expect(result.metadata.annotations).toMatchObject({
      'opendatahub.io/connections': 'typed-connection',
    });
    expect(result.spec.model.uri).toBe('https://new-host/model');
  });

  it('should put the reserved generated name on an unsaved connection', () => {
    const result = applyModelLocation(
      modelWithStaleLocation(),
      {
        type: ModelLocationType.NEW,
        connectionTypeObject: uriConnectionType,
        connection: 'typed-connection',
        fieldValues: { URI: 'https://new-host/model' },
        additionalFields: {},
      },
      undefined,
      {
        saveConnection: false,
        generatedConnectionName: 'secret-abc123',
        nameDesc: undefined,
      },
    );

    expect(result.metadata.annotations).toMatchObject({
      'opendatahub.io/connections': 'secret-abc123',
    });
    expect(result.spec.model.uri).toBe('https://new-host/model');
  });

  it('should prefer an existing generated connection name when editing a hidden connection', () => {
    const result = applyModelLocation(
      modelWithStaleLocation(),
      {
        type: ModelLocationType.NEW,
        connectionTypeObject: uriConnectionType,
        connection: 'secret-abc123',
        fieldValues: { URI: 'https://new-host/model' },
        additionalFields: {},
      },
      undefined,
      {
        saveConnection: false,
        generatedConnectionName: 'secret-def456',
        nameDesc: undefined,
      },
    );

    expect(result.metadata.annotations).toMatchObject({
      'opendatahub.io/connections': 'secret-abc123',
    });
  });

  it('should replace a stale URI with the selected PVC location', () => {
    const result = applyModelLocation(modelWithStaleLocation(), {
      type: ModelLocationType.PVC,
      fieldValues: { URI: 'pvc://test-pvc/model' },
      additionalFields: { pvcConnection: 'test-pvc' },
    });

    expect(result.metadata.annotations).not.toHaveProperty('opendatahub.io/connections');
    expect(result.metadata.annotations).not.toHaveProperty('opendatahub.io/connection-path');
    expect(result.spec.model.uri).toBe('pvc://test-pvc/model');
  });

  it('should omit the connection annotation during a dry run', () => {
    const result = applyModelLocation(
      modelWithStaleLocation(),
      {
        type: ModelLocationType.EXISTING,
        connectionTypeObject: s3ConnectionType,
        connection: 'existing-s3',
        fieldValues: {},
        additionalFields: { modelPath: 's3/path' },
      },
      undefined,
      undefined,
      true,
    );

    expect(result.metadata.annotations).not.toHaveProperty('opendatahub.io/connections');
    expect(result.metadata.annotations).toMatchObject({
      'opendatahub.io/connection-path': 's3/path',
    });
  });

  it('should leave extension-managed NIM model fields untouched', () => {
    const model = modelWithStaleLocation();
    const result = applyModelLocation(model, {
      type: ModelLocationType.NIM,
      fieldValues: {},
      additionalFields: {},
    });

    expect(result.spec.model.uri).toBe(model.spec.model.uri);
  });
});

describe('extractModelLocationData', () => {
  it('should extract an existing S3 path when the backend has not filled the model URI', () => {
    const model = mockLLMInferenceServiceK8sResource({
      modelUri: '',
      secretName: 'existing-s3',
      additionalAnnotations: { 'opendatahub.io/connection-path': 's3/path' },
    });

    expect(extractModelLocationData({ model })).toStrictEqual({
      type: ModelLocationType.EXISTING,
      connection: 'existing-s3',
      fieldValues: {},
      additionalFields: { modelPath: 's3/path' },
    });
  });

  it('should extract an existing OCI model URI', () => {
    const model = mockLLMInferenceServiceK8sResource({
      modelUri: 'oci://test.io/model:latest',
      secretName: 'existing-oci',
    });

    expect(extractModelLocationData({ model })).toStrictEqual({
      type: ModelLocationType.EXISTING,
      connection: 'existing-oci',
      fieldValues: {},
      additionalFields: { modelUri: 'oci://test.io/model:latest' },
    });
  });

  it('should extract a direct URI as a new location', () => {
    const model = mockLLMInferenceServiceK8sResource({
      modelUri: 'https://test.io/model:latest',
    });

    expect(extractModelLocationData({ model })).toStrictEqual({
      type: ModelLocationType.NEW,
      fieldValues: { URI: 'https://test.io/model:latest' },
      additionalFields: { modelUri: 'https://test.io/model:latest' },
    });
  });

  it('should extract a PVC location', () => {
    const model = mockLLMInferenceServiceK8sResource({
      modelUri: 'pvc://test-pvc/path/to/model',
    });

    expect(extractModelLocationData({ model })).toStrictEqual({
      type: ModelLocationType.PVC,
      fieldValues: { URI: 'pvc://test-pvc/path/to/model' },
      additionalFields: { pvcConnection: 'test-pvc' },
    });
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
    expect(result.spec.model.name).toBe('existing');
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
    expect(result.spec.model.name).toBe('renamed');
  });

  it('should keep a served model name that was set apart from the resource name', () => {
    const service = mockLLMInferenceServiceK8sResource({
      name: 'from-yaml',
      modelName: 'facebook/opt-125m',
      isExistingResource: false,
    });

    const result = applyK8sNameAndNamespace(service, 'renamed', 'test-project');

    expect(result.metadata.name).toBe('renamed');
    expect(result.spec.model.name).toBe('facebook/opt-125m');
  });
});
