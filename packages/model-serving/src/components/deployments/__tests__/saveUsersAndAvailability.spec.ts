import { k8sGetResource, k8sPatchResource } from '@openshift/dynamic-plugin-sdk-utils';
import type { Deployment } from '../../../../extension-points';
import { saveUsersAndAvailability, type AvailabilityEditor } from '../saveUsersAndAvailability';

jest.mock('@openshift/dynamic-plugin-sdk-utils');

const getModel = jest.mocked(k8sGetResource);
const patchModel = jest.mocked(k8sPatchResource);

const createOptions = () => {
  const deployment: Deployment = {
    modelServingPlatformId: 'llmd-serving',
    model: {
      apiVersion: 'serving.kserve.io/v1alpha2',
      kind: 'LLMInferenceService',
      metadata: {
        name: 'model',
        namespace: 'project',
        uid: 'model-uid',
        resourceVersion: '1',
        labels: { 'opendatahub.io/genai-asset': 'false' },
      },
    },
  };
  const editor: AvailabilityEditor = {
    platform: deployment.modelServingPlatformId,
    model: {
      apiGroup: 'serving.kserve.io',
      apiVersion: 'v1alpha2',
      kind: 'LLMInferenceService',
      plural: 'llminferenceservices',
    },
    tokenAuthResource: 'llminferenceservices',
    apply: (model) => ({
      ...model,
      metadata: {
        ...model.metadata,
        labels: { ...model.metadata.labels, 'opendatahub.io/genai-asset': 'true' },
      },
    }),
  };
  return {
    deployment,
    editor,
    settings: { modelAvailability: { saveAsAiAsset: true } },
    applyFields: jest.fn().mockImplementation((model: Deployment) => model),
    runPreDeploy: jest.fn().mockResolvedValue(deployment),
    runPostDeploy: jest.fn().mockResolvedValue(undefined),
    canCreateRoleBindings: false,
    listSecrets: jest.fn().mockResolvedValue([]),
  };
};

describe('saveUsersAndAvailability', () => {
  beforeEach(() => jest.resetAllMocks());

  it('should only patch access changes against the latest deployment revision', async () => {
    const options = createOptions();
    const current = {
      ...options.deployment.model,
      metadata: {
        ...options.deployment.model.metadata,
        resourceVersion: '2',
        annotations: { 'openshift.io/description': 'Changed elsewhere' },
      },
    };
    getModel.mockResolvedValue(current);
    patchModel.mockResolvedValue(current);

    await saveUsersAndAvailability(options);

    expect(patchModel).toHaveBeenCalledTimes(2);
    expect(patchModel).toHaveBeenLastCalledWith(
      expect.objectContaining({
        patches: [
          { op: 'test', path: '/metadata/resourceVersion', value: '2' },
          { op: 'replace', path: '/metadata/labels/opendatahub.io~1genai-asset', value: 'true' },
        ],
      }),
    );
    expect(options.listSecrets).not.toHaveBeenCalled();
  });

  it('should reject a conflicting change to an access field before any writes', async () => {
    const options = createOptions();
    getModel.mockResolvedValue({
      ...options.deployment.model,
      metadata: {
        ...options.deployment.model.metadata,
        resourceVersion: '2',
        labels: { 'opendatahub.io/genai-asset': 'another-value' },
      },
    });

    await expect(saveUsersAndAvailability(options)).rejects.toThrow(
      'These settings changed while you were editing',
    );
    expect(patchModel).not.toHaveBeenCalled();
    expect(options.runPreDeploy).not.toHaveBeenCalled();
  });

  it('should propagate a MaaS update error after the model patch', async () => {
    const options = createOptions();
    getModel.mockResolvedValue(options.deployment.model);
    patchModel.mockResolvedValue(options.deployment.model);
    options.runPostDeploy
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('MaaS update failed'));

    await expect(saveUsersAndAvailability(options)).rejects.toThrow('MaaS update failed');
    expect(patchModel).toHaveBeenCalledTimes(2);
  });
});
