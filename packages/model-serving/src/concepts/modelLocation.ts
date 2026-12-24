import {
  isGeneratedSecretName,
  isModelServingCompatible,
  ModelServingCompatibleTypes,
} from '@odh-dashboard/k8s-core';
import type { ModelLocationState } from '../../extension-points';
import type { CreateConnectionData } from '../components/deploymentWizard/fields/CreateConnectionInputFields';
import {
  ConnectionTypeRefs,
  ModelLocationData,
  ModelLocationType,
} from '../shared/types/form-data';

type ModelLocationFamily =
  | 'pvc'
  | 'existing'
  | 'new-s3'
  | 'new-oci'
  | 'new-uri'
  | 'new-draft'
  | 'nim';

const asString = (value: unknown): string => (value === undefined ? '' : String(value));

const getModelUri = (data: ModelLocationData): string =>
  asString(data.additionalFields.modelUri || data.fieldValues.URI);

const getConnectionFamily = (data: ModelLocationData): ModelLocationFamily => {
  const connectionType = data.connectionTypeObject;
  if (!connectionType) {
    return 'new-draft';
  }
  if (
    isModelServingCompatible(connectionType, ModelServingCompatibleTypes.S3ObjectStorage) ||
    connectionType.metadata.name === ConnectionTypeRefs.S3
  ) {
    return 'new-s3';
  }
  if (
    isModelServingCompatible(connectionType, ModelServingCompatibleTypes.OCI) ||
    connectionType.metadata.name === ConnectionTypeRefs.OCI
  ) {
    return 'new-oci';
  }
  if (
    isModelServingCompatible(connectionType, ModelServingCompatibleTypes.URI) ||
    connectionType.metadata.name === ConnectionTypeRefs.URI
  ) {
    return 'new-uri';
  }
  return 'new-draft';
};

const getFamily = (data: ModelLocationData): ModelLocationFamily => {
  switch (data.type) {
    case ModelLocationType.PVC:
      return 'pvc';
    case ModelLocationType.EXISTING:
      return 'existing';
    case ModelLocationType.NIM:
      return 'nim';
    case ModelLocationType.NEW:
      // The selected connection type owns how the form edits the location. A uri-v1 connection
      // may legitimately contain an oci:// value, so only infer from the model when no connection
      // type is available (for example an extracted YAML location).
      if (data.connectionTypeObject) {
        return getConnectionFamily(data);
      }
      if (data.additionalFields.modelPath) {
        return 'new-s3';
      }
      if (getModelUri(data).startsWith('oci://')) {
        return 'new-oci';
      }
      if (getModelUri(data)) {
        return 'new-uri';
      }
      return 'new-draft';
    default:
      return 'new-draft';
  }
};

const getIdentity = (data: ModelLocationData): string => {
  const family = getFamily(data);
  if (family === 'existing') {
    return `${family}:${data.connection ?? ''}`;
  }
  if (family === 'pvc') {
    return `${family}:${data.additionalFields.pvcConnection ?? ''}`;
  }
  return family;
};

const isSavedNewConnection = (extracted: ModelLocationData, state: ModelLocationState): boolean => {
  if (
    state.form.type !== ModelLocationType.NEW ||
    extracted.type !== ModelLocationType.EXISTING ||
    state.createConnectionData?.saveConnection !== true
  ) {
    return false;
  }
  const connectionName =
    state.form.connection ?? state.createConnectionData.nameDesc?.k8sName.value ?? '';
  return connectionName === extracted.connection;
};

const isUnsavedGeneratedConnection = (
  extracted: ModelLocationData,
  state: ModelLocationState,
): boolean => {
  if (
    state.form.type !== ModelLocationType.NEW ||
    extracted.type !== ModelLocationType.EXISTING ||
    state.createConnectionData?.saveConnection !== false ||
    !isGeneratedSecretName(extracted.connection ?? '')
  ) {
    return false;
  }
  const reservedName = isGeneratedSecretName(state.form.connection ?? '')
    ? state.form.connection
    : state.createConnectionData.generatedConnectionName;
  return reservedName === extracted.connection;
};

