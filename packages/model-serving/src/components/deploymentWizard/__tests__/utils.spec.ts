import { MetadataAnnotation } from '@odh-dashboard/k8s-core';
import type { SecretOps } from '@odh-dashboard/plugin-core';
import { mockDeploymentWizardState } from '../../../__tests__/mockUtils';
import { ModelLocationType } from '../../../shared/types/form-data';
import type { Deployment } from '../../../../extension-points';
import type { DeployExtension } from '../deploying/useDeployMethod';
import type { RunPreDeployFns } from '../deploying/useWizardFieldPreDeploy';
import type { RunPostDeployFns } from '../deploying/useWizardFieldPostDeploy';
import { deployModel } from '../utils';

const connectionAnnotation = MetadataAnnotation.ConnectionName;
const platform = 'test-platform';

describe('deployModel', () => {
  const wizardState = mockDeploymentWizardState({
    state: {
      modelLocationData: {
        data: {
          type: ModelLocationType.NEW,
          fieldValues: { URI: 'https://example.com/model' },
          additionalFields: {},
        },
      },
      createConnectionData: { data: { saveConnection: false } },
    },
  }).state;

  const setup = () => {
    const model: Deployment['model'] = {
      apiVersion: 'serving.kserve.io/v1beta1',
      kind: 'InferenceService',
      metadata: { name: 'test-deployment', namespace: 'test-project' },
      spec: {},
    };
    const secretOps: jest.Mocked<SecretOps> = {
      createSecret: jest.fn(async (secret) => secret),
      getSecret: jest.fn(async (_namespace, name) => ({
        apiVersion: 'v1',
        kind: 'Secret',
        metadata: { name, namespace: 'test-project', annotations: {}, labels: {} },
        data: {},
        type: 'Opaque',
      })),
      deleteSecret: jest.fn(),
      patchSecretWithOwnerReference: jest.fn(),
      patchSecretWithProtocolAnnotation: jest.fn(),
    };
    const deploy = jest.fn(async (...args: Parameters<DeployExtension['deploy']>) => ({
      modelServingPlatformId: platform,
      model: args[4] ?? model,
    }));

    return { model, secretOps, deploy };
  };

  it.each([false, true])(
    'should use the default form connection when preparation is present=%s',
    async (hasPreparation) => {
      const { model, secretOps, deploy } = setup();
      const method = {
        platform,
        isActive: true,
        priority: 0,
        deploy,
        ...(hasPreparation && { prepareDeployment: () => undefined }),
      };

      await deployModel(wizardState, {}, secretOps, undefined, method, undefined, model);

      expect(secretOps.createSecret).toHaveBeenCalledTimes(2);
      const [secretDryRun, secretSave] = secretOps.createSecret.mock.calls;
      expect(secretDryRun[1]).toEqual({ dryRun: true });
      expect(secretDryRun[0].metadata.annotations?.['opendatahub.io/connection-hidden']).toBe(
        'true',
      );
      const [dryRun, save] = deploy.mock.calls;
      expect(dryRun[7]).toBe(true);
      expect(dryRun[8]).toBe(secretDryRun[0].metadata.name);
      expect(dryRun[4]?.metadata.annotations?.[connectionAnnotation]).toBeUndefined();
      expect(save[7]).toBe(false);
      expect(save[4]?.metadata.annotations?.[connectionAnnotation]).toBe(
        secretSave[0].metadata.name,
      );
      expect(model.metadata).not.toHaveProperty('annotations');
    },
  );

  it('should skip deployment when the connection dry run fails', async () => {
    const { model, secretOps, deploy } = setup();
    secretOps.createSecret.mockRejectedValueOnce(new Error('Connection validation failed'));

    await expect(
      deployModel(
        wizardState,
        {},
        secretOps,
        undefined,
        { platform, isActive: true, priority: 0, deploy },
        undefined,
        model,
      ),
    ).rejects.toThrow('Connection validation failed');
    expect(secretOps.createSecret).toHaveBeenCalledTimes(1);
    expect(deploy).not.toHaveBeenCalled();
  });

  it.each(['submitted-connection', undefined])(
    'should honor the prepared connection %j in the dry run and save',
    async (connectionName) => {
      const { model, secretOps, deploy } = setup();
      const modelAtEntry = { ...model, spec: { replicas: 1 } };
      model.metadata.annotations = { [connectionAnnotation]: 'form-connection' };
      const prepareDeployment = jest.fn(() => ({ connectionName }));

      await deployModel(
        wizardState,
        {},
        secretOps,
        'form-connection',
        { platform, isActive: true, priority: 0, deploy, prepareDeployment },
        undefined,
        model,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { modelAtEntry },
      );

      expect(prepareDeployment).toHaveBeenCalledTimes(1);
      expect(prepareDeployment).toHaveBeenCalledWith(
        expect.objectContaining({
          model,
          yamlSource: { modelAtEntry },
          formConnectionName: 'form-connection',
        }),
      );
      expect(deploy).toHaveBeenCalledTimes(2);
      for (const args of deploy.mock.calls) {
        expect(args[8]).toBe(connectionName);
        expect(args[4]?.metadata.annotations?.[connectionAnnotation]).toBe(connectionName);
      }
      Object.values(secretOps).forEach((operation) => expect(operation).not.toHaveBeenCalled());
      expect(model.metadata.annotations[connectionAnnotation]).toBe('form-connection');
    },
  );

  it.each([false, true])(
    'should reject invalid preparation before any calls (overwrite=%s)',
    async (overwrite) => {
      const { model, secretOps, deploy } = setup();
      const runPreDeploy = jest.fn<ReturnType<RunPreDeployFns>, Parameters<RunPreDeployFns>>();
      const runPostDeploy = jest.fn<ReturnType<RunPostDeployFns>, Parameters<RunPostDeployFns>>();
      const prepareDeployment = () => {
        throw new Error('Invalid deployment');
      };

      await expect(
        deployModel(
          wizardState,
          {},
          secretOps,
          undefined,
          { platform, isActive: true, priority: 0, deploy, prepareDeployment },
          { model, modelServingPlatformId: platform },
          model,
          undefined,
          undefined,
          overwrite,
          undefined,
          undefined,
          runPreDeploy,
          runPostDeploy,
        ),
      ).rejects.toThrow('Invalid deployment');
      Object.values(secretOps).forEach((operation) => expect(operation).not.toHaveBeenCalled());
      expect(deploy).not.toHaveBeenCalled();
      expect(runPreDeploy).not.toHaveBeenCalled();
      expect(runPostDeploy).not.toHaveBeenCalled();
    },
  );
});
