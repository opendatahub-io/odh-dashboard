import React from 'react';
import type { ProjectKind, TemplateKind } from '@odh-dashboard/k8s-core';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import {
  KueueFilteringState,
  useKueueConfiguration,
} from '@odh-dashboard/hardware-profiles/shared';
import { renderHook, testHook } from '@odh-dashboard/jest-config/hooks';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockServingRuntimeTemplateK8sResource } from '../../__mocks__/mockServingRuntimeTemplateK8sResource';
import type { Deployment } from '../../../extension-points';
import type { ModelServingDeploy } from '../../../extension-points/deployment-wizard';
import { useCanMakeNewDeployment } from '../useCanMakeNewDeployment';
import { useModelServingDeployMethods } from '../useModelServingDeployMethods';
import { useServingRuntimeTemplates } from '../servingRuntimeTemplates/useServingRuntimeTemplates';
import { useDeploymentModelAccess } from '../deploymentAccess';
import { ModelServingDataContext } from '../../shared/contexts/ModelServingDataContext';

jest.mock('@odh-dashboard/hardware-profiles/shared', () => ({
  ...jest.requireActual('@odh-dashboard/hardware-profiles/shared'),
  useKueueConfiguration: jest.fn(),
}));
jest.mock('../useModelServingDeployMethods');
jest.mock('../servingRuntimeTemplates/useServingRuntimeTemplates');
jest.mock('../deploymentAccess', () => ({
  ...jest.requireActual('../deploymentAccess'),
  useDeploymentModelAccess: jest.fn(),
}));

const mockUseKueueConfiguration = jest.mocked(useKueueConfiguration);
const mockUseModelServingDeployMethods = jest.mocked(useModelServingDeployMethods);
const mockUseServingRuntimeTemplates = jest.mocked(useServingRuntimeTemplates);
const mockUseDeploymentModelAccess = jest.mocked(useDeploymentModelAccess);
const renderCreateGate = (
  project: ProjectKind,
  supportsTemplates = true,
  reviewCreateAccess = true,
) =>
  renderHook(() => useCanMakeNewDeployment(project), {
    wrapper: ({ children }) =>
      React.createElement(
        ModelServingDataContext.Provider,
        { value: { deploymentPolicy: { reviewCreateAccess, supportsTemplates } } },
        children,
      ),
  });

const mockTemplates = (
  templates: TemplateKind[] = [mockServingRuntimeTemplateK8sResource({})],
  loaded = true,
): [TemplateKind[], boolean, undefined] => [templates, loaded, undefined];

const setDeployMethods = (...platforms: string[]): void => {
  mockUseModelServingDeployMethods.mockReturnValue({
    deployMethods: platforms.map(
      (platform): ModelServingDeploy<Deployment> => ({
        type: 'model-serving.deployment/deploy',
        properties: {
          platform,
          isActive: true,
          priority: 0,
          deploy: async () => async () => ({
            modelServingPlatformId: platform,
            model: {
              apiVersion: 'example.com/v1',
              kind: 'Model',
              metadata: { name: `${platform}-model`, namespace: 'test-project' },
            },
          }),
        },
      }),
    ),
    hasDeployMethods: platforms.length > 0,
  });
};

