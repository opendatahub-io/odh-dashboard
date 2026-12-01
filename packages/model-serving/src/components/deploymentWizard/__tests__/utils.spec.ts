import { KnownLabels, MetadataAnnotation, type Connection } from '@odh-dashboard/k8s-core';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import type { SecretOps } from '@odh-dashboard/plugin-core/host-api';
import type { Deployment } from '../../../../extension-points';
import { mockDeploymentWizardState } from '../../../__tests__/mockUtils';
import { ModelLocationType, type ModelLocationData } from '../../../shared/types/form-data';
import type { DeployExtension } from '../deploying/useDeployMethod';
import { deployModel } from '../utils';

describe('deployModel', () => {
  const namespace = 'test-project';
  const secretName = 'secret-ab1234';
  const deployedModelUri = 'hf://owner/deployed-model';
  const connection: Connection = {
    apiVersion: 'v1',
    kind: 'Secret',
    metadata: {
      name: secretName,
      namespace,
      labels: { [KnownLabels.DASHBOARD_RESOURCE]: 'true' },
      annotations: {},
    },
    data: { URI: btoa('hf://owner/secret-model') },
  };
  const deployment: Deployment = {
    modelServingPlatformId: SupportedArea.LLMD_SERVING,
    model: {
      apiVersion: 'serving.kserve.io/v1alpha2',
      kind: 'LLMInferenceService',
      metadata: {
        name: 'model',
        namespace,
        uid: 'model-uid',
        annotations: { [MetadataAnnotation.ConnectionName]: secretName },
      },
      spec: { model: { uri: deployedModelUri } },
    },
  };

  const deployWithGeneratedConnection = async ({
    additionalFields = { deployedModelUri },
    saveConnection = false,
    selectedConnection = connection,
    modelResource = deployment.model,
  }: {
    additionalFields?: ModelLocationData['additionalFields'];
    saveConnection?: boolean;
    selectedConnection?: Connection;
    modelResource?: Deployment['model'];
  } = {}) => {
    const secretOps: jest.Mocked<SecretOps> = {
      createSecret: jest.fn(async (secret) => secret),
      getSecret: jest.fn(async (project, name) => ({
        ...connection,
        metadata: { ...connection.metadata, name, namespace: project },
      })),
      deleteSecret: jest.fn(),
      patchSecretWithOwnerReference: jest.fn(),
      patchSecretWithProtocolAnnotation: jest.fn(),
    };
    const deploy = jest.fn<Promise<Deployment>, Parameters<DeployExtension['deploy']>>(() =>
      Promise.resolve(deployment),
    );
    const { state } = mockDeploymentWizardState({
      state: {
        modelLocationData: {
          selectedConnection,
          data: {
            type: ModelLocationType.NEW,
            connection: secretName,
            fieldValues: { URI: deployedModelUri },
            additionalFields,
          },
        },
        createConnectionData: { data: { saveConnection } },
      },
    });

    await deployModel(
      state,
      {},
      secretOps,
      secretName,
      { platform: SupportedArea.LLMD_SERVING, isActive: true, priority: 0, deploy },
      deployment,
      modelResource,
    );

    return { deploy, secretOps };
  };

  it('should reuse the original generated Secret when editing unrelated deployment settings', async () => {
    const { deploy, secretOps } = await deployWithGeneratedConnection();

    expect(secretOps.createSecret).not.toHaveBeenCalled();
    expect(secretOps.deleteSecret).not.toHaveBeenCalled();
    expect(secretOps.patchSecretWithOwnerReference).not.toHaveBeenCalled();
    expect(deploy).toHaveBeenCalledTimes(2);
    expect(deploy.mock.calls[1][4]?.metadata.annotations?.[MetadataAnnotation.ConnectionName]).toBe(
      secretName,
    );
  });

  it.each<[string, NonNullable<Parameters<typeof deployWithGeneratedConnection>[0]>]>([
    ['the deployed URI prefill is cleared', { additionalFields: {} }],
    ['the connection is saved', { saveConnection: true }],
    [
      'the selected connection has a different name',
      {
        selectedConnection: { ...connection, metadata: { ...connection.metadata, name: 'other' } },
      },
    ],
    [
      'the model resource URI changes',
      {
        modelResource: { ...deployment.model, spec: { model: { uri: 'hf://owner/edited-model' } } },
      },
    ],
  ])('should dry-run and create a new Secret when %s', async (_reason, options) => {
    const { secretOps } = await deployWithGeneratedConnection(options);

    expect(secretOps.createSecret).toHaveBeenCalledTimes(2);
    expect(secretOps.createSecret).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ kind: 'Secret' }),
      { dryRun: true },
    );
    expect(secretOps.createSecret).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ kind: 'Secret' }),
    );
  });
});
