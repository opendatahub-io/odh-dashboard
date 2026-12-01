import * as React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { PluginStoreProvider } from '@openshift/dynamic-plugin-sdk';
import { PluginStore } from '@odh-dashboard/plugin-core';
import { MetadataAnnotation } from '@odh-dashboard/k8s-core';
import { HostApiCoreContext, type HostApiCoreServices } from '@odh-dashboard/plugin-core/host-api';
import { ModelServingDataContext } from '../../../../shared/contexts/ModelServingDataContext';
import { ModelLocationType } from '../../../../shared/types/form-data';
import { mockDeploymentWizardState } from '../../../../__tests__/mockUtils';
import { useDeployMethod } from '../useDeployMethod';
import { useWizardFieldApply } from '../../useWizardFieldApply';
import { useWizardFieldPreDeploy } from '../useWizardFieldPreDeploy';
import { useWizardFieldPostDeploy } from '../useWizardFieldPostDeploy';
import { useModelDeploymentSubmit } from '../useModelDeploymentSubmit';
import { useDeploymentOutcomeRegistrar } from '../../../../concepts/useModelDeploymentNotification';
import type { Deployment } from '../../../../../extension-points';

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
  {
    initialNamespace = 'test-project',
    reviewCreateAccess = false,
    locationType,
    modelNamespace,
    editUri,
    existingDeployment,
    servingData = { deploymentPolicy: { reviewCreateAccess } },
  }: {
    initialNamespace?: string;
    reviewCreateAccess?: boolean;
    locationType?: ModelLocationType;
    modelNamespace?: string;
    editUri?: string;
    existingDeployment?: Deployment;
    servingData?: React.ContextType<typeof ModelServingDataContext>;
  } = {},
) => {
  const store = new PluginStore({});

  return renderHook(
    ({ namespace }: { namespace: string } = { namespace: 'test-project' }) =>
      useModelDeploymentSubmit(
        mockDeploymentWizardState({
          state: {
            project: { projectName: namespace },
            createConnectionData: { data: { saveConnection: false } },
            modelLocationData: {
              data: locationType
                ? {
                    type: locationType,
                    connection: existingDeployment ? 'secret-ab1234' : undefined,
                    fieldValues: { URI: editUri ?? 'hf://test/model' },
                    additionalFields:
                      editUri === 'hf://test/model' ? { deployedModelUri: editUri } : {},
                  }
                : undefined,
              selectedConnection: existingDeployment
                ? { metadata: { name: 'secret-ab1234', namespace } }
                : undefined,
            },
          },
        }).state,
        { modelLocationData: { data: undefined } },
        {
          model: {
            kind: 'LLMInferenceService',
            apiVersion: 'serving.kserve.io/v1alpha2',
            metadata: { name: 'test-model', namespace: modelNamespace ?? namespace },
            ...(editUri && { spec: { model: { uri: editUri } } }),
          },
        },
        { isAllValid: true } as Parameters<typeof useModelDeploymentSubmit>[3],
        {},
        jest.fn(),
        'yaml-edit',
        undefined,
        existingDeployment,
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

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should be ready when the method and all extensions are resolved', () => {
    expect(renderSubmit().result.current.isReady).toBe(true);
  });

  it('does not add a create review on a host that explicitly opts out', () => {
    const checkAccess = jest.fn().mockResolvedValue(false);
    const { result } = renderSubmit(
      {
        dashboardNamespace: 'application-namespace',
        checkAccess,
        fetchDashboardConfig: jest.fn(),
        fetchClusterSettings: jest.fn(),
        updateClusterSettings: jest.fn(),
      },
      { locationType: ModelLocationType.NEW },
    );

    expect(result.current.isReady).toBe(true);
    expect(checkAccess).not.toHaveBeenCalled();
  });

  it.each([
    ['missing policy', {}],
    ['missing property', { deploymentPolicy: {} }],
    ['malformed property', { deploymentPolicy: { reviewCreateAccess: 'false' } }],
  ])('should require create reviews with a %s', async (_scenario, servingData) => {
    const checkAccess = jest.fn().mockResolvedValue(false);
    const { result } = renderSubmit(
      {
        dashboardNamespace: 'application-namespace',
        checkAccess,
        fetchDashboardConfig: jest.fn(),
        fetchClusterSettings: jest.fn(),
        updateClusterSettings: jest.fn(),
      },
      {
        servingData: servingData as React.ContextType<typeof ModelServingDataContext>,
        locationType: ModelLocationType.NEW,
      },
    );

    await waitFor(() => expect(result.current.isReadinessLoading).toBe(false));
    expect(result.current.isReady).toBe(false);
    expect(checkAccess).toHaveBeenCalledWith(
      expect.objectContaining({ resource: 'llminferenceservices' }),
    );
    expect(checkAccess).toHaveBeenCalledWith(expect.objectContaining({ resource: 'secrets' }));
  });

  it('should enable submission after a denied connection Secret review is granted', async () => {
    jest.useFakeTimers();
    const checkAccess = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const recheckAccess = jest.fn().mockResolvedValue(true);
    const { result } = renderSubmit(
      {
        dashboardNamespace: 'application-namespace',
        checkAccess,
        recheckAccess,
        fetchDashboardConfig: jest.fn(),
        fetchClusterSettings: jest.fn(),
        updateClusterSettings: jest.fn(),
      },
      { reviewCreateAccess: true, locationType: ModelLocationType.NEW },
    );

    await act(() => Promise.resolve());
    expect(result.current.accessError).toContain(
      'You do not have permission to create a connection Secret',
    );
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(recheckAccess).toHaveBeenCalledTimes(1);
    expect(recheckAccess).toHaveBeenCalledWith(
      expect.objectContaining({ resource: 'secrets', verb: 'create', namespace: 'test-project' }),
    );
    expect(result.current.isReady).toBe(true);
  });

  it.each([
    ['allowed', true, undefined],
    ['denied', false, 'You do not have permission to create a connection Secret'],
    ['failed', false, 'Unable to verify your permission to create a connection Secret'],
  ])(
    'should gate an unsaved connection when the Secret review is %s',
    async (verdict, allowed, error) => {
      const checkAccess = jest.fn().mockResolvedValueOnce(true);
      if (verdict === 'failed') {
        checkAccess.mockRejectedValueOnce(new Error('request failed'));
      } else {
        checkAccess.mockResolvedValueOnce(allowed);
      }
      const { result } = renderSubmit(
        {
          dashboardNamespace: 'application-namespace',
          checkAccess,
          fetchDashboardConfig: jest.fn(),
          fetchClusterSettings: jest.fn(),
          updateClusterSettings: jest.fn(),
        },
        {
          reviewCreateAccess: true,
          locationType: ModelLocationType.NEW,
          modelNamespace: 'yaml-project',
        },
      );

      expect(result.current.isReady).toBe(false);
      await waitFor(() => expect(result.current.isReadinessLoading).toBe(false));
      expect(checkAccess).toHaveBeenCalledWith(
        expect.objectContaining({ resource: 'llminferenceservices', namespace: 'yaml-project' }),
      );
      expect(checkAccess).toHaveBeenCalledWith(
        expect.objectContaining({
          group: '',
          resource: 'secrets',
          verb: 'create',
          namespace: 'test-project',
        }),
      );
      expect(result.current.isReady).toBe(allowed);
      if (error) {
        expect(result.current.accessError).toContain(error);
        await act(async () => result.current.onSave());
        expect(result.current.submitError?.message).toContain(error);
      }
    },
  );

  it('should allow an existing connection without a Secret create review', async () => {
    const checkAccess = jest.fn().mockResolvedValueOnce(true);
    const { result } = renderSubmit(
      {
        dashboardNamespace: 'application-namespace',
        checkAccess,
        fetchDashboardConfig: jest.fn(),
        fetchClusterSettings: jest.fn(),
        updateClusterSettings: jest.fn(),
      },
      { reviewCreateAccess: true, locationType: ModelLocationType.EXISTING },
    );

    await waitFor(() => expect(result.current.isReady).toBe(true));
    expect(checkAccess).toHaveBeenCalledTimes(1);
    expect(checkAccess).toHaveBeenCalledWith(
      expect.objectContaining({ resource: 'llminferenceservices' }),
    );
  });

  it.each([
    [true, ModelLocationType.NEW, 'hf://test/changed', true],
    [true, ModelLocationType.NEW, 'hf://test/model', false],
    [true, ModelLocationType.EXISTING, 'hf://test/changed', false],
    [false, ModelLocationType.NEW, 'hf://test/changed', false],
  ])(
    'should scope Secret review to edits that create a connection (policy %s, type %s, URI %s)',
    async (reviewCreateAccess, locationType, editUri, shouldReview) => {
      const checkAccess = jest.fn().mockResolvedValue(false);
      const { result } = renderSubmit(
        {
          dashboardNamespace: 'application-namespace',
          checkAccess,
          fetchDashboardConfig: jest.fn(),
          fetchClusterSettings: jest.fn(),
          updateClusterSettings: jest.fn(),
        },
        {
          reviewCreateAccess,
          locationType,
          editUri,
          existingDeployment: {
            modelServingPlatformId: 'llmd-serving',
            model: {
              kind: 'LLMInferenceService',
              apiVersion: 'serving.kserve.io/v1alpha2',
              metadata: {
                name: 'test-model',
                namespace: 'test-project',
                annotations: { [MetadataAnnotation.ConnectionName]: 'secret-ab1234' },
              },
              spec: { model: { uri: 'hf://test/model' } },
            },
          },
        },
      );

      await waitFor(() => expect(result.current.isReadinessLoading).toBe(false));
      expect(result.current.isReady).toBe(!shouldReview);
      expect(checkAccess).toHaveBeenCalledTimes(shouldReview ? 1 : 0);
      if (shouldReview) {
        expect(checkAccess).toHaveBeenCalledWith(
          expect.objectContaining({
            verb: 'create',
            resource: 'secrets',
            namespace: 'test-project',
          }),
        );
        await act(async () => result.current.onSave());
        expect(result.current.submitError?.message).toContain(
          'You do not have permission to create a connection Secret',
        );
      }
    },
  );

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
