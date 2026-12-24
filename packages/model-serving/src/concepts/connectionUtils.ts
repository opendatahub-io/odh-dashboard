import {
  isGeneratedSecretName,
  getGeneratedSecretName,
  translateDisplayNameForK8s,
  assembleConnectionSecret,
  getConnectionProtocolType,
  hasProtocolAnnotation,
} from '@odh-dashboard/k8s-core';
import type { SecretKind, K8sNameDescriptionType, Connection } from '@odh-dashboard/k8s-core';
import type { K8sResourceCommon } from '@openshift/dynamic-plugin-sdk-utils';
import type { SecretOps } from '@odh-dashboard/plugin-core';
import type { CreateConnectionData } from '../components/deploymentWizard/fields/CreateConnectionInputFields';
import { ModelLocationData, ModelLocationType } from '../shared/types/form-data';

const hasConnectionFieldValues = (modelLocationData: ModelLocationData): boolean =>
  Object.keys(modelLocationData.fieldValues).length > 0;

export const handleConnectionCreation = async (
  ops: SecretOps,
  createConnectionData: CreateConnectionData,
  project: string,
  modelLocationData?: ModelLocationData,
  secretName?: string,
  dryRun?: boolean,
  selectedConnection?: Connection,
): Promise<SecretKind | undefined> => {
  if (!modelLocationData) {
    return Promise.resolve(undefined);
  }
  const protocolType =
    (modelLocationData.connectionTypeObject
      ? getConnectionProtocolType(modelLocationData.connectionTypeObject)
      : undefined) ?? 'uri';

  // If the connection already exists, patch the protocol annotation if it needs it, but don't wait for it
  if (modelLocationData.type === ModelLocationType.EXISTING) {
    if (!dryRun) {
      ops
        .getSecret(project, modelLocationData.connection ?? '')
        .then((secret) => {
          if (!hasProtocolAnnotation(secret)) {
            ops.patchSecretWithProtocolAnnotation(secret, protocolType).catch((err) => {
              console.warn('Failed to patch protocol annotation:', err);
            });
          }
        })
        .catch((err) => {
          console.warn('Failed to get secret for protocol annotation:', err);
        });
    }
    return Promise.resolve(undefined);
  }

  if (!hasConnectionFieldValues(modelLocationData)) {
    return Promise.resolve(undefined);
  }

  const connectionTypeName = modelLocationData.connectionTypeObject?.metadata.name ?? 'uri-v1';
  const formSecretName = createConnectionData.nameDesc?.k8sName.value;
  const actualSecretName = (() => {
    if (createConnectionData.saveConnection && formSecretName) {
      return formSecretName;
    }
    const candidate = secretName ?? createConnectionData.generatedConnectionName ?? formSecretName;
    if (!candidate) {
      return getGeneratedSecretName();
    }
    // A generated candidate is a name reserved by the wizard, not an existing Secret name.
    return candidate;
  })();
  const description = createConnectionData.nameDesc?.description ?? '';

  const nameDescForAssembly = ((): K8sNameDescriptionType => {
    const stored = createConnectionData.nameDesc;
    if (!stored || isGeneratedSecretName(stored.name)) {
      return {
        name: actualSecretName,
        description,
        k8sName: actualSecretName,
      };
    }
    return {
      ...stored,
      k8sName: translateDisplayNameForK8s(stored.name) || stored.k8sName.value,
    };
  })();
  const newConnection = assembleConnectionSecret(
    project,
    connectionTypeName,
    nameDescForAssembly,
    modelLocationData.fieldValues,
  );

  // Apply annotations. When saveConnection is unchecked, mark the connection
  // hidden from the UI while keeping the dashboard label 'true' so the
  // model-serving controller still includes the secret in storage-config.
  const annotatedConnection = {
    ...newConnection,
    metadata: {
      ...newConnection.metadata,
      name: actualSecretName,
      annotations: {
        ...newConnection.metadata.annotations,
        'opendatahub.io/connection-type-protocol': protocolType,
        ...(!createConnectionData.saveConnection && {
          'opendatahub.io/connection-hidden': 'true',
        }),
      },
    },
  };
  if (!description || description === '') {
    delete annotatedConnection.metadata.annotations['openshift.io/description'];
  }

  if (dryRun) {
    // Editing an unsaved connection reuses its existing generated name. A create dry run against
    // that name would conflict, so validate that the Secret being replaced is readable instead.
    if (selectedConnection?.metadata.name === actualSecretName) {
      return ops.getSecret(project, actualSecretName);
    }
    return ops.createSecret(annotatedConnection, { dryRun: true });
  }

  // Generated secrets are owned by the wizard flow. Delete an existing generated Secret before
  // recreating it; the reserved or selected name can be reused while editing or retrying.
  const generatedSecretNames = new Set<string>();
  if (selectedConnection && isGeneratedSecretName(selectedConnection.metadata.name)) {
    generatedSecretNames.add(selectedConnection.metadata.name);
  }
  if (!createConnectionData.saveConnection && isGeneratedSecretName(actualSecretName)) {
    generatedSecretNames.add(actualSecretName);
  }
  for (const generatedSecretName of generatedSecretNames) {
    try {
      const existingSecret = await ops.getSecret(project, generatedSecretName);
      if (isGeneratedSecretName(existingSecret.metadata.name)) {
        await ops.deleteSecret(project, generatedSecretName);
      }
    } catch {
      // The Secret may already be gone, or never created when a previous submit failed early.
    }
  }

  return ops.createSecret(annotatedConnection);
};

export const handleSecretOwnerReferencePatch = async (
  ops: SecretOps,
  createConnectionData: CreateConnectionData,
  resource: K8sResourceCommon & { metadata: { name: string } },
  modelLocationData: ModelLocationData,
  secretName: string,
  uid: string,
  dryRun?: boolean,
): Promise<void> => {
  if (
    !createConnectionData.saveConnection &&
    !dryRun &&
    modelLocationData.type !== ModelLocationType.EXISTING &&
    resource.metadata.namespace
  ) {
    // Patch the secret with owner ref but don't wait for it
    try {
      const secret = await ops.getSecret(resource.metadata.namespace ?? '', secretName);
      if (!uid) {
        console.warn('UID is not present, skipping owner reference patch', uid);
        return;
      }
      await ops.patchSecretWithOwnerReference(secret, resource, uid);
    } catch (err) {
      console.warn('Skipping owner reference patch, secret not ready yet', err);
    }
  }
};
