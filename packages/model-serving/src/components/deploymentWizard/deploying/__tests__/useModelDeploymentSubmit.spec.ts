import { act, renderHook } from '@testing-library/react';
import type { SecretKind } from '@odh-dashboard/k8s-core';
import { useModelDeploymentNotification } from '../../../../concepts/useModelDeploymentNotification';
import { mockDeploymentWizardState } from '../../../../__tests__/mockUtils';
import { useDeployMethod } from '../useDeployMethod';
import { useWizardFieldApply } from '../../useWizardFieldApply';
import { useWizardFieldPreDeploy } from '../useWizardFieldPreDeploy';
import { useWizardFieldPostDeploy } from '../useWizardFieldPostDeploy';
import { useModelDeploymentSubmit } from '../useModelDeploymentSubmit';
import {
  handleConnectionCreation,
  handleSecretOwnerReferencePatch,
} from '../../../../concepts/connectionUtils';

jest.mock('@odh-dashboard/plugin-core');
jest.mock('../../../../concepts/useModelDeploymentNotification');
jest.mock('../useDeployMethod');
jest.mock('../../useWizardFieldApply');
jest.mock('../useWizardFieldPreDeploy');
jest.mock('../useWizardFieldPostDeploy');
jest.mock('../../../../concepts/connectionUtils');
jest.mock('../../../../shared/tracking/useModelDeployedTracking', () => ({
  useModelDeployedTracking: () => ({ fireModelDeployedTracking: jest.fn() }),
}));

const watchDeployment = jest.fn();
const exitWizard = jest.fn();

type DeployExtension = NonNullable<ReturnType<typeof useDeployMethod>['deployMethod']>;
type DeployFn = DeployExtension['properties']['deploy'];

const mockHandleConnectionCreation = handleConnectionCreation as jest.MockedFunction<
  typeof handleConnectionCreation
>;

const mockDeploy = jest.fn(
  async (...args: Parameters<DeployFn>): Promise<Awaited<ReturnType<DeployFn>>> => {
    const model = args[4];
    if (!model) {
      throw new Error('Expected deploy call to include a model resource');
    }
    return { modelServingPlatformId: 'llmd-serving', model };
  },
);

const configureReadiness = (pending?: string, kueueEnabled = true) => {
  jest.mocked(useModelDeploymentNotification).mockReturnValue({
    watchDeployment,
    loaded: pending !== 'notification',
    kueueEnabled,
  });
  jest.mocked(useDeployMethod).mockReturnValue({
    deployMethodLoaded: pending !== 'method',
    deployMethodErrors: [],
    deployMethod: {
      type: 'model-serving.deployment/deploy',
      properties: {
        platform: 'llmd-serving',
        isActive: true,
        priority: 1,
        supportsOverwrite: true,
        deploy: mockDeploy,
      },
    } as DeployExtension,
  });
  jest.mocked(useWizardFieldApply).mockReturnValue({
    applyAllFieldDataFn: jest.fn(),
    applyExtensionsLoaded: pending !== 'apply',
    applyExtensionErrors: [],
  });
  jest.mocked(useWizardFieldPreDeploy).mockReturnValue({
    runPreDeploy: jest.fn(),
    preDeployExtensionsLoaded: pending !== 'preDeploy',
  });
  jest.mocked(useWizardFieldPostDeploy).mockReturnValue({
    runPostDeploy: jest.fn(),
    postDeployExtensionsLoaded: pending !== 'postDeploy',
    postDeployExtensionErrors: [],
  });
};

const createModelResource = (connectionSecretName?: string) => ({
  model: {
    kind: 'LLMInferenceService',
    apiVersion: 'serving.kserve.io/v1alpha2',
    metadata: {
      name: 'test-model',
      namespace: 'test-project',
      ...(connectionSecretName !== undefined
        ? { annotations: { 'opendatahub.io/connections': connectionSecretName } }
        : {}),
    },
  },
});

const renderSubmit = (
  resources: Parameters<typeof useModelDeploymentSubmit>[2] = createModelResource(),
) =>
  renderHook(() =>
    useModelDeploymentSubmit(
      mockDeploymentWizardState().state,
      { modelLocationData: { data: undefined } },
      resources,
      { isAllValid: true } as Parameters<typeof useModelDeploymentSubmit>[3],
      {},
      exitWizard,
      'yaml-edit',
    ),
  );