describe('useCanMakeNewDeployment', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    setDeployMethods('kserve');
    mockUseKueueConfiguration.mockReturnValue({
      isKueueDisabled: false,
      isKueueFeatureEnabled: true,
      isProjectKueueEnabled: false,
      kueueFilteringState: KueueFilteringState.ONLY_NON_KUEUE_PROFILES,
    });
    mockUseServingRuntimeTemplates.mockReturnValue(mockTemplates());
    // Default review state: pending (the real hook reports [false, false, false]
    // while the check has not run or has not settled).
    mockUseDeploymentModelAccess.mockReturnValue([false, false, false]);
  });

  it('should enable deployment when all requirements are met', () => {
    const renderResult = testHook(useCanMakeNewDeployment)();

    expect(renderResult).hookToStrictEqual({
      disabled: false,
      disabledReason: 'Deploying a model is not possible. Contact your administrator.',
    });
    expect(renderResult).hookToHaveUpdateCount(1);
  });

  it('should disable deployment when no deploy methods are available', () => {
    setDeployMethods();
    mockUseServingRuntimeTemplates.mockReturnValue(mockTemplates());

    const renderResult = testHook(useCanMakeNewDeployment)();

    expect(renderResult).hookToStrictEqual({
      disabled: true,
      disabledReason:
        'At least one model serving platform must be enabled to deploy a model. Contact your administrator.',
    });
  });

  it('should not disable deployment while serving runtime templates are still loading', () => {
    mockUseServingRuntimeTemplates.mockReturnValue(mockTemplates([], false));

    const renderResult = testHook(useCanMakeNewDeployment)();

    expect(renderResult).hookToStrictEqual({
      disabled: false,
      disabledReason: 'Deploying a model is not possible. Contact your administrator.',
    });
  });

  it('should disable KServe deployment when templates finish loading empty', () => {
    mockUseServingRuntimeTemplates.mockReturnValue(mockTemplates([], true));

    const renderResult = testHook(useCanMakeNewDeployment)();

    expect(renderResult).hookToStrictEqual({
      disabled: true,
      disabledReason:
        'At least one serving runtime must be enabled to deploy a model. Contact your administrator.',
    });
  });

  it('should not require serving runtime templates for non-KServe deploy methods', () => {
    setDeployMethods('llmd');
    mockUseServingRuntimeTemplates.mockReturnValue([[], true, undefined]);

    const renderResult = testHook(useCanMakeNewDeployment)();

    expect(renderResult).hookToStrictEqual({
      disabled: false,
      disabledReason: 'Deploying a model is not possible. Contact your administrator.',
    });
  });

  it.each([true, false])(
    'should depend on LLM-d create access (%s) when both APIs exist and templates are unsupported',
    (canCreateLlmd) => {
      setDeployMethods(SupportedArea.K_SERVE, SupportedArea.LLMD_SERVING);
      mockUseServingRuntimeTemplates.mockReturnValue(mockTemplates([], true));
      mockUseDeploymentModelAccess.mockImplementation((platform) => [
        platform === SupportedArea.K_SERVE || canCreateLlmd,
        true,
        false,
      ]);

      const { result } = renderCreateGate(mockProjectK8sResource({}), false);

      expect(result.current.disabled).toBe(!canCreateLlmd);
      expect(mockUseServingRuntimeTemplates).toHaveBeenCalledWith(undefined, false);
    },
  );

  it('should preserve the mixed-platform template gate on template-capable hosts', () => {
    setDeployMethods(SupportedArea.K_SERVE, SupportedArea.LLMD_SERVING);
    mockUseServingRuntimeTemplates.mockReturnValue(mockTemplates([], true));

    expect(testHook(useCanMakeNewDeployment)().result.current.disabled).toBe(true);
  });

  it('should explain the Kueue blocker while the permission check is pending', () => {
    mockUseKueueConfiguration.mockReturnValue({
      isKueueDisabled: true,
      isKueueFeatureEnabled: false,
      isProjectKueueEnabled: true,
      kueueFilteringState: KueueFilteringState.NO_PROFILES,
    });

    const project = mockProjectK8sResource({ k8sName: 'test-project' });
    const renderResult = renderCreateGate(project);

    expect(mockUseDeploymentModelAccess).toHaveBeenCalledWith(
      SupportedArea.K_SERVE,
      'create',
      'test-project',
      undefined,
      true,
    );
    expect(renderResult).hookToStrictEqual({
      disabled: true,
      disabledReason: 'Kueue is not enabled. Contact your administrator.',
    });
  });

  it('should prioritize the missing-template reason over other disabled states', () => {
    setDeployMethods('kserve');
    mockUseKueueConfiguration.mockReturnValue({
      isKueueDisabled: true,
      isKueueFeatureEnabled: false,
      isProjectKueueEnabled: true,
      kueueFilteringState: KueueFilteringState.NO_PROFILES,
    });
    mockUseServingRuntimeTemplates.mockReturnValue([[], true, undefined]);

    const renderResult = testHook(useCanMakeNewDeployment)();

    expect(renderResult).hookToStrictEqual({
      disabled: true,
      disabledReason:
        'At least one serving runtime must be enabled to deploy a model. Contact your administrator.',
    });
  });

  it('should pass the project to the Kueue configuration hook', () => {
    const project = mockProjectK8sResource({ k8sName: 'test-project' });

    testHook(useCanMakeNewDeployment)(project);

    expect(mockUseKueueConfiguration).toHaveBeenCalledWith(project);
  });

  it('should pass undefined to the Kueue configuration hook when the project is null', () => {
    testHook(useCanMakeNewDeployment)(null);

    expect(mockUseKueueConfiguration).toHaveBeenCalledWith(undefined);
  });

  describe('create-permission gate copy', () => {
    it('should preserve the deploy button when the host explicitly opts out of create reviews', () => {
      const project = mockProjectK8sResource({ k8sName: 'test-project' });
      mockUseDeploymentModelAccess.mockReturnValue([false, true, false]);

      const { result } = renderCreateGate(project, true, false);

      expect(result.current.disabled).toBe(false);
      expect(mockUseDeploymentModelAccess).toHaveBeenCalledWith(
        SupportedArea.K_SERVE,
        'create',
        'test-project',
        undefined,
        false,
      );
    });

    it('should gate the deploy button when the host omits the create review policy', () => {
      mockUseDeploymentModelAccess.mockReturnValue([false, true, false]);

      const { result } = testHook(useCanMakeNewDeployment)(mockProjectK8sResource({}));

      expect(result.current.disabled).toBe(true);
    });

    it('should show the administrator copy when the create review is genuinely denied', () => {
      const project = mockProjectK8sResource({ k8sName: 'test-project' });
      mockUseDeploymentModelAccess.mockReturnValue([false, true, false]);

      const renderResult = renderCreateGate(project);

      expect(renderResult).hookToStrictEqual({
        disabled: true,
        disabledReason:
          'Deploying models is not available in this project. Contact your administrator if you believe you should have access.',
      });
    });

    it('should blend the copy when one platform is denied and another is unverifiable', () => {
      const project = mockProjectK8sResource({ k8sName: 'test-project' });
      setDeployMethods(SupportedArea.K_SERVE, SupportedArea.LLMD_SERVING);
      mockUseDeploymentModelAccess.mockImplementation(
        (platform: string): [boolean, boolean, boolean] =>
          platform === SupportedArea.K_SERVE ? [false, true, false] : [false, true, true],
      );

      const renderResult = renderCreateGate(project);

      expect(renderResult).hookToStrictEqual({
        disabled: true,
        disabledReason:
          'Deploying models is not available in this project and your permission for some platforms could not be verified. Contact your administrator if you believe you should have access.',
      });
    });

    it('should show neutral copy when the create review could not be verified', () => {
      const project = mockProjectK8sResource({ k8sName: 'test-project' });
      mockUseDeploymentModelAccess.mockReturnValue([false, true, true]);

      const renderResult = renderCreateGate(project);

      expect(renderResult).hookToStrictEqual({
        disabled: true,
        disabledReason:
          'Unable to verify your permission to deploy models in this project. Try again later.',
      });
    });

    it('should show the checking copy while the create review is pending', () => {
      const project = mockProjectK8sResource({ k8sName: 'test-project' });
      mockUseDeploymentModelAccess.mockReturnValue([false, false, false]);

      const renderResult = renderCreateGate(project);

      expect(renderResult).hookToStrictEqual({
        disabled: true,
        disabledReason: 'Checking your permission to deploy models in this project…',
      });
    });
  });
});
