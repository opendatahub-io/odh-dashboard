import {
  k8sDeleteResource,
  K8sStatusError as SdkK8sStatusError,
} from '@openshift/dynamic-plugin-sdk-utils';
import { K8sStatusError } from '@odh-dashboard/k8s-core';
import { mockLLMInferenceServiceK8sResource } from '@odh-dashboard/llmd-serving/__mocks__/mockLLMInferenceServiceK8sResource';
import { deleteDeployment } from '../LLMdDeployment';
import {
  LLMInferenceServiceConfigModel,
  LLMInferenceServiceModel,
  TOPOLOGY_CONFIG_REF_ANNOTATION,
  ACCELERATOR_CONFIG_REF_ANNOTATION,
  type LLMdDeployment,
  type LLMInferenceServiceKind,
} from '../../types';

jest.mock('@openshift/dynamic-plugin-sdk-utils', () => ({
  ...jest.requireActual('@openshift/dynamic-plugin-sdk-utils'),
  k8sDeleteResource: jest.fn(),
}));

const mockK8sDeleteResource = jest.mocked(k8sDeleteResource);

const DEPLOYMENT_NAME = 'test-llm-inference-service';
const NAMESPACE = 'test-project';

const makeDeployment = (
  overrides?: Partial<{
    baseRefs: LLMInferenceServiceKind['spec']['baseRefs'];
    annotations: Record<string, string>;
  }>,
): LLMdDeployment => {
  const model = mockLLMInferenceServiceK8sResource({
    additionalAnnotations: overrides?.annotations,
  });
  if (overrides?.baseRefs) {
    model.spec.baseRefs = overrides.baseRefs;
  }
  return { modelServingPlatformId: 'llmd-serving', model };
};

/** The names passed to k8sDeleteResource, grouped by the model they were deleted from. */
const deletedNames = (
  model: typeof LLMInferenceServiceConfigModel | typeof LLMInferenceServiceModel,
) =>
  mockK8sDeleteResource.mock.calls
    .filter(([options]) => options.model === model)
    .map(([options]) => options.queryOptions?.name);

const k8sStatusError = (
  code: number,
  ErrorClass: typeof K8sStatusError | typeof SdkK8sStatusError = K8sStatusError,
) =>
  new ErrorClass({
    apiVersion: 'v1',
    kind: 'Status',
    status: 'Failure',
    code,
    message: 'error',
    reason: 'Error',
  });

