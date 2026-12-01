import * as React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { PluginStoreProvider } from '@openshift/dynamic-plugin-sdk';
import { PluginStore } from '@odh-dashboard/plugin-core';
import { HostApiCoreContext, type HostApiCoreServices } from '@odh-dashboard/plugin-core/host-api';
import { ModelServingDataContext } from '../../../../shared/contexts/ModelServingDataContext';
import { mockDeploymentWizardState } from '../../../../__tests__/mockUtils';
import { useDeployMethod } from '../useDeployMethod';
import { useWizardFieldApply } from '../../useWizardFieldApply';
import { useWizardFieldPreDeploy } from '../useWizardFieldPreDeploy';
import { useWizardFieldPostDeploy } from '../useWizardFieldPostDeploy';
import { useModelDeploymentSubmit } from '../useModelDeploymentSubmit';
import { useDeploymentOutcomeRegistrar } from '../../../../concepts/useModelDeploymentNotification';

jest.mock('@odh-dashboard/plugin-core', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core'),
  useSecretOps: jest.fn(),
}));
jest.mock('../useDeployMethod');
jest.mock('../../useWizardFieldApply');
jest.mock('../useWizardFieldPreDeploy');
jest.mock('../useWizardFieldPostDeploy');
jest.mock('../../../../concepts/useModelDeploymentNotification');
jest.mock('../../../../shared/tracking/useModelDeployedTracking', () => ({
  useModelDeployedTracking: () => ({ fireModelDeployedTracking: jest.fn() }),
}));

const configureReadiness = (pending?: string, platform = 'llmd-serving') => {
  jest.mocked(useDeployMethod).mockReturnValue({
    deployMethodLoaded: pending !== 'method',
    deployMethodErrors: [],
    deployMethod: {
      type: 'model-serving.deployment/deploy',
      properties: {
        platform,
        isActive: true,
        priority: 0,
        supportsOverwrite: true,
        deploy: jest.fn(),
      },
    },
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
  jest.mocked(useDeploymentOutcomeRegistrar).mockReturnValue({
    registerDeploymentOutcome: jest.fn(),
    outcomeExtensionsLoaded: pending !== 'outcome',
  });
};

const renderSubmit = (
  core?: HostApiCoreServices,
  { initialNamespace = 'test-project', reviewCreateAccess = false } = {},
) => {
  const store = new PluginStore({});
  const servingData = { deploymentPolicy: { reviewCreateAccess } };

  return renderHook(
    ({ namespace }: { namespace: string } = { namespace: 'test-project' }) =>
      useModelDeploymentSubmit(
        mockDeploymentWizardState({ state: { project: { projectName: namespace } } }).state,
        { modelLocationData: { data: undefined } },
        {
          model: {
            kind: 'LLMInferenceService',
            apiVersion: 'serving.kserve.io/v1alpha2',
            metadata: { name: 'test-model', namespace },
          },
        },
        { isAllValid: true } as Parameters<typeof useModelDeploymentSubmit>[3],
        {},
        jest.fn(),
        'yaml-edit',
      ),
    {
      initialProps: { namespace: initialNamespace },
      wrapper: ({ children }) =>
        React.createElement(
          PluginStoreProvider,
          { store },
          React.createElement(
            ModelServingDataContext.Provider,
            { value: servingData },
            core
              ? React.createElement(HostApiCoreContext.Provider, { value: core }, children)
              : children,
          ),
        ),
    },
  );
};

describe('useModelDeploymentSubmit readiness', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    configureReadiness();
  });

  it('should be ready when the method and all extensions are resolved', () => {
    expect(renderSubmit().result.current.isReady).toBe(true);
  });

  it('does not add a create review on a host that has not opted in', () => {
    const checkAccess = jest.fn().mockResolvedValue(false);
    const { result } = renderSubmit({
      dashboardNamespace: 'application-namespace',
      checkAccess,
      fetchDashboardConfig: jest.fn(),
      fetchClusterSettings: jest.fn(),
      updateClusterSettings: jest.fn(),
    });

    expect(result.current.isReady).toBe(true);
    expect(checkAccess).not.toHaveBeenCalled();
  });

  it('reviews the selected resource in the actual namespace and clears the verdict on change', async () => {
    const checkAccess = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const { result, rerender } = renderSubmit(
      {
        dashboardNamespace: 'application-namespace',
        checkAccess,
        fetchDashboardConfig: jest.fn(),
        fetchClusterSettings: jest.fn(),
        updateClusterSettings: jest.fn(),
      },
      { initialNamespace: '', reviewCreateAccess: true },
    );

    expect(result.current.isReady).toBe(false);
    expect(checkAccess).not.toHaveBeenCalled();
    rerender({ namespace: 'test-project' });
    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(checkAccess).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        group: 'serving.kserve.io',
        resource: 'llminferenceservices',
        verb: 'create',
        name: '',
        namespace: 'test-project',
      }),
    );

    rerender({ namespace: 'other-project' });
    expect(result.current.isReady).toBe(false);
    await waitFor(() =>
      expect(checkAccess).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          resource: 'llminferenceservices',
          namespace: 'other-project',
        }),
      ),
    );
    await act(async () => result.current.onSave());
    expect(result.current.submitError?.message).toContain('You do not have permission');
  });

  it('does not reuse permission for another platform when the deployment method changes', async () => {
    const checkAccess = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const { result, rerender } = renderSubmit(
      {
        dashboardNamespace: 'application-namespace',
        checkAccess,
        fetchDashboardConfig: jest.fn(),
        fetchClusterSettings: jest.fn(),
        updateClusterSettings: jest.fn(),
      },
      { reviewCreateAccess: true },
    );

    await waitFor(() => expect(result.current.isReady).toBe(true));
    configureReadiness(undefined, 'kserve');
    rerender({ namespace: 'test-project' });

    expect(result.current.isReady).toBe(false);
    await waitFor(() =>
      expect(checkAccess).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ resource: 'inferenceservices', namespace: 'test-project' }),
      ),
    );
    await act(async () => result.current.onSave());
    expect(result.current.submitError?.message).toContain('You do not have permission');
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

  it.each(['method', 'apply', 'preDeploy', 'postDeploy', 'outcome'])(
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
