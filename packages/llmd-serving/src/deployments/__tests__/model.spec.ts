import {
  MetadataAnnotation,
  S3ConnectionTypeKeys,
  type ConnectionTypeConfigMapObj,
} from '@odh-dashboard/k8s-core';
import { ModelLocationType } from '@odh-dashboard/model-serving/shared/types/form-data';
import { mockLLMInferenceServiceK8sResource } from '../../__mocks__/mockLLMInferenceServiceK8sResource';
import {
  applyDefaultScheduler,
  applyK8sNameAndNamespace,
  applyModelLocation,
  extractModelLocationData,
} from '../model';

const uriConnectionType = {
  apiVersion: 'v1',
  kind: 'ConfigMap',
  metadata: {
    name: 'uri-v1',
    namespace: 'test-project',
    labels: { 'opendatahub.io/connection-type': 'true' },
    annotations: {},
  },
  data: {
    fields: [{ envVar: 'URI', name: 'URI', type: 'uri', required: true, properties: {} }],
  },
} as unknown as ConnectionTypeConfigMapObj;

describe('applyModelLocation', () => {
  it.each(['my-connection', 'other-connection'])(
    'should preserve the unresolved connection path only when keeping the same Secret (%s)',
    (connection) => {
      const service = mockLLMInferenceServiceK8sResource({
        secretName: 'my-connection',
        modelUri: 's3://bucket/model',
        additionalAnnotations: { 'opendatahub.io/connection-path': 'model' },
      });
      const result = applyModelLocation(service, {
        ...extractModelLocationData({ model: service }),
        connection,
      });

      expect(result.metadata.annotations?.['opendatahub.io/connection-path']).toBe(
        connection === 'my-connection' ? 'model' : undefined,
      );
    },
  );

  it('should write the entered URI into spec.model.uri for URI connection types', () => {
    const service = mockLLMInferenceServiceK8sResource({ isExistingResource: false, modelUri: '' });

    const result = applyModelLocation(
      service,
      {
        type: ModelLocationType.NEW,
        connectionTypeObject: uriConnectionType,
        fieldValues: { URI: 'hf://facebook/opt-125m' },
        additionalFields: {},
      },
      undefined,
      undefined,
      true,
    );

    expect(result.spec.model.uri).toBe('hf://facebook/opt-125m');
  });

  it('should prefer additionalFields.modelUri for URI connection types (edit round-trip)', () => {
    const service = mockLLMInferenceServiceK8sResource({ isExistingResource: false, modelUri: '' });

    const result = applyModelLocation(
      service,
      {
        type: ModelLocationType.EXISTING,
        connectionTypeObject: uriConnectionType,
        connection: 'my-connection',
        fieldValues: {},
        additionalFields: { modelUri: 'hf://facebook/opt-125m' },
      },
      'my-connection',
      undefined,
      true,
    );

    expect(result.spec.model.uri).toBe('hf://facebook/opt-125m');
  });

  it('should prefer the entered URI field over the extracted model URI', () => {
    const service = mockLLMInferenceServiceK8sResource({ isExistingResource: false, modelUri: '' });

    const result = applyModelLocation(
      service,
      {
        type: ModelLocationType.NEW,
        connectionTypeObject: uriConnectionType,
        fieldValues: { URI: 'hf://facebook/new-model' },
        additionalFields: { modelUri: 'hf://facebook/old-model' },
      },
      undefined,
      undefined,
      true,
    );

    expect(result.spec.model.uri).toBe('hf://facebook/new-model');
  });

  it.each([
    [ModelLocationType.EXISTING, 'hf://facebook/deployed-model', 'hf://facebook/changed-model'],
    [ModelLocationType.EXISTING, 's3://models/deployed-model', ''],
    [ModelLocationType.NEW, 'oci://models/deployed-model', 'hf://facebook/changed-model'],
  ])(
    'should preserve the %s connection model URI %j when the Secret contains %j',
    (type, modelUri, uri) => {
      const service = mockLLMInferenceServiceK8sResource({
        secretName: 'my-connection',
        modelUri,
      });
      const prefill = extractModelLocationData({ model: service });
      const result = applyModelLocation(service, {
        ...prefill,
        type,
        connectionTypeObject: uriConnectionType,
        fieldValues: { URI: uri },
      });

      expect(result.spec.model.uri).toBe(modelUri);
    },
  );

  it('should leave spec.model.uri empty when no URI is available', () => {
    const service = mockLLMInferenceServiceK8sResource({ isExistingResource: false, modelUri: '' });

    const result = applyModelLocation(
      service,
      {
        type: ModelLocationType.NEW,
        connectionTypeObject: uriConnectionType,
        fieldValues: {},
        additionalFields: {},
      },
      undefined,
      undefined,
      true,
    );

    expect(result.spec.model.uri).toBe('');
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

describe('applyModelLocation — stale URI clearing', () => {
  const ociConnectionType = {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: {
      name: 'oci-v1',
      namespace: 'test-project',
      labels: { 'opendatahub.io/connection-type': 'true' },
      annotations: {},
    },
    data: {
      fields: [
        {
          envVar: '.dockerconfigjson',
          name: 'Docker Config JSON',
          type: 'text',
          required: true,
          properties: {},
        },
        { envVar: 'OCI_HOST', name: 'OCI Host', type: 'text', required: true, properties: {} },
      ],
    },
  } as unknown as ConnectionTypeConfigMapObj;

  const s3ConnectionType = {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: {
      name: 's3-v1',
      namespace: 'test-project',
      labels: { 'opendatahub.io/connection-type': 'true' },
      annotations: {},
    },
    data: {
      fields: S3ConnectionTypeKeys.map((envVar) => ({
        envVar,
        name: envVar,
        type: 'text',
        required: true,
        properties: {},
      })),
    },
  } as unknown as ConnectionTypeConfigMapObj;

  const makeBaseService = () =>
    mockLLMInferenceServiceK8sResource({ isExistingResource: false, modelUri: 'hf://old-model' });

  it.each([ModelLocationType.NEW, ModelLocationType.EXISTING])(
    'should keep the edited OCI path over the URI prefill for a dual-protocol %s connection',
    (type) => {
      const connectionType: ConnectionTypeConfigMapObj = {
        ...ociConnectionType,
        data: {
          fields: [
            ...(ociConnectionType.data?.fields ?? []),
            ...(uriConnectionType.data?.fields ?? []),
          ],
        },
      };
      const result = applyModelLocation(makeBaseService(), {
        type,
        connectionTypeObject: connectionType,
        fieldValues: { URI: 'hf://secret-model' },
        additionalFields: {
          deployedModelUri: 'hf://old-model',
          modelUri: 'oci://registry/edited-model:latest',
        },
      });

      expect(result.spec.model.uri).toBe('oci://registry/edited-model:latest');
    },
  );

  it('should NOT clear spec.model.uri for OCI-compatible connection types (regression guard)', () => {
    const service = makeBaseService();

    const result = applyModelLocation(
      service,
      {
        type: ModelLocationType.NEW,
        connectionTypeObject: ociConnectionType,
        fieldValues: {},
        additionalFields: { modelUri: 'oci://registry/model:latest' },
      },
      undefined,
      undefined,
      true,
    );

    // The OCI branch writes the URI; the stale-clear must NOT wipe it just
    // because the type is URI-incompatible (it falls to the URI branch's else).
    expect(result.spec.model.uri).toBe('oci://registry/model:latest');
  });

  it.each([false, true])('should preserve an existing S3 model URI (dry-run: %s)', (dryRun) => {
    const service = makeBaseService();
    service.spec.model.uri = 's3://bucket/model';

    const result = applyModelLocation(
      service,
      {
        type: ModelLocationType.EXISTING,
        connectionTypeObject: s3ConnectionType,
        connection: 's3-connection',
        fieldValues: {},
        additionalFields: { modelPath: 'model' },
      },
      's3-connection',
      undefined,
      dryRun,
    );

    expect(result.spec.model.uri).toBe('s3://bucket/model');
  });

  it('should clear a previous model URI when the selected URI connection has no URI', () => {
    const result = applyModelLocation(makeBaseService(), {
      type: ModelLocationType.EXISTING,
      connectionTypeObject: uriConnectionType,
      connection: 'new-connection',
      fieldValues: {},
      additionalFields: {},
    });

    expect(result.spec.model.uri).toBe('');
  });

  it.each([
    [false, undefined, '/new/model', 's3://bucket/new/model'],
    [true, undefined, '/new/model', 's3://bucket/new/model'],
    [false, 'new-bucket', 'old/model', 's3://new-bucket/old/model'],
    [true, 'new-bucket', 'old/model', 's3://new-bucket/old/model'],
  ])('should use the edited S3 location (dry-run: %s)', (dryRun, bucket, modelPath, uri) => {
    const service = makeBaseService();
    service.spec.model.uri = 's3://bucket/old/model';
    service.metadata.annotations = {
      [MetadataAnnotation.ConnectionName]: 's3-connection',
      'opendatahub.io/connection-path': 'old/model',
    };
    const result = applyModelLocation(
      service,
      {
        type: ModelLocationType.EXISTING,
        connection: 's3-connection',
        connectionTypeObject: s3ConnectionType,
        fieldValues: bucket ? { AWS_S3_BUCKET: bucket } : {},
        additionalFields: { modelPath },
      },
      's3-connection',
      undefined,
      dryRun,
    );

    expect(result.spec.model.uri).toBe(uri);
    expect(result.metadata.annotations?.['opendatahub.io/connection-path']).toBe(modelPath);
  });

  it.each([
    ['new-bucket', 'new/model', 's3://new-bucket/new/model'],
    [undefined, 'new/model', ''],
    ['new-bucket', undefined, ''],
  ])('should use only the newly selected S3 bucket %p and path %p', (bucket, modelPath, uri) => {
    const service = makeBaseService();
    service.spec.model.uri = 's3://bucket/old/model';
    service.metadata.annotations = {
      [MetadataAnnotation.ConnectionName]: 'previous-connection',
    };

    const result = applyModelLocation(
      service,
      {
        type: ModelLocationType.EXISTING,
        connection: 'new-connection',
        connectionTypeObject: s3ConnectionType,
        fieldValues: bucket ? { AWS_S3_BUCKET: bucket } : {},
        additionalFields: { modelPath },
      },
      'new-connection',
    );

    expect(result.spec.model.uri).toBe(uri);
    expect(result.metadata.annotations?.[MetadataAnnotation.ConnectionName]).toBe('new-connection');
  });

  it.each([
    [ModelLocationType.NEW, '', ''],
    [ModelLocationType.EXISTING, 's3://bucket/old/model', 's3://bucket/new/model'],
  ])(
    'should apply the S3 path for a %s connection that also supports URI',
    (type, modelUri, uri) => {
      const connectionType: ConnectionTypeConfigMapObj = {
        ...s3ConnectionType,
        data: {
          fields: [
            ...(s3ConnectionType.data?.fields ?? []),
            ...(uriConnectionType.data?.fields ?? []),
          ],
        },
      };
      const service = makeBaseService();
      service.spec.model.uri = modelUri;

      const result = applyModelLocation(service, {
        type,
        connectionTypeObject: connectionType,
        fieldValues: { AWS_S3_BUCKET: 'bucket', URI: 'hf://secret-model' },
        additionalFields: { modelPath: 'new/model' },
      });

      expect(result.spec.model.uri).toBe(uri);
      expect(result.metadata.annotations?.['opendatahub.io/connection-path']).toBe('new/model');
    },
  );

  it('should replace a stale model URI with the selected S3 location', () => {
    const service = makeBaseService();

    const result = applyModelLocation(service, {
      type: ModelLocationType.EXISTING,
      connection: 's3-connection',
      connectionTypeObject: s3ConnectionType,
      fieldValues: { AWS_S3_BUCKET: 'bucket' },
      additionalFields: { modelPath: '/path/to/model' },
    });

    expect(result.spec.model.uri).toBe('s3://bucket/path/to/model');
  });

  it('should NOT clear spec.model.uri for URI-compatible connection types', () => {
    const service = makeBaseService();

    const result = applyModelLocation(
      service,
      {
        type: ModelLocationType.NEW,
        connectionTypeObject: uriConnectionType,
        fieldValues: { URI: 'hf://new-model' },
        additionalFields: {},
      },
      undefined,
      undefined,
      true,
    );

    // The URI branch writes the new URI — it should not be cleared.
    expect(result.spec.model.uri).toBe('hf://new-model');
  });

  it('should preserve spec.model.uri when no connection type is selected (e.g. YAML-set)', () => {
    const service = makeBaseService();

    const result = applyModelLocation(
      service,
      {
        type: ModelLocationType.NEW,
        connectionTypeObject: undefined,
        fieldValues: {},
        additionalFields: {},
      },
      undefined,
      undefined,
      true,
    );

    // No connection type — neither the URI nor OCI branch fired, and the
    // stale-clear requires a connectionTypeObject to evaluate compatibility.
    // The YAML-set URI should be preserved (it was set outside the wizard).
    expect(result.spec.model.uri).toBe('hf://old-model');
  });
});