describe('useModelDeploymentSubmit', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    configureReadiness();
  });

  it('should watch the saved deployment before leaving the wizard', async () => {
    const deployed = { modelServingPlatformId: 'llmd-serving', ...createModelResource() };
    mockDeploy.mockResolvedValue(deployed);
    const { result } = renderSubmit();
    await act(async () => result.current.onSave());
    expect(result.current.submitError).toBeNull();
    expect(watchDeployment).toHaveBeenCalledTimes(1);
    expect(watchDeployment).toHaveBeenCalledWith(deployed);
    expect(exitWizard).toHaveBeenCalledTimes(1);
    expect(watchDeployment.mock.invocationCallOrder[0]).toBeLessThan(
      exitWizard.mock.invocationCallOrder[0],
    );
  });

  it('should not register a watcher when deployment fails', async () => {
    mockDeploy.mockRejectedValueOnce(new Error('Deploy failed'));
    const { result } = renderSubmit();
    await act(async () => result.current.onSave());
    expect(result.current.submitError?.message).toBe('Deploy failed');
    expect(watchDeployment).not.toHaveBeenCalled();
    expect(exitWizard).not.toHaveBeenCalled();
  });

  it('should not watch a successful submission when Kueue is disabled or unmanaged', async () => {
    configureReadiness(undefined, false);
    const { result } = renderSubmit();
    await act(async () => result.current.onSave());
    expect(watchDeployment).not.toHaveBeenCalled();
  });

  it('should be ready when the method and all extensions are resolved', () => {
    expect(renderSubmit().result.current.isReady).toBe(true);
  });

  it('should resolve readiness but remain not ready when no deployment method can be inferred', async () => {
    jest.mocked(useDeployMethod).mockReturnValue({
      deployMethodLoaded: true,
      deployMethodErrors: [],
    });
    const { result } = renderSubmit();
    expect(result.current.isReadinessLoading).toBe(false);
    expect(result.current.isReady).toBe(false);

    await act(async () => result.current.onSave());
    expect(result.current.submitError?.message).toBe(
      'Deploy method or extensions not loaded or could not be inferred from resources',
    );
  });

  it('should become ready if a deployment method is registered after extensions finish loading', () => {
    jest.mocked(useDeployMethod).mockReturnValue({
      deployMethodLoaded: true,
      deployMethodErrors: [],
    });
    const { result, rerender } = renderSubmit();
    expect(result.current.isReadinessLoading).toBe(false);
    expect(result.current.isReady).toBe(false);

    configureReadiness();
    rerender();
    expect(result.current.isReady).toBe(true);
  });

  it('should not create a connection when YAML has no connection annotation', async () => {
    const { result } = renderSubmit(createModelResource());

    await act(async () => result.current.onSave());

    expect(handleConnectionCreation).not.toHaveBeenCalled();
    expect(handleSecretOwnerReferencePatch).not.toHaveBeenCalled();
    expect(mockDeploy).toHaveBeenCalledTimes(2);

    const [, , , , dryRunResource, , , dryRun, dryRunConnectionName] = mockDeploy.mock.calls[0];
    const [, , , , realResource, , , realRun, realConnectionName] = mockDeploy.mock.calls[1];

    expect(dryRun).toBe(true);
    expect(dryRunConnectionName).toBeUndefined();
    expect(realRun).toBe(false);
    expect(realConnectionName).toBeUndefined();
    expect(dryRunResource?.metadata.annotations?.['opendatahub.io/connections']).toBeUndefined();
    expect(realResource?.metadata.annotations?.['opendatahub.io/connections']).toBeUndefined();
  });

  it('should create a hidden connection when YAML has an empty connection annotation', async () => {
    jest.mocked(handleConnectionCreation).mockResolvedValue({
      metadata: { name: 'secret-abc123', namespace: 'test-project' },
    } as SecretKind);
    const { result } = renderSubmit(createModelResource(''));

    await act(async () => result.current.onSave());

    expect(mockHandleConnectionCreation).toHaveBeenCalledTimes(2);
    expect(mockHandleConnectionCreation.mock.calls[0][4]).toBe('');
    expect(mockHandleConnectionCreation.mock.calls[1][4]).toBe('');

    const [, , , , dryRunResource, , , dryRun, dryRunConnectionName] = mockDeploy.mock.calls[0];
    const [, , , , realResource, , , realRun, realConnectionName] = mockDeploy.mock.calls[1];

    expect(dryRun).toBe(true);
    expect(dryRunConnectionName).toBeUndefined();
    expect(dryRunResource?.metadata.annotations?.['opendatahub.io/connections']).toBeUndefined();

    expect(realRun).toBe(false);
    expect(realConnectionName).toBe('secret-abc123');
    expect(realResource?.metadata.annotations?.['opendatahub.io/connections']).toBe(
      'secret-abc123',
    );
  });

  it('should keep a connection explicitly added to YAML', async () => {
    const { result } = renderSubmit(createModelResource('test-connection'));

    await act(async () => result.current.onSave());

    expect(handleConnectionCreation).toHaveBeenCalledTimes(2);
    const [, , , , realResource, , , , realConnectionName] = mockDeploy.mock.calls[1];

    expect(realConnectionName).toBe('test-connection');
    expect(realResource?.metadata.annotations).toMatchObject({
      'opendatahub.io/connections': 'test-connection',
    });
  });

  it.each(['method', 'apply', 'preDeploy', 'postDeploy', 'notification'])(
    'should become ready only after %s finishes loading',
    (pending) => {
      configureReadiness(pending);
      const { result, rerender } = renderSubmit();
      expect(result.current.isReadinessLoading).toBe(true);
      expect(result.current.isReady).toBe(false);
      configureReadiness();
      rerender();
      expect(result.current.isReadinessLoading).toBe(false);
      expect(result.current.isReady).toBe(true);
    },
  );
});
