import { mockConnectionTypeConfigMapObj } from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import { mockK8sNameDescriptionFieldData } from '@odh-dashboard/k8s-core/__mocks__/mockK8sNameDescriptionFieldData';
import type { CreateConnectionData } from '../../shared/types/form-data';
import { ModelLocationData, ModelLocationType } from '../../shared/types/form-data';
import { buildModelLocationState, mergeModelLocationData } from '../modelLocation';

const s3Type = mockConnectionTypeConfigMapObj({ name: 's3', fields: [] });
const ociType = mockConnectionTypeConfigMapObj({ name: 'oci-v1', fields: [] });
const uriType = mockConnectionTypeConfigMapObj({ name: 'uri-v1', fields: [] });

const createConnectionData = (
  saveConnection: boolean,
  name = 'saved-connection',
): CreateConnectionData => ({
  saveConnection,
  nameDesc: mockK8sNameDescriptionFieldData({ name, k8sName: { value: name } }),
});

const newS3Form: ModelLocationData = {
  type: ModelLocationType.NEW,
  connectionTypeObject: s3Type,
  connection: 'saved-connection',
  fieldValues: { AWS_S3_BUCKET: 'form-bucket' },
  additionalFields: { modelPath: 'form/path' },
};

describe('buildModelLocationState', () => {
  it('should return undefined without form data', () => {
    expect(buildModelLocationState(undefined, createConnectionData(true))).toBeUndefined();
  });

  it('should use the connection identity for an existing location', () => {
    const state = buildModelLocationState(
      {
        type: ModelLocationType.EXISTING,
        connection: 'existing-connection',
        fieldValues: {},
        additionalFields: {},
      },
      undefined,
    );

    expect(state).toStrictEqual({
      form: {
        type: ModelLocationType.EXISTING,
        connection: 'existing-connection',
        fieldValues: {},
        additionalFields: {},
      },
      entryIdentity: 'existing:existing-connection',
    });
  });

  it('should use the connection annotation identity for a saved new connection', () => {
    const state = buildModelLocationState(newS3Form, createConnectionData(true));

    expect(state?.entryIdentity).toBe('existing:saved-connection');
    expect(state?.createConnectionData?.saveConnection).toBe(true);
  });

  it('should use only model-owned fields for an unsaved new connection', () => {
    const state = buildModelLocationState(newS3Form, createConnectionData(false));

    expect(state?.entryIdentity).toBe('new-s3');
    expect(state?.createConnectionData?.saveConnection).toBe(false);
  });

  it('should mark an unsaved incomplete connection as a draft', () => {
    const state = buildModelLocationState(
      {
        type: ModelLocationType.NEW,
        connectionTypeObject: s3Type,
        fieldValues: {},
        additionalFields: {},
      },
      createConnectionData(false),
    );

    expect(state?.entryIdentity).toBe('new-draft');
  });
});

