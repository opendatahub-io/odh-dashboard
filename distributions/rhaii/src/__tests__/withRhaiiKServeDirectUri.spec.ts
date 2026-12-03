import { MetadataAnnotation } from '@odh-dashboard/k8s-core';
import { deployKServeDeployment } from '@odh-dashboard/kserve/deploy';
import type { KServeDeployment } from '@odh-dashboard/kserve/types';
import {
  isModelServingDeploy,
  type ModelServingDeploy,
} from '@odh-dashboard/model-serving/extension-points/deployment-wizard';
import { mockInferenceServiceK8sResource } from '@odh-dashboard/model-serving/__mocks__/mockInferenceServiceK8sResource';
import {
  ModelLocationType,
  type ModelLocationData,
  type WizardFormData,
} from '@odh-dashboard/model-serving/shared/types/form-data';
import {
  k8sCreateResource,
  k8sPatchResource,
  k8sUpdateResource,
} from '@openshift/dynamic-plugin-sdk-utils';
import { createUriConnectionType } from '../context/uriConnectionType';
import { withRhaiiKServeDirectUri } from '../withRhaiiKServeDirectUri';

jest.mock('@openshift/dynamic-plugin-sdk-utils', () => ({
  ...jest.requireActual('@openshift/dynamic-plugin-sdk-utils'),
  k8sCreateResource: jest.fn(),
  k8sUpdateResource: jest.fn(),
  k8sPatchResource: jest.fn(),
}));

const oldUri = 's3://model-bucket/old-model';
const newUri = 's3://model-bucket/replacement';
const newConnection = 'replacement-connection';

const getDeploy = async () => {
  const extension = withRhaiiKServeDirectUri({
    type: 'model-serving.deployment/deploy',
    properties: {
      platform: 'kserve',
      isActive: true,
      priority: 0,
      deploy: async () => deployKServeDeployment,
    },
  } satisfies ModelServingDeploy<KServeDeployment>);
  if (!isModelServingDeploy<KServeDeployment>(extension)) {
    throw new Error('Expected a KServe deploy extension');
  }
  return extension.properties.deploy();
};

const wizardState = (location?: ModelLocationData): WizardFormData['state'] =>
  ({
    k8sNameDesc: {
      data: { name: 'Test model', k8sName: { value: 'test-model' }, description: '' },
    },
    modelLocationData: { data: location },
    createConnectionData: { data: { saveConnection: false, hideFields: true } },
    modelType: { data: undefined },
    hardwareProfileConfig: { formData: {} },
    modelFormatState: { modelFormat: undefined },
    externalRoute: { data: false },
    tokenAuthentication: { data: [] },
    numReplicas: { data: 1 },
    runtimeArgs: { data: undefined },
    environmentVariables: { data: undefined },
    modelAvailability: { data: undefined },
    huggingFaceApiKey: { data: undefined },
    canCreateRoleBindings: false,
  } as unknown as WizardFormData['state']);

const directUri = (uri = newUri): ModelLocationData => ({
  type: ModelLocationType.NEW,
  connectionTypeObject: createUriConnectionType('dashboard'),
  fieldValues: { URI: uri },
  additionalFields: {},
});