describe('deleteDeployment', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockK8sDeleteResource.mockResolvedValue({ kind: 'Status', status: 'Success' });
  });

  it.each([403, 409, 500])(
    'should retain configuration copies when primary deletion fails with %s',
    async (code) => {
      const denied = k8sStatusError(code);
      mockK8sDeleteResource.mockImplementation((options) =>
        options.model === LLMInferenceServiceModel
          ? Promise.reject(denied)
          : Promise.resolve({ kind: 'Status', status: 'Success' }),
      );
      await expect(
        deleteDeployment(makeDeployment({ baseRefs: [{ name: DEPLOYMENT_NAME }] })),
      ).rejects.toBe(denied);
      expect(deletedNames(LLMInferenceServiceConfigModel)).toEqual([]);
    },
  );

  it('should clean up configuration copies when the primary resource is already absent', async () => {
    mockK8sDeleteResource.mockImplementation((options) =>
      options.model === LLMInferenceServiceModel
        ? Promise.reject(k8sStatusError(404))
        : Promise.resolve({ kind: 'Status', status: 'Success' }),
    );
    const topology = `${DEPLOYMENT_NAME}-topology`;
    await expect(
      deleteDeployment(
        makeDeployment({
          baseRefs: [{ name: DEPLOYMENT_NAME }, { name: topology }],
          annotations: { [TOPOLOGY_CONFIG_REF_ANNOTATION]: topology },
        }),
      ),
    ).resolves.toBeUndefined();
    expect(deletedNames(LLMInferenceServiceConfigModel)).toEqual([DEPLOYMENT_NAME, topology]);
  });

  it.each([
    { transport: 'dashboard', ErrorClass: K8sStatusError },
    { transport: 'RHAII SDK', ErrorClass: SdkK8sStatusError },
  ])('should retry config cleanup with the $transport error', async ({ ErrorClass }) => {
    const topology = `${DEPLOYMENT_NAME}-topology`;
    const accelerator = `${DEPLOYMENT_NAME}-accelerator`;
    const remainingConfigs = new Set([DEPLOYMENT_NAME, topology, accelerator]);
    let primaryExists = true;
    let failTopology = true;
    const unavailable = k8sStatusError(503, ErrorClass);
    mockK8sDeleteResource.mockImplementation(async ({ model, queryOptions }) => {
      if (model === LLMInferenceServiceModel) {
        if (!primaryExists) throw k8sStatusError(404, ErrorClass);
        primaryExists = false;
      } else {
        const configName = queryOptions?.name ?? '';
        if (configName === topology && failTopology) {
          failTopology = false;
          throw unavailable;
        }
        if (!remainingConfigs.delete(configName)) throw k8sStatusError(404, ErrorClass);
      }
      return { kind: 'Status', status: 'Success' };
    });
    const deployment = makeDeployment({
      baseRefs: [{ name: DEPLOYMENT_NAME }, { name: topology }, { name: accelerator }],
      annotations: {
        [TOPOLOGY_CONFIG_REF_ANNOTATION]: topology,
        [ACCELERATOR_CONFIG_REF_ANNOTATION]: accelerator,
      },
    });

    await expect(deleteDeployment(deployment)).rejects.toMatchObject({
      message: expect.stringContaining(
        'Model deletion was accepted, but configuration cleanup failed.',
      ),
      cause: unavailable,
    });
    expect(remainingConfigs).toEqual(new Set([topology]));
    await expect(deleteDeployment(deployment)).resolves.toBeUndefined();
    expect(remainingConfigs.size).toBe(0);
    expect(deletedNames(LLMInferenceServiceModel)).toHaveLength(2);
    expect(deletedNames(LLMInferenceServiceConfigModel)).toEqual([
      DEPLOYMENT_NAME,
      topology,
      accelerator,
      DEPLOYMENT_NAME,
      topology,
      accelerator,
    ]);
  });

  it('should delete only the deployment when it references no configs', async () => {
    await deleteDeployment(makeDeployment());

    expect(deletedNames(LLMInferenceServiceModel)).toEqual([DEPLOYMENT_NAME]);
    expect(deletedNames(LLMInferenceServiceConfigModel)).toEqual([]);
    expect(mockK8sDeleteResource).toHaveBeenCalledWith(
      expect.objectContaining({
        model: LLMInferenceServiceModel,
        queryOptions: expect.objectContaining({ name: DEPLOYMENT_NAME, ns: NAMESPACE }),
      }),
    );
  });

  it('should delete the accelerator config that shares the deployment name', async () => {
    await deleteDeployment(makeDeployment({ baseRefs: [{ name: DEPLOYMENT_NAME }] }));

    expect(deletedNames(LLMInferenceServiceModel)).toEqual([DEPLOYMENT_NAME]);
    expect(deletedNames(LLMInferenceServiceConfigModel)).toEqual([DEPLOYMENT_NAME]);
  });

  it('should delete the local topology config copy named by the annotation', async () => {
    const localConfigName = `${DEPLOYMENT_NAME}-multi-node-config`;
    await deleteDeployment(
      makeDeployment({
        baseRefs: [{ name: localConfigName }],
        annotations: { [TOPOLOGY_CONFIG_REF_ANNOTATION]: localConfigName },
      }),
    );

    expect(deletedNames(LLMInferenceServiceModel)).toEqual([DEPLOYMENT_NAME]);
    expect(deletedNames(LLMInferenceServiceConfigModel)).toEqual([localConfigName]);
    expect(mockK8sDeleteResource).toHaveBeenCalledWith(
      expect.objectContaining({
        model: LLMInferenceServiceConfigModel,
        queryOptions: expect.objectContaining({ name: localConfigName, ns: NAMESPACE }),
      }),
    );
  });

  it('should delete both the accelerator config and the local topology config copy', async () => {
    const localConfigName = `${DEPLOYMENT_NAME}-multi-node-config`;
    await deleteDeployment(
      makeDeployment({
        baseRefs: [{ name: DEPLOYMENT_NAME }, { name: localConfigName }],
        annotations: { [TOPOLOGY_CONFIG_REF_ANNOTATION]: localConfigName },
      }),
    );

    expect(deletedNames(LLMInferenceServiceConfigModel)).toEqual([
      DEPLOYMENT_NAME,
      localConfigName,
    ]);
  });

  it('should not delete the same config twice when the annotation matches the deployment name', async () => {
    await deleteDeployment(
      makeDeployment({
        baseRefs: [{ name: DEPLOYMENT_NAME }],
        annotations: { [TOPOLOGY_CONFIG_REF_ANNOTATION]: DEPLOYMENT_NAME },
      }),
    );

    expect(deletedNames(LLMInferenceServiceConfigModel)).toEqual([DEPLOYMENT_NAME]);
  });

  it('should dry-run all copied configurations and avoid deleting the model if one is denied', async () => {
    const deployment = makeDeployment({
      baseRefs: [{ name: DEPLOYMENT_NAME }],
      annotations: { [TOPOLOGY_CONFIG_REF_ANNOTATION]: 'topology-config' },
    });
    mockK8sDeleteResource
      .mockResolvedValueOnce({ kind: 'Status', status: 'Success' })
      .mockRejectedValueOnce(k8sStatusError(403));

    await expect(deleteDeployment(deployment, { preflightRelatedResources: true })).rejects.toThrow(
      'Configuration deletion dry run failed.',
    );
    expect(deletedNames(LLMInferenceServiceConfigModel)).toEqual([
      DEPLOYMENT_NAME,
      'topology-config',
    ]);
    for (const [options] of mockK8sDeleteResource.mock.calls) {
      expect(options.queryOptions?.queryParams).toEqual(expect.objectContaining({ dryRun: 'All' }));
    }
    expect(deletedNames(LLMInferenceServiceModel)).toEqual([]);
  });

  it('should preflight the config once before deleting the model and the config', async () => {
    await deleteDeployment(makeDeployment({ baseRefs: [{ name: DEPLOYMENT_NAME }] }), {
      preflightRelatedResources: true,
    });
    expect(
      mockK8sDeleteResource.mock.calls.map(([options]) => [
        options.model.plural,
        options.queryOptions?.queryParams?.dryRun,
      ]),
    ).toEqual([
      [LLMInferenceServiceConfigModel.plural, 'All'],
      [LLMInferenceServiceModel.plural, undefined],
      [LLMInferenceServiceConfigModel.plural, undefined],
    ]);
  });

  it('should leave the configurations in place if Kubernetes rejects the model deletion', async () => {
    mockK8sDeleteResource.mockRejectedValueOnce(k8sStatusError(403));
    await expect(
      deleteDeployment(makeDeployment({ baseRefs: [{ name: DEPLOYMENT_NAME }] })),
    ).rejects.toBeInstanceOf(K8sStatusError);
    expect(deletedNames(LLMInferenceServiceConfigModel)).toEqual([]);
  });

  it('should delete the local accelerator config copy named by the annotation', async () => {
    const localConfigName = `${DEPLOYMENT_NAME}-rocm`;
    await deleteDeployment(
      makeDeployment({
        baseRefs: [{ name: localConfigName }],
        annotations: { [ACCELERATOR_CONFIG_REF_ANNOTATION]: localConfigName },
      }),
    );

    expect(deletedNames(LLMInferenceServiceModel)).toEqual([DEPLOYMENT_NAME]);
    expect(deletedNames(LLMInferenceServiceConfigModel)).toEqual([localConfigName]);
    expect(mockK8sDeleteResource).toHaveBeenCalledWith(
      expect.objectContaining({
        model: LLMInferenceServiceConfigModel,
        queryOptions: expect.objectContaining({ name: localConfigName, ns: NAMESPACE }),
      }),
    );
  });

  it('should not block deletion when the topology config is not found', async () => {
    const localConfigName = `${DEPLOYMENT_NAME}-multi-node-config`;
    mockK8sDeleteResource.mockImplementation((options) =>
      options.queryOptions?.name === localConfigName
        ? Promise.reject(k8sStatusError(404))
        : Promise.resolve({ kind: 'Status', status: 'Success' }),
    );

    await expect(
      deleteDeployment(
        makeDeployment({
          baseRefs: [{ name: localConfigName }],
          annotations: { [TOPOLOGY_CONFIG_REF_ANNOTATION]: localConfigName },
        }),
      ),
    ).resolves.toBeUndefined();

    expect(deletedNames(LLMInferenceServiceModel)).toEqual([DEPLOYMENT_NAME]);
  });

  it('should propagate non-404 errors from the topology config deletion', async () => {
    const localConfigName = `${DEPLOYMENT_NAME}-multi-node-config`;
    mockK8sDeleteResource.mockImplementation((options) =>
      options.queryOptions?.name === localConfigName
        ? Promise.reject(k8sStatusError(403))
        : Promise.resolve({ kind: 'Status', status: 'Success' }),
    );

    await expect(
      deleteDeployment(
        makeDeployment({
          baseRefs: [{ name: localConfigName }],
          annotations: { [TOPOLOGY_CONFIG_REF_ANNOTATION]: localConfigName },
        }),
      ),
    ).rejects.toThrow('Model deletion was accepted, but configuration cleanup failed.');
  });
});
