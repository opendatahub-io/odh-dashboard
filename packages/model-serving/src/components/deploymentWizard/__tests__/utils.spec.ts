import { MetadataAnnotation, type SecretKind } from '@odh-dashboard/k8s-core';
import {
  mockConnectionTypeConfigMapObj,
  mockOciConnectionType,
} from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import { mockCustomSecretK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockSecretK8sResource';
import type { SecretOps } from '@odh-dashboard/plugin-core';
import { ModelLocationType, type WizardFormData } from '../../../shared/types/form-data';
import type { DeployExtension } from '../deploying/useDeployMethod';
import { deployModel } from '../utils';

describe('deployModel', () => {
  it.each([
    { kind: 'S3', scenario: 'Secret dry run fails', rejectConnection: true },
    { kind: 'S3', scenario: 'form submit' },
    { kind: 'S3', scenario: 'replica edit in YAML', yamlChanges: { replicas: 2 } },
    { kind: 'OCI', scenario: 'replica edit in YAML', yamlChanges: { replicas: 2 } },
    {
      kind: 'OCI',
      scenario: 'runtime preset edit in YAML',
      yamlChanges: { baseRefs: [{ name: 'other-runtime' }] },
    },
    {
      kind: 'OCI',
      scenario: 'model URI edit in YAML',
      yamlChanges: { model: { uri: 'oci://other-registry.example.com/model:v1' } },
      overrideConnection: true,
    },
    {
      kind: 'S3',
      scenario: 'model location inherited from YAML preset',
      yamlChanges: { baseRefs: [{ name: 'model-location-config' }] },
      overrideConnection: true,
    },
  ])(
    'should handle an unnamed $kind connection ($scenario)',
    async ({ kind, yamlChanges, rejectConnection, overrideConnection }) => {
      const isOCI = kind === 'OCI';
      const uri = isOCI ? 'oci://registry.example.com/model:v1' : '';
      const dockerConfig = JSON.stringify({
        auths: { 'registry.example.com': { auth: 'dGVzdDp0ZXN0' } },
      });
      const wizardState = {
        project: { projectName: 'test-project' },
        modelLocationData: {
          data: {
            type: ModelLocationType.NEW,
            connectionTypeObject: isOCI
              ? mockOciConnectionType()
              : mockConnectionTypeConfigMapObj({
                  name: 's3',
                  fields: [
                    'AWS_ACCESS_KEY_ID',
                    'AWS_SECRET_ACCESS_KEY',
                    'AWS_S3_ENDPOINT',
                    'AWS_S3_BUCKET',
                  ].map((envVar) => ({ type: 'short-text', name: envVar, envVar, properties: {} })),
                }),
            fieldValues: isOCI
              ? {
                  OCI_HOST: 'registry.example.com',
                  '.dockerconfigjson': dockerConfig,
                }
              : {
                  AWS_ACCESS_KEY_ID: 'test-access-key',
                  AWS_SECRET_ACCESS_KEY: 'test-secret-key',
                  AWS_S3_ENDPOINT: 'https://s3.example.com',
                  AWS_S3_BUCKET: 'models',
                },
            additionalFields: isOCI ? { modelUri: uri } : { modelPath: 'my-model' },
          },
        },
        createConnectionData: { data: { saveConnection: false } },
        huggingFaceApiKey: { data: { token: '' } },
      } as unknown as WizardFormData['state'];
      const modelAtEntry = {
        apiVersion: 'serving.kserve.io/v1alpha2',
        kind: 'LLMInferenceService',
        metadata: { name: 's3-model', namespace: 'test-project' },
        spec: { model: { uri }, baseRefs: [{ name: 'runtime-config' }] },
      };
      const resource = { ...modelAtEntry, spec: { ...modelAtEntry.spec, ...yamlChanges } };
      const secretOps: jest.Mocked<SecretOps> = {
        createSecret: jest.fn(async (secret) => {
          if (rejectConnection) {
            throw new Error('Connection validation failed');
          }
          return secret;
        }),
        getSecret: jest.fn(
          async (_namespace, name) =>
            ({
              apiVersion: 'v1',
              kind: 'Secret',
              metadata: { name, namespace: 'test-project' },
              data: {},
            } as SecretKind),
        ),
        deleteSecret: jest.fn(),
        patchSecretWithOwnerReference: jest.fn(),
        patchSecretWithProtocolAnnotation: jest.fn(),
      };
      const deploy = jest.fn(async (...args: Parameters<DeployExtension['deploy']>) => ({
        modelServingPlatformId: 'llmd-serving',
        model: args[4] ?? resource,
      }));
      const result = deployModel(
        wizardState,
        {},
        secretOps,
        undefined,
        { platform: 'llmd-serving', isActive: true, priority: 0, deploy },
        undefined,
        resource,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        yamlChanges ? { modelAtEntry } : undefined,
      );

      if (rejectConnection) {
        await expect(result).rejects.toThrow('Connection validation failed');
        expect(deploy).not.toHaveBeenCalled();
        expect(secretOps.createSecret).toHaveBeenCalledTimes(1);
        return;
      }

      await result;

      const [dryRun, submission] = deploy.mock.calls;
      expect(dryRun[7]).toBe(true);
      expect(submission[7]).toBe(false);
      expect(dryRun[4]?.spec).toEqual(resource.spec);
      expect(submission[4]?.spec).toEqual(resource.spec);
      if (overrideConnection) {
        expect(secretOps.createSecret).not.toHaveBeenCalled();
        expect(dryRun[8]).toBeUndefined();
        expect(submission[8]).toBeUndefined();
        expect(
          submission[4]?.metadata.annotations?.[MetadataAnnotation.ConnectionName],
        ).toBeUndefined();
        return;
      }

      expect(secretOps.createSecret).toHaveBeenCalledTimes(2);
      const [connectionDryRun, connectionSubmission] = secretOps.createSecret.mock.calls;
      expect(connectionDryRun[1]).toEqual({ dryRun: true });
      expect(connectionDryRun[0].metadata.annotations?.['opendatahub.io/connection-hidden']).toBe(
        'true',
      );
      expect(connectionDryRun[0].metadata.name).toEqual(expect.any(String));
      if (isOCI) {
        expect(connectionSubmission[0].type).toBe('kubernetes.io/dockerconfigjson');
      }
      expect(dryRun[8]).toBe(connectionDryRun[0].metadata.name);
      expect(dryRun[4]?.metadata.annotations?.[MetadataAnnotation.ConnectionName]).toBeUndefined();
      expect(submission[8]).toBe(connectionSubmission[0].metadata.name);
      expect(submission[4]?.metadata.annotations?.[MetadataAnnotation.ConnectionName]).toBe(
        connectionSubmission[0].metadata.name,
      );
      expect(resource.metadata).not.toHaveProperty('annotations');
    },
  );

  it.each([undefined, 'yaml-connection'])(
    'should preserve a direct form URI or pass a submitted connection separately in the dry run: %s',
    async (connectionName) => {
      const wizardState = {
        project: { projectName: 'test-project' },
        modelLocationData: {
          data: connectionName
            ? undefined
            : {
                type: ModelLocationType.NEW,
                fieldValues: { URI: 'hf://org/model' },
                additionalFields: {},
              },
        },
        createConnectionData: { data: {} },
        huggingFaceApiKey: { data: { token: '' } },
      } as unknown as WizardFormData['state'];
      const annotations: Record<string, string> = connectionName
        ? { [MetadataAnnotation.ConnectionName]: connectionName }
        : {};
      const resource = {
        apiVersion: 'serving.kserve.io/v1alpha2',
        kind: 'LLMInferenceService',
        metadata: {
          name: 'yaml-model',
          namespace: 'test-project',
          annotations,
        },
        spec: { model: { uri: connectionName ? '' : 'hf://org/model' } },
      };
      const original = structuredClone(resource);
      const secretOps: jest.Mocked<SecretOps> = {
        createSecret: jest.fn(),
        getSecret: jest.fn(),
        deleteSecret: jest.fn(),
        patchSecretWithOwnerReference: jest.fn(),
        patchSecretWithProtocolAnnotation: jest.fn(),
      };
      const deploy = jest.fn(async (...args: Parameters<DeployExtension['deploy']>) => {
        const model = args[4];
        if (!model) {
          throw new Error('Expected the submitted model resource');
        }
        return { modelServingPlatformId: 'llmd-serving', model };
      });

      await deployModel(
        wizardState,
        {},
        secretOps,
        undefined,
        { platform: 'llmd-serving', isActive: true, priority: 0, deploy },
        undefined,
        resource,
      );

      expect(deploy).toHaveBeenCalledTimes(2);
      const [dryRun, submission] = deploy.mock.calls;
      expect(dryRun[7]).toBe(true);
      expect(dryRun[8]).toBe(connectionName);
      expect(dryRun[4]?.metadata.annotations?.[MetadataAnnotation.ConnectionName]).toBeUndefined();
      expect(submission[7]).toBe(false);
      expect(submission[4]).toEqual(original);
      expect(resource).toEqual(original);
      expect(secretOps.createSecret).not.toHaveBeenCalled();
      expect(secretOps.getSecret).not.toHaveBeenCalled();
    },
  );

  it.each([
    { formLocationType: ModelLocationType.EXISTING, connection: 'yaml-connection' },
    { formLocationType: ModelLocationType.NEW, connection: 'yaml-connection' },
    { formLocationType: ModelLocationType.EXISTING, connection: undefined },
    { formLocationType: ModelLocationType.NEW, connection: undefined },
    { formLocationType: ModelLocationType.NEW, connection: undefined, useBaseRef: true },
    {
      formLocationType: ModelLocationType.NEW,
      connection: undefined,
      useBaseRef: true,
      isUnnamed: true,
    },
  ])(
    'should use the submitted YAML (connection=$connection, baseRef=$useBaseRef) instead of $formLocationType form data (unnamed=$isUnnamed)',
    async ({ formLocationType, connection, useBaseRef, isUnnamed }) => {
      const formConnection = isUnnamed ? undefined : 'form-connection';
      const wizardState = {
        project: { projectName: 'test-project' },
        modelLocationData: {
          data: {
            type: formLocationType,
            connection: formConnection,
            fieldValues: { URI: 'https://example.com/form' },
            additionalFields: {},
          },
        },
        createConnectionData: { data: {} },
        huggingFaceApiKey: { data: { token: '' } },
      } as unknown as WizardFormData['state'];
      const resource = {
        apiVersion: 'serving.kserve.io/v1alpha2',
        kind: 'LLMInferenceService',
        metadata: {
          name: 'yaml-model',
          namespace: 'test-project',
          ...(connection && { annotations: { [MetadataAnnotation.ConnectionName]: connection } }),
        },
        spec: useBaseRef
          ? { baseRefs: [{ name: 'model-config' }] }
          : { model: { uri: connection ? '' : 'hf://org/model' } },
      };
      const modelAtEntry = {
        ...resource,
        metadata: {
          ...resource.metadata,
          annotations: formConnection
            ? { [MetadataAnnotation.ConnectionName]: formConnection }
            : undefined,
        },
        spec: { model: { uri: '' }, baseRefs: [{ name: 'runtime-config' }] },
      };
      const existingDeployment =
        useBaseRef && !isUnnamed
          ? {
              modelServingPlatformId: 'llmd-serving',
              model: {
                ...resource,
                metadata: {
                  ...resource.metadata,
                  annotations: { [MetadataAnnotation.ConnectionName]: 'form-connection' },
                },
                spec: { model: { uri: 's3://bucket/old-model' } },
              },
            }
          : undefined;
      const secretOps: jest.Mocked<SecretOps> = {
        createSecret: jest.fn(),
        getSecret: jest.fn(),
        deleteSecret: jest.fn(),
        patchSecretWithOwnerReference: jest.fn(),
        patchSecretWithProtocolAnnotation: jest.fn(),
      };
      const deploy = jest.fn(async (...args: Parameters<DeployExtension['deploy']>) => ({
        modelServingPlatformId: 'llmd-serving',
        model: args[4] ?? resource,
      }));

      await deployModel(
        wizardState,
        {},
        secretOps,
        formConnection,
        { platform: 'llmd-serving', isActive: true, priority: 0, deploy },
        existingDeployment,
        resource,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { modelAtEntry },
      );

      const [dryRun, submission] = deploy.mock.calls;
      expect(dryRun[7]).toBe(true);
      expect(submission[7]).toBe(false);
      for (const args of [dryRun, submission]) {
        expect(args[8]).toBe(connection);
        expect(args[4]).toEqual(resource);
      }
      Object.values(secretOps).forEach((operation) => expect(operation).not.toHaveBeenCalled());
    },
  );

  it.each([
    { formLocationType: ModelLocationType.PVC, previousUri: undefined },
    { formLocationType: ModelLocationType.EXISTING, previousUri: undefined },
    { formLocationType: ModelLocationType.PVC, previousUri: 'pvc://models/old-weights' },
  ])(
    'should submit a direct LLM-d PVC URI for $formLocationType when the previous URI is $previousUri without a connection',
    async ({ formLocationType, previousUri }) => {
      const uri = 'pvc://models/weights';
      const wizardState = {
        project: { projectName: 'test-project' },
        modelLocationData: {
          data: {
            type: formLocationType,
            fieldValues: { URI: uri },
            additionalFields: { pvcConnection: 'models' },
          },
        },
        createConnectionData: { data: {} },
        huggingFaceApiKey: { data: { token: '' } },
      } as unknown as WizardFormData['state'];
      const resource = {
        apiVersion: 'serving.kserve.io/v1alpha2',
        kind: 'LLMInferenceService',
        metadata: {
          name: 'pvc-model',
          namespace: 'test-project',
          annotations: {
            [MetadataAnnotation.ConnectionName]: 'stale-connection',
            'example.com/model': 'demo',
          },
        },
        spec: { model: { uri } },
      };
      const secretOps: jest.Mocked<SecretOps> = {
        createSecret: jest.fn(async (secret) => secret),
        getSecret: jest.fn(async (namespace, name) =>
          mockCustomSecretK8sResource({ name, namespace, data: {} }),
        ),
        deleteSecret: jest.fn(),
        patchSecretWithOwnerReference: jest.fn(),
        patchSecretWithProtocolAnnotation: jest.fn(),
      };
      const deploy = jest.fn(async (...args: Parameters<DeployExtension['deploy']>) => ({
        modelServingPlatformId: 'llmd-serving',
        model: args[4] ?? resource,
      }));
      const existingDeployment = previousUri
        ? {
            modelServingPlatformId: 'llmd-serving',
            model: {
              ...resource,
              metadata: { ...resource.metadata, annotations: {} },
              spec: { model: { uri: previousUri } },
            },
          }
        : undefined;

      await deployModel(
        wizardState,
        {},
        secretOps,
        'previous-connection',
        { platform: 'llmd-serving', isActive: true, priority: 0, deploy },
        existingDeployment,
        resource,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        formLocationType === ModelLocationType.EXISTING ? {} : undefined,
      );

      expect(secretOps.createSecret).not.toHaveBeenCalled();
      expect(secretOps.getSecret).not.toHaveBeenCalled();
      expect(deploy).toHaveBeenCalledTimes(2);
      const [dryRun, submission] = deploy.mock.calls;
      expect(dryRun[3]).toBe(existingDeployment);
      expect(submission[3]).toBe(existingDeployment);
      const expected = {
        ...resource,
        metadata: { ...resource.metadata, annotations: { 'example.com/model': 'demo' } },
      };
      expect(dryRun[4]).toEqual(expected);
      expect(dryRun[7]).toBe(true);
      expect(dryRun[8]).toBeUndefined();
      expect(submission[4]).toEqual(expected);
      expect(submission[7]).toBe(false);
      expect(submission[8]).toBeUndefined();
      expect(resource.metadata.annotations[MetadataAnnotation.ConnectionName]).toBe(
        'stale-connection',
      );
    },
  );

  describe.each([
    { source: 'Form', uri: 'pvc://models/weights', location: 'PVC location' },
    { source: 'YAML', uri: 'pvc://models/weights', location: 'PVC location' },
    { source: 'YAML', uri: 'hf://org/model', location: 'model URI' },
  ])('$source edits to a direct $location', ({ source, uri, location }) => {
    it.each([
      { name: 'saved S3', owned: false, previousUri: 's3://previous-bucket/model' },
      { name: 'deployment-owned S3', owned: true, previousUri: 's3://previous-bucket/model' },
      { name: 'saved URI', owned: false, previousUri: 'https://example.com/model' },
      { name: 'deployment-owned URI', owned: true, previousUri: 'https://example.com/model' },
      {
        name: 'legacy PVC with an unchanged URI',
        owned: true,
        previousUri: 'pvc://models/weights',
      },
    ])(
      'should reject a $name connection before any submit calls',
      async ({ owned, previousUri }) => {
        const previousConnection = mockCustomSecretK8sResource({
          name: owned ? 'deployment-connection' : 'saved-connection',
          namespace: 'test-project',
          data: {},
        });
        if (owned) {
          previousConnection.metadata.ownerReferences = [
            {
              apiVersion: 'serving.kserve.io/v1alpha2',
              kind: 'LLMInferenceService',
              name: 'pvc-model',
              uid: 'deployment-uid',
            },
          ];
        }
        const fromYaml = source === 'YAML';
        const wizardState = {
          project: { projectName: 'test-project' },
          modelLocationData: {
            data: fromYaml
              ? {
                  type: ModelLocationType.EXISTING,
                  connection: previousConnection.metadata.name,
                  fieldValues: {},
                  additionalFields: {},
                }
              : {
                  type: ModelLocationType.PVC,
                  fieldValues: { URI: uri },
                  additionalFields: { pvcConnection: 'models' },
                },
            selectedConnection: previousConnection,
          },
          createConnectionData: { data: {} },
          huggingFaceApiKey: { data: { token: '' } },
        } as unknown as WizardFormData['state'];
        const resource = {
          apiVersion: 'serving.kserve.io/v1alpha2',
          kind: 'LLMInferenceService',
          metadata: { name: 'pvc-model', namespace: 'test-project' },
          spec: { model: { uri } },
        };
        const existingDeployment = {
          modelServingPlatformId: 'llmd-serving',
          model: {
            ...resource,
            metadata: {
              ...resource.metadata,
              annotations: {
                [MetadataAnnotation.ConnectionName]: previousConnection.metadata.name,
              },
            },
            spec: { model: { uri: previousUri } },
          },
        };
        const secretOps: jest.Mocked<SecretOps> = {
          createSecret: jest.fn(),
          getSecret: jest.fn(),
          deleteSecret: jest.fn(),
          patchSecretWithOwnerReference: jest.fn(),
          patchSecretWithProtocolAnnotation: jest.fn(),
        };
        const deploy = jest.fn();
        const runPreDeploy = jest.fn();
        const runPostDeploy = jest.fn();

        await expect(
          deployModel(
            wizardState,
            {},
            secretOps,
            fromYaml ? previousConnection.metadata.name : undefined,
            { platform: 'llmd-serving', isActive: true, priority: 0, deploy },
            existingDeployment,
            resource,
            undefined,
            undefined,
            fromYaml && owned,
            undefined,
            undefined,
            runPreDeploy,
            runPostDeploy,
            fromYaml ? { modelAtEntry: existingDeployment.model } : undefined,
          ),
        ).rejects.toThrow(
          `This deployment uses a model connection and cannot be saved with a direct ${location}.`,
        );

        Object.values(secretOps).forEach((operation) => expect(operation).not.toHaveBeenCalled());
        expect(deploy).not.toHaveBeenCalled();
        expect(runPreDeploy).not.toHaveBeenCalled();
        expect(runPostDeploy).not.toHaveBeenCalled();
      },
    );
  });
});