describe('withRhaiiKServeDirectUri', () => {
  const existingDeployment = (): KServeDeployment => ({
    modelServingPlatformId: 'kserve',
    model: mockInferenceServiceK8sResource({
      name: 'test-model',
      namespace: 'test-project',
      storageUri: oldUri,
    }),
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([true, false])(
    'should create an InferenceService with the trimmed direct URI when dry run is %s',
    async (dryRun) => {
      const uri = 'hf://org/model';
      const deploy = await getDeploy();
      jest.mocked(k8sCreateResource).mockResolvedValue(existingDeployment().model);

      await deploy(
        wizardState(directUri(`  ${uri}  `)),
        {},
        'test-project',
        undefined,
        undefined,
        undefined,
        undefined,
        dryRun,
        dryRun ? undefined : newConnection,
      );

      expect(k8sCreateResource).toHaveBeenCalledTimes(1);
      const [request] = jest.mocked(k8sCreateResource).mock.calls[0];
      expect(request.queryOptions?.queryParams?.dryRun).toBe(dryRun ? 'All' : undefined);
      expect(request.resource).toMatchObject({
        spec: { predictor: { model: { storageUri: uri } } },
      });
      expect(request.resource.metadata?.annotations?.[MetadataAnnotation.ConnectionName]).toBe(
        dryRun ? undefined : newConnection,
      );
    },
  );

  it.each([true, false])(
    'should send the replacement URI with dry run set to %s',
    async (dryRun) => {
      const existing = existingDeployment();
      const deploy = await getDeploy();
      jest.mocked(k8sUpdateResource).mockResolvedValue(existing.model);
      const applyWizardFields = jest.fn((deployment: KServeDeployment) => deployment);

      await deploy(
        wizardState(directUri()),
        {},
        'test-project',
        existing,
        undefined,
        undefined,
        undefined,
        dryRun,
        dryRun ? undefined : newConnection,
        undefined,
        undefined,
        applyWizardFields,
      );

      const [request] = jest.mocked(k8sUpdateResource).mock.calls[0];
      expect(request.queryOptions?.queryParams?.dryRun).toBe(dryRun ? 'All' : undefined);
      expect(request.resource).toMatchObject({
        spec: { predictor: { model: { storageUri: newUri } } },
      });
      if (!dryRun) {
        expect(request.resource.metadata?.annotations?.[MetadataAnnotation.ConnectionName]).toBe(
          newConnection,
        );
      }
      expect(applyWizardFields).toHaveBeenCalledTimes(1);
      expect(existing.model.spec.predictor.model?.storageUri).toBe(oldUri);
    },
  );

  it('should patch the old URI when overwriting a deployment', async () => {
    const existing = existingDeployment();
    const deploy = await getDeploy();
    jest.mocked(k8sPatchResource).mockResolvedValue(existing.model);

    await deploy(
      wizardState(directUri()),
      {},
      'test-project',
      existing,
      undefined,
      undefined,
      undefined,
      false,
      newConnection,
      true,
    );

    expect(jest.mocked(k8sPatchResource).mock.calls[0][0].patches).toContainEqual({
      op: 'replace',
      path: '/spec/predictor/model/storageUri',
      value: newUri,
    });
  });

  it('should replace a structured storage path when selecting a direct URI', async () => {
    const existing = existingDeployment();
    existing.model.spec.predictor.model = { storage: { path: 'old/model' } };
    const deploy = await getDeploy();
    jest.mocked(k8sUpdateResource).mockResolvedValue(existing.model);
    const applyWizardFields = jest.fn((deployment: KServeDeployment) => deployment);

    await deploy(
      wizardState(directUri()),
      {},
      'test-project',
      existing,
      undefined,
      undefined,
      undefined,
      false,
      newConnection,
      undefined,
      undefined,
      applyWizardFields,
    );

    const [updated] = applyWizardFields.mock.calls[0];
    expect(updated.model.spec.predictor.model?.storage).toBeUndefined();
    expect(updated.model.spec.predictor.model?.storageUri).toBe(newUri);
  });

  it('should keep the existing URI when editing without changing the location', async () => {
    const existing = existingDeployment();
    const deploy = await getDeploy();
    jest.mocked(k8sUpdateResource).mockResolvedValue(existing.model);

    await deploy(wizardState(), {}, 'test-project', existing);

    expect(k8sUpdateResource).toHaveBeenCalledWith(
      expect.objectContaining({
        resource: expect.objectContaining({
          spec: expect.objectContaining({
            predictor: expect.objectContaining({
              model: expect.objectContaining({ storageUri: oldUri }),
            }),
          }),
        }),
      }),
    );
  });
});