const isCompatible = (extracted: ModelLocationData, state: ModelLocationState): boolean => {
  // NIM locations are extension-managed and are not fully represented by the model resource.
  if (getFamily(state.form) === 'nim') {
    return true;
  }
  // An empty extracted location is only compatible with a form that was also empty when it
  // entered YAML. Otherwise, the YAML removed a model-owned field and the model must win.
  if (getFamily(extracted) === 'new-draft') {
    return state.entryIdentity === 'new-draft';
  }
  if (isSavedNewConnection(extracted, state) || isUnsavedGeneratedConnection(extracted, state)) {
    return true;
  }
  return getIdentity(extracted) === getIdentity(state.form);
};

const withAdditionalFields = (
  data: ModelLocationData,
  additionalFields: ModelLocationData['additionalFields'],
): ModelLocationData => ({
  ...data,
  additionalFields,
});

const mergeCompatibleLocation = (
  extracted: ModelLocationData,
  state: ModelLocationState,
): ModelLocationData => {
  const { form } = state;
  switch (getFamily(form)) {
    case 'pvc':
      return {
        ...form,
        fieldValues: { ...extracted.fieldValues },
        additionalFields: { ...extracted.additionalFields },
      };
    case 'existing':
      return {
        ...form,
        connection: extracted.connection,
        fieldValues: {},
        additionalFields: { ...extracted.additionalFields },
      };
    case 'new-s3':
      return withAdditionalFields(form, {
        modelPath: extracted.additionalFields.modelPath,
        modelUri: undefined,
        pvcConnection: undefined,
      });
    case 'new-oci':
      return withAdditionalFields(form, {
        modelPath: undefined,
        modelUri:
          extracted.additionalFields.modelUri ??
          (extracted.fieldValues.URI === undefined
            ? undefined
            : asString(extracted.fieldValues.URI)),
        pvcConnection: undefined,
      });
    case 'new-uri':
      return {
        ...form,
        fieldValues: {
          ...form.fieldValues,
          URI: extracted.additionalFields.modelUri ?? extracted.fieldValues.URI ?? '',
        },
        additionalFields: {
          modelPath: undefined,
          modelUri: undefined,
          pvcConnection: undefined,
        },
      };
    case 'new-draft':
    case 'nim':
      return form;
    default:
      return extracted;
  }
};

/**
 * Merges a model-derived location with the form snapshot preserved while the YAML editor was open.
 * The extracted location owns the fields represented by the model; the snapshot restores form-only
 * state such as connection credentials, the selected custom connection type, and save-connection
 * choices. A changed location identity invalidates the old snapshot.
 */
export const mergeModelLocationData = (
  extracted: ModelLocationData | null | undefined,
  state: ModelLocationState | undefined,
): ModelLocationData | undefined => {
  if (!state) {
    return extracted ?? undefined;
  }
  if (!extracted) {
    return undefined;
  }
  return isCompatible(extracted, state) ? mergeCompatibleLocation(extracted, state) : extracted;
};

const getModelOwnedIdentity = (data: ModelLocationData): string => {
  if (data.additionalFields.modelPath) {
    return 'new-s3';
  }
  if (getModelUri(data).startsWith('oci://')) {
    return 'new-oci';
  }
  if (getModelUri(data)) {
    return 'new-uri';
  }
  return 'new-draft';
};

export const buildModelLocationState = (
  form: ModelLocationData | undefined,
  createConnectionData: CreateConnectionData | undefined,
): ModelLocationState | undefined => {
  if (!form) {
    return undefined;
  }

  // An unsaved connection has no model-owned connection name. Its entry identity reflects only
  // the fields the model will carry, not the connection type selected in the form.
  let entryIdentity: string;
  if (form.type === ModelLocationType.NEW && createConnectionData?.saveConnection) {
    // A saved new connection is represented by the connection annotation in the model.
    const connectionName = form.connection ?? createConnectionData.nameDesc?.k8sName.value ?? '';
    entryIdentity = `existing:${connectionName}`;
  } else if (form.type === ModelLocationType.NEW && !createConnectionData?.saveConnection) {
    entryIdentity = getModelOwnedIdentity(form);
  } else {
    entryIdentity = getIdentity(form);
  }

  return {
    form,
    entryIdentity,
    ...(createConnectionData ? { createConnectionData } : {}),
  };
};
