import { k8sGetResource, k8sPatchResource } from '@openshift/dynamic-plugin-sdk-utils';
import { assembleSecretSA, replaceSecret } from '@odh-dashboard/k8s-core/api/secrets';
import { K8sStatusError } from '@odh-dashboard/k8s-core';
import { mock404Error } from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import type { Deployment } from '../../../../extension-points';
import { setUpTokenAuth } from '../../../concepts/auth';
import { saveUsersAndAvailability, type AvailabilityEditor } from '../saveUsersAndAvailability';

jest.mock('@openshift/dynamic-plugin-sdk-utils');
jest.mock('@odh-dashboard/k8s-core/api/secrets', () => ({
  ...jest.requireActual('@odh-dashboard/k8s-core/api/secrets'),
  replaceSecret: jest.fn(),
}));
jest.mock('../../../concepts/auth', () => ({
  ...jest.requireActual('../../../concepts/auth'),
  setUpTokenAuth: jest.fn(),
}));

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
    canEditTokenAuthentication: false,
    listSecrets: jest.fn().mockResolvedValue([]),
  };
};

describe('saveUsersAndAvailability', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(setUpTokenAuth).mockResolvedValue(undefined);
  });

  it('should guard access fields, model identity, and termination without testing the resource version', async () => {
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
          { op: 'test', path: '/metadata/uid', value: 'model-uid' },
          { op: 'test', path: '/metadata/deletionTimestamp', value: null },
          { op: 'test', path: '/metadata/labels/opendatahub.io~1genai-asset', value: 'false' },
          { op: 'replace', path: '/metadata/labels/opendatahub.io~1genai-asset', value: 'true' },
        ],
      }),
    );
    expect(options.listSecrets).not.toHaveBeenCalled();
  });

  it('should guard existing token authentication on an audience-only save without token permissions', async () => {
    const options = createOptions();
    const { model } = options.deployment;
    model.metadata.annotations = { 'security.opendatahub.io/enable-auth': 'true' };
    getModel.mockResolvedValue(model);
    patchModel.mockResolvedValue(model);

    await saveUsersAndAvailability({
      ...options,
      settings: { ...options.settings, requireTokenAuthentication: true },
    });

    expect(patchModel).toHaveBeenLastCalledWith(
      expect.objectContaining({
        patches: expect.arrayContaining([
          {
            op: 'test',
            path: '/metadata/annotations/security.opendatahub.io~1enable-auth',
            value: 'true',
          },
        ]),
      }),
    );
    expect(options.listSecrets).not.toHaveBeenCalled();
    expect(setUpTokenAuth).not.toHaveBeenCalled();
  });

  it('should retry deleting the MaaSModelRef when the first save already enabled auth', async () => {
    const options = createOptions();
    const { model } = options.deployment;
    const authAnnotation = 'security.opendatahub.io/enable-auth';
    model.metadata.annotations = { 'openshift.io/display-name': 'Model' };
    const editor: AvailabilityEditor = {
      ...options.editor,
      apply: (current, settings) => {
        const updated = options.editor.apply(current, settings);
        return {
          ...updated,
          metadata: {
            ...updated.metadata,
            annotations: { ...updated.metadata.annotations, [authAnnotation]: 'true' },
          },
        };
      },
    };
    const settings = { ...options.settings, requireTokenAuthentication: true };
    const saved = editor.apply(model, settings);
    getModel.mockResolvedValueOnce(model).mockResolvedValueOnce(saved);
    patchModel.mockResolvedValue(saved);
    options.runPostDeploy
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('MaaSModelRef deletion failed'));
    const save = () => saveUsersAndAvailability({ ...options, editor, settings });

    await expect(save()).rejects.toThrow('MaaSModelRef deletion failed');
    await expect(save()).resolves.toBeUndefined();

    expect(patchModel).toHaveBeenCalledTimes(2);
    expect(options.runPostDeploy).toHaveBeenCalledTimes(4);
    expect(options.runPostDeploy).toHaveBeenLastCalledWith(
      { ...options.deployment, model: saved },
      options.deployment,
    );
    expect(setUpTokenAuth).not.toHaveBeenCalled();
  });

  it('should guard a previously absent access field without testing other metadata', async () => {
    const options = createOptions();
    const { model } = options.deployment;
    model.metadata.labels = { 'opendatahub.io/dashboard': 'true' };
    getModel.mockResolvedValue(model);
    patchModel.mockResolvedValue(model);

    await saveUsersAndAvailability(options);

    expect(patchModel).toHaveBeenLastCalledWith(
      expect.objectContaining({
        patches: [
          { op: 'test', path: '/metadata/uid', value: 'model-uid' },
          { op: 'test', path: '/metadata/deletionTimestamp', value: null },
          { op: 'test', path: '/metadata/labels/opendatahub.io~1genai-asset', value: null },
          { op: 'add', path: '/metadata/labels/opendatahub.io~1genai-asset', value: 'true' },
        ],
      }),
    );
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

  it('should omit token changes from the model patch when token edits are unauthorized', async () => {
    const options = createOptions();
    const { model } = options.deployment;
    model.metadata.annotations = { 'security.opendatahub.io/enable-auth': 'true' };
    const apply = jest.fn(options.editor.apply);
    getModel.mockResolvedValue(model);
    patchModel.mockResolvedValue(model);

    await saveUsersAndAvailability({
      ...options,
      editor: { ...options.editor, apply },
      settings: { ...options.settings, tokenAuthentication: [] },
    });

    expect(apply).toHaveBeenCalledWith(model, {
      modelAvailability: options.settings.modelAvailability,
      tokenAuthentication: undefined,
    });
    expect(options.listSecrets).not.toHaveBeenCalled();
    expect(setUpTokenAuth).not.toHaveBeenCalled();
  });

  it('should report that a removed deployment is unavailable before writing', async () => {
    const options = createOptions();
    getModel.mockRejectedValue(new K8sStatusError(mock404Error({})));

    await expect(saveUsersAndAvailability(options)).rejects.toThrow(
      'This deployment is no longer available for editing.',
    );
    expect(patchModel).not.toHaveBeenCalled();
    expect(options.runPreDeploy).not.toHaveBeenCalled();
  });

  it('should reject a token secret that was replaced while the form was open', async () => {
    const options = createOptions();
    const secret = assembleSecretSA('existing', 'model-sa', 'project');
    getModel.mockResolvedValue(options.deployment.model);
    options.listSecrets.mockResolvedValue([
      { ...secret, metadata: { ...secret.metadata, uid: 'replacement' } },
    ]);

    await expect(
      saveUsersAndAvailability({
        ...options,
        canEditTokenAuthentication: true,
        existingAuthTokens: [{ ...secret, metadata: { ...secret.metadata, uid: 'original' } }],
        settings: {
          tokenAuthentication: [
            { uuid: 'original', displayName: 'existing', k8sName: secret.metadata.name },
          ],
        },
      }),
    ).rejects.toThrow('The deployment tokens changed while you were editing.');
    expect(patchModel).not.toHaveBeenCalled();
    expect(setUpTokenAuth).not.toHaveBeenCalled();
  });

  it('should reuse its token secret and retry the MaaS update after a partial save', async () => {
    const options = createOptions();
    const token = { uuid: 'new-token', displayName: 'new-token' };
    const secret = assembleSecretSA(token.displayName, 'model-sa', 'project');
    const savedModel = {
      ...options.deployment.model,
      metadata: {
        ...options.deployment.model.metadata,
        resourceVersion: '2',
        labels: { 'opendatahub.io/genai-asset': 'true' },
      },
    };
    getModel.mockResolvedValueOnce(options.deployment.model).mockResolvedValueOnce(savedModel);
    patchModel.mockResolvedValue(savedModel);
    options.listSecrets.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        ...secret,
        metadata: {
          ...secret.metadata,
          ownerReferences: [
            {
              uid: 'model-uid',
              apiVersion: savedModel.apiVersion,
              kind: savedModel.kind,
              name: savedModel.metadata.name,
            },
          ],
        },
      },
    ]);
    options.runPostDeploy
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('MaaS update failed'));
    const save = () =>
      saveUsersAndAvailability({
        ...options,
        canEditTokenAuthentication: true,
        settings: { ...options.settings, tokenAuthentication: [token] },
      });

    await expect(save()).rejects.toThrow('MaaS update failed');
    expect(setUpTokenAuth).toHaveBeenLastCalledWith(
      [token],
      'model',
      'project',
      true,
      savedModel,
      'llminferenceservices',
      [],
      { dryRun: false },
    );
    await expect(save()).resolves.toBeUndefined();

    expect(patchModel).toHaveBeenCalledTimes(2);
    expect(options.runPostDeploy).toHaveBeenCalledTimes(4);
    expect(setUpTokenAuth).toHaveBeenCalledTimes(2);
  });

  it('should only replace the existing Secret that was renamed', async () => {
    const options = createOptions();
    const { model } = options.deployment;
    const unchanged = assembleSecretSA('unchanged', 'model-sa', 'project');
    const secret = assembleSecretSA('original', 'model-sa', 'project');
    const original = {
      ...secret,
      metadata: { ...secret.metadata, uid: 'original-token', resourceVersion: '2' },
      data: { token: 'dGVzdC10b2tlbg==' },
    };
    const renamed = { uuid: 'renamed', k8sName: original.metadata.name, displayName: 'new name' };
    getModel.mockResolvedValue(model);
    patchModel.mockResolvedValue(model);
    jest.mocked(replaceSecret).mockResolvedValue(original);
    options.listSecrets.mockResolvedValue([unchanged, original]);

    await saveUsersAndAvailability({
      ...options,
      canEditTokenAuthentication: true,
      existingAuthTokens: [unchanged, original],
      settings: {
        ...options.settings,
        tokenAuthentication: [
          { uuid: 'unchanged', k8sName: unchanged.metadata.name, displayName: 'unchanged' },
          renamed,
        ],
      },
    });

    expect(setUpTokenAuth).not.toHaveBeenCalled();
    const expected = {
      ...original,
      metadata: {
        ...original.metadata,
        annotations: { ...original.metadata.annotations, 'openshift.io/display-name': 'new name' },
      },
    };
    expect(replaceSecret).toHaveBeenCalledTimes(2);
    expect(replaceSecret).toHaveBeenNthCalledWith(1, expected, { dryRun: true });
    expect(replaceSecret).toHaveBeenNthCalledWith(2, expected, { dryRun: false });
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
