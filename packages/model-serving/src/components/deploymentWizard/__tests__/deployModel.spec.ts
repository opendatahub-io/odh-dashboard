import type { SecretKind } from '@odh-dashboard/k8s-core';
import type { SecretOps } from '@odh-dashboard/plugin-core';
import { mockDeploymentWizardState } from '../../../__tests__/mockUtils';
import { ModelLocationType } from '../../../shared/types/form-data';
import type { DeployExtension } from '../deploying/useDeployMethod';
import {
  handleConnectionCreation,
  handleSecretOwnerReferencePatch,
} from '../../../concepts/connectionUtils';
import { deployModel } from '../utils';

jest.mock('../../../concepts/connectionUtils');

const mockHandleConnectionCreation = jest.mocked(handleConnectionCreation);
const mockHandleSecretOwnerReferencePatch = jest.mocked(handleSecretOwnerReferencePatch);

const secret = (name: string): SecretKind => ({
  apiVersion: 'v1',
  kind: 'Secret',
  metadata: { name, namespace: 'test-project' },
});

const secretOps = (): jest.Mocked<SecretOps> =>
  ({
    createSecret: jest.fn(),
    getSecret: jest.fn(),
    deleteSecret: jest.fn().mockResolvedValue(undefined),
    patchSecretWithOwnerReference: jest.fn(),
    patchSecretWithProtocolAnnotation: jest.fn(),
  } as unknown as jest.Mocked<SecretOps>);

const deployMethod = (deploy: jest.Mock): DeployExtension => ({
  platform: 'llmd-serving',
  isActive: true,
  priority: 1,
  deploy,
});

describe('deployModel connection cleanup', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHandleSecretOwnerReferencePatch.mockResolvedValue(undefined);
  });

  it('should delete a newly-created unsaved connection Secret when the deploy fails', async () => {
    const ops = secretOps();
    const createdSecret = secret('secret-abc123');
    mockHandleConnectionCreation
      .mockResolvedValueOnce(secret('dry-run-secret'))
      .mockResolvedValueOnce(createdSecret);
    const deploy = jest
      .fn()
      .mockResolvedValueOnce({ modelServingPlatformId: 'llmd-serving', model: {} })
      .mockRejectedValueOnce(new Error('deploy failed'));
    const wizardState = mockDeploymentWizardState({
      state: {
        modelLocationData: {
          data: {
            type: ModelLocationType.NEW,
            fieldValues: { URI: 'https://test.io/model' },
            additionalFields: {},
          },
        },
        createConnectionData: {
          data: { saveConnection: false, generatedConnectionName: 'secret-abc123' },
        },
      },
    }).state;

    await expect(
      deployModel(wizardState, {}, ops, 'secret-abc123', deployMethod(deploy), undefined, {
        apiVersion: 'serving.kserve.io/v1alpha2',
        kind: 'LLMInferenceService',
        metadata: { name: 'test-model', namespace: 'test-project' },
        spec: {},
      } as never),
    ).rejects.toThrow('deploy failed');

    expect(ops.deleteSecret).toHaveBeenCalledWith('test-project', 'secret-abc123');
  });

  it('should not delete a saved connection Secret when the deploy fails', async () => {
    const ops = secretOps();
    mockHandleConnectionCreation
      .mockResolvedValueOnce(secret('dry-run-secret'))
      .mockResolvedValueOnce(secret('saved-secret'));
    const deploy = jest
      .fn()
      .mockResolvedValueOnce({ modelServingPlatformId: 'llmd-serving', model: {} })
      .mockRejectedValueOnce(new Error('deploy failed'));
    const wizardState = mockDeploymentWizardState({
      state: {
        modelLocationData: {
          data: {
            type: ModelLocationType.NEW,
            fieldValues: { URI: 'https://test.io/model' },
            additionalFields: {},
          },
        },
        createConnectionData: {
          data: { saveConnection: true, generatedConnectionName: undefined },
        },
      },
    }).state;

    await expect(
      deployModel(wizardState, {}, ops, 'saved-secret', deployMethod(deploy), undefined, {
        apiVersion: 'serving.kserve.io/v1alpha2',
        kind: 'LLMInferenceService',
        metadata: { name: 'test-model', namespace: 'test-project' },
        spec: {},
      } as never),
    ).rejects.toThrow('deploy failed');

    expect(ops.deleteSecret).not.toHaveBeenCalled();
  });
});
