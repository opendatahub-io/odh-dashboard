import { KnownLabels, MetadataAnnotation, type Connection } from '@odh-dashboard/k8s-core';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import type { SecretOps } from '@odh-dashboard/plugin-core/host-api';
import type { Deployment } from '../../../../extension-points';
import { mockDeploymentWizardState } from '../../../__tests__/mockUtils';
import { ModelLocationType } from '../../../shared/types/form-data';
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
        annotations: { [MetadataAnnotation.ConnectionName]: secretName },
      },
      spec: { model: { uri: deployedModelUri } },
    },
  };

  it('should reuse the original generated Secret when editing unrelated deployment settings', async () => {
    const secretOps: jest.Mocked<SecretOps> = {
      createSecret: jest.fn(),
      getSecret: jest.fn(),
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
          selectedConnection: connection,
          data: {
            type: ModelLocationType.NEW,
            connection: secretName,
            fieldValues: { URI: deployedModelUri },
            additionalFields: { deployedModelUri },
          },
        },
        createConnectionData: { data: { saveConnection: false } },
      },
    });

    await deployModel(
      state,
      {},
      secretOps,
      secretName,
      { platform: SupportedArea.LLMD_SERVING, isActive: true, priority: 0, deploy },
      deployment,
      deployment.model,
    );

    expect(secretOps.createSecret).not.toHaveBeenCalled();
    expect(secretOps.deleteSecret).not.toHaveBeenCalled();
    expect(secretOps.patchSecretWithOwnerReference).not.toHaveBeenCalled();
    expect(deploy).toHaveBeenCalledTimes(2);
    expect(deploy.mock.calls[1][4]?.metadata.annotations?.[MetadataAnnotation.ConnectionName]).toBe(
      secretName,
    );
  });
});