describe('mergeModelLocationData', () => {
  it('should return the extracted data when no snapshot exists', () => {
    const extracted: ModelLocationData = {
      type: ModelLocationType.NEW,
      fieldValues: { URI: 'https://model' },
      additionalFields: {},
    };

    expect(mergeModelLocationData(extracted, undefined)).toBe(extracted);
    expect(mergeModelLocationData(undefined, undefined)).toBeUndefined();
  });

  it('should refuse to restore a snapshot when the model has no readable location', () => {
    const state = buildModelLocationState(newS3Form, createConnectionData(false));

    expect(
      mergeModelLocationData(
        { type: ModelLocationType.NEW, fieldValues: {}, additionalFields: {} },
        state,
      ),
    ).toStrictEqual({ type: ModelLocationType.NEW, fieldValues: {}, additionalFields: {} });
  });

  it('should preserve an existing connection type while taking model-owned fields from YAML', () => {
    const state = buildModelLocationState(
      {
        type: ModelLocationType.EXISTING,
        connectionTypeObject: s3Type,
        connection: 'existing-s3',
        fieldValues: {},
        additionalFields: { modelPath: 'form/path' },
      },
      undefined,
    );

    const result = mergeModelLocationData(
      {
        type: ModelLocationType.EXISTING,
        connection: 'existing-s3',
        fieldValues: {},
        additionalFields: { modelPath: 'yaml/path' },
      },
      state,
    );

    expect(result).toStrictEqual({
      type: ModelLocationType.EXISTING,
      connectionTypeObject: s3Type,
      connection: 'existing-s3',
      fieldValues: {},
      additionalFields: { modelPath: 'yaml/path' },
    });
  });

  it('should preserve unsaved S3 credentials while taking the path from YAML', () => {
    const form: ModelLocationData = {
      ...newS3Form,
      connection: undefined,
      additionalFields: { modelPath: 'form/path' },
    };
    const state = buildModelLocationState(form, createConnectionData(false));

    const result = mergeModelLocationData(
      {
        type: ModelLocationType.NEW,
        fieldValues: {},
        additionalFields: { modelPath: 'yaml/path' },
      },
      state,
    );

    expect(result).toStrictEqual({
      type: ModelLocationType.NEW,
      connectionTypeObject: s3Type,
      connection: undefined,
      fieldValues: { AWS_S3_BUCKET: 'form-bucket' },
      additionalFields: { modelPath: 'yaml/path', modelUri: undefined, pvcConnection: undefined },
    });
  });

  it('should preserve an unsaved generated connection represented by the model annotation', () => {
    const form: ModelLocationData = {
      ...newS3Form,
      connection: 'typed-connection',
    };
    const state = buildModelLocationState(form, {
      saveConnection: false,
      generatedConnectionName: 'secret-abc123',
      nameDesc: undefined,
    });

    const result = mergeModelLocationData(
      {
        type: ModelLocationType.EXISTING,
        connection: 'secret-abc123',
        fieldValues: {},
        additionalFields: { modelPath: 'yaml/path' },
      },
      state,
    );

    expect(result?.type).toBe(ModelLocationType.NEW);
    expect(result?.connectionTypeObject).toBe(s3Type);
    expect(result?.connection).toBe('typed-connection');
    expect(result?.fieldValues).toStrictEqual({ AWS_S3_BUCKET: 'form-bucket' });
    expect(result?.additionalFields.modelPath).toBe('yaml/path');
  });

  it('should preserve a saved new connection represented by the model connection annotation', () => {
    const state = buildModelLocationState(newS3Form, createConnectionData(true));

    const result = mergeModelLocationData(
      {
        type: ModelLocationType.EXISTING,
        connection: 'saved-connection',
        fieldValues: {},
        additionalFields: { modelPath: 'yaml/path' },
      },
      state,
    );

    expect(result?.type).toBe(ModelLocationType.NEW);
    expect(result?.connectionTypeObject).toBe(s3Type);
    expect(result?.fieldValues).toStrictEqual({ AWS_S3_BUCKET: 'form-bucket' });
    expect(result?.additionalFields.modelPath).toBe('yaml/path');
  });

  it('should update a URI from YAML while preserving form-only connection fields', () => {
    const form: ModelLocationData = {
      type: ModelLocationType.NEW,
      connectionTypeObject: uriType,
      fieldValues: { URI: 'https://form-model', CUSTOM_FIELD: 'custom-value' },
      additionalFields: {},
    };
    const state = buildModelLocationState(form, createConnectionData(false));

    const result = mergeModelLocationData(
      {
        type: ModelLocationType.NEW,
        fieldValues: { URI: 'https://yaml-model' },
        additionalFields: { modelUri: 'https://yaml-model' },
      },
      state,
    );

    expect(result).toStrictEqual({
      type: ModelLocationType.NEW,
      connectionTypeObject: uriType,
      fieldValues: { URI: 'https://yaml-model', CUSTOM_FIELD: 'custom-value' },
      additionalFields: {
        modelPath: undefined,
        modelUri: undefined,
        pvcConnection: undefined,
      },
    });
  });

  it('should treat an oci-looking URI as URI when the selected connection type is uri-v1', () => {
    const form: ModelLocationData = {
      type: ModelLocationType.NEW,
      connectionTypeObject: uriType,
      connection: 'saved-uri',
      fieldValues: { URI: 'oci://registry/model:1' },
      additionalFields: { modelUri: 'oci://registry/model:1' },
    };
    const state = buildModelLocationState(form, createConnectionData(true, 'saved-uri'));

    const result = mergeModelLocationData(
      {
        type: ModelLocationType.EXISTING,
        connection: 'saved-uri',
        fieldValues: {},
        additionalFields: { modelUri: 'oci://registry/model:2' },
      },
      state,
    );

    expect(result).toStrictEqual({
      type: ModelLocationType.NEW,
      connectionTypeObject: uriType,
      connection: 'saved-uri',
      fieldValues: { URI: 'oci://registry/model:2' },
      additionalFields: {
        modelPath: undefined,
        modelUri: undefined,
        pvcConnection: undefined,
      },
    });
  });

  it('should update an oci-looking URI for an unsaved uri-v1 connection', () => {
    const form: ModelLocationData = {
      type: ModelLocationType.NEW,
      connectionTypeObject: uriType,
      fieldValues: { URI: 'oci://registry/model:1' },
      additionalFields: { modelUri: 'oci://registry/model:1' },
    };
    const state = buildModelLocationState(form, {
      saveConnection: false,
      generatedConnectionName: 'secret-abc123',
    });

    const result = mergeModelLocationData(
      {
        type: ModelLocationType.EXISTING,
        connection: 'secret-abc123',
        fieldValues: {},
        additionalFields: { modelUri: 'oci://registry/model:2' },
      },
      state,
    );

    expect(result?.connectionTypeObject).toBe(uriType);
    expect(result?.fieldValues).toStrictEqual({ URI: 'oci://registry/model:2' });
  });

  it('should update an OCI model URI without losing the selected custom type', () => {
    const form: ModelLocationData = {
      type: ModelLocationType.NEW,
      connectionTypeObject: ociType,
      fieldValues: { OCI_HOST: 'form-host' },
      additionalFields: { modelUri: 'oci://form-host/model:1' },
    };
    const state = buildModelLocationState(form, createConnectionData(false));

    const result = mergeModelLocationData(
      {
        type: ModelLocationType.NEW,
        fieldValues: {},
        additionalFields: { modelUri: 'oci://yaml-host/model:2' },
      },
      state,
    );

    expect(result?.connectionTypeObject).toBe(ociType);
    expect(result?.fieldValues).toStrictEqual({ OCI_HOST: 'form-host' });
    expect(result?.additionalFields.modelUri).toBe('oci://yaml-host/model:2');
  });

  it('should discard form-only state when YAML changes the location identity', () => {
    const state = buildModelLocationState(newS3Form, createConnectionData(false));
    const extracted: ModelLocationData = {
      type: ModelLocationType.PVC,
      fieldValues: { URI: 'pvc://yaml-pvc/model' },
      additionalFields: { pvcConnection: 'yaml-pvc' },
    };

    expect(mergeModelLocationData(extracted, state)).toBe(extracted);
  });

  it('should preserve extension-managed NIM state', () => {
    const form: ModelLocationData = {
      type: ModelLocationType.NIM,
      fieldValues: {},
      additionalFields: {},
    };
    const state = buildModelLocationState(form, undefined);
    const extracted: ModelLocationData = {
      type: ModelLocationType.NEW,
      fieldValues: {},
      additionalFields: {},
    };

    expect(mergeModelLocationData(extracted, state)).toBe(form);
  });
});
