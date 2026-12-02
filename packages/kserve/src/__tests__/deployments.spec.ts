import React from 'react';
import { renderHook } from '@testing-library/react';
import { mockPodK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPodK8sResource';
import { testHook } from '@odh-dashboard/jest-config/hooks';
import {
  ProjectsContext,
  type ProjectsContextType,
} from '@odh-dashboard/ui-core/context/ProjectsContext';
import { K8sStatusError, type ProjectKind, type PodKind } from '@odh-dashboard/k8s-core';
import { mock403Error } from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import type { InferenceServiceKind, ServingRuntimeKind } from '@odh-dashboard/model-serving/shared';
import { mockInferenceServiceK8sResource } from '@odh-dashboard/model-serving/__mocks__/mockInferenceServiceK8sResource';
import { mockServingRuntimeK8sResource } from '@odh-dashboard/model-serving/__mocks__/mockServingRuntimeK8sResource';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import type { KServeDeployment } from '../types';
import { useWatchDeployments } from '../deployments';
import * as watchModule from '../api/watch';

// Mock the watch module
jest.mock('../api/watch');

// Mock plugin-core - [resolvedExtensions, resolved, errors]
jest.mock('@odh-dashboard/plugin-core', () => ({
  useResolvedExtensions: jest.fn(() => [[], true, []]),
}));

// Mock Kueue status - not under test here, exercised by useKueueStatusForDeployments.spec.ts
jest.mock('@odh-dashboard/model-serving/shared/kueue/useKueueStatusWithQueuePositions', () => ({
  useKueueStatusWithQueuePositions: jest.fn(() => ({
    kueueStatusByDeploymentKey: {},
    isLoading: false,
  })),
}));

const mockUseWatchInferenceServices = watchModule.useWatchInferenceServices as jest.Mock;
const mockUseWatchServingRuntimes = watchModule.useWatchServingRuntimes as jest.Mock;
const mockUseWatchDeploymentPods = watchModule.useWatchDeploymentPods as jest.Mock;
const mockUseKueueStatusWithQueuePositions = jest.requireMock(
  '@odh-dashboard/model-serving/shared/kueue/useKueueStatusWithQueuePositions',
).useKueueStatusWithQueuePositions as jest.Mock;

// Type helper for hook return value
type DeploymentHookResult = [KServeDeployment[] | undefined, boolean, Error[] | undefined];

describe('useWatchDeployments', () => {
  let mockProject: ProjectKind;
  let mockInferenceServices: InferenceServiceKind[];
  let mockServingRuntimes: ServingRuntimeKind[];
  let mockPods: PodKind[];

  beforeEach(() => {
    jest.clearAllMocks();

    mockProject = mockProjectK8sResource({ k8sName: 'test-project' });

    // Create mock inference services
    mockInferenceServices = [
      mockInferenceServiceK8sResource({
        name: 'model-1',
        namespace: 'test-project',
        additionalLabels: { app: 'test' },
        runtimeName: 'runtime-1',
      }),
      mockInferenceServiceK8sResource({
        name: 'model-2',
        namespace: 'test-project',
        additionalLabels: { app: 'test' },
        runtimeName: 'runtime-1',
      }),
      mockInferenceServiceK8sResource({
        name: 'model-3',
        namespace: 'test-project',
        additionalLabels: { app: 'other' },
        runtimeName: 'runtime-2',
      }),
    ];

    // Create mock serving runtimes
    mockServingRuntimes = [
      mockServingRuntimeK8sResource({ name: 'runtime-1', namespace: 'test-project' }),
      mockServingRuntimeK8sResource({ name: 'runtime-2', namespace: 'test-project' }),
    ];

    mockPods = [];

    // Setup default mock implementations
    mockUseWatchInferenceServices.mockReturnValue([mockInferenceServices, true, undefined]);
    mockUseWatchServingRuntimes.mockReturnValue([mockServingRuntimes, true, undefined]);
    mockUseWatchDeploymentPods.mockReturnValue([mockPods, true, undefined]);
  });

  it('should return all deployments when no filterFn is provided', () => {
    const renderResult = testHook(useWatchDeployments)(mockProject, undefined, undefined);

    const [deployments, loaded, error] = renderResult.result.current as DeploymentHookResult;

    expect(deployments).toHaveLength(3);
    expect(loaded).toBe(true);
    expect(error).toHaveLength(0);
  });

  it('should filter deployments when filterFn is provided', () => {
    const filterFn = (inferenceService: InferenceServiceKind) =>
      inferenceService.metadata.labels?.app === 'test';

    const renderResult = testHook(useWatchDeployments)(mockProject, undefined, filterFn, undefined);

    const [deployments, loaded, error] = renderResult.result.current as DeploymentHookResult;

    expect(deployments).toHaveLength(2);
    expect(deployments?.[0].model.metadata.name).toBe('model-1');
    expect(deployments?.[1].model.metadata.name).toBe('model-2');
    expect(loaded).toBe(true);
    expect(error).toHaveLength(0);
  });

  it('should return empty array when filterFn filters out all deployments', () => {
    const filterFn = (inferenceService: InferenceServiceKind) =>
      inferenceService.metadata.labels?.app === 'nonexistent';

    const renderResult = testHook(useWatchDeployments)(mockProject, undefined, filterFn, undefined);

    const [deployments, loaded, error] = renderResult.result.current as DeploymentHookResult;

    expect(deployments).toHaveLength(0);
    expect(loaded).toBe(true);
    expect(error).toHaveLength(0);
    expect(mockUseWatchServingRuntimes).toHaveBeenCalledWith(mockProject, undefined, false);
    expect(mockUseWatchDeploymentPods).toHaveBeenCalledWith(mockProject, undefined, false);
  });

  it('should skip secondary resource watches when no inference services are returned', () => {
    mockUseWatchInferenceServices.mockReturnValue([[], true, undefined]);

    const renderResult = testHook(useWatchDeployments)(mockProject, undefined, undefined);

    const [deployments, loaded, error] = renderResult.result.current as DeploymentHookResult;

    expect(deployments).toHaveLength(0);
    expect(loaded).toBe(true);
    expect(error).toHaveLength(0);
    expect(mockUseWatchServingRuntimes).toHaveBeenCalledWith(mockProject, undefined, false);
    expect(mockUseWatchDeploymentPods).toHaveBeenCalledWith(mockProject, undefined, false);
  });

  it('should match serving runtimes to inference services', () => {
    const renderResult = testHook(useWatchDeployments)(mockProject, undefined, undefined);

    const [deployments] = renderResult.result.current as DeploymentHookResult;

    expect(deployments?.[0].server?.metadata.name).toBe('runtime-1');
    expect(deployments?.[1].server?.metadata.name).toBe('runtime-1');
    expect(deployments?.[2].server?.metadata.name).toBe('runtime-2');
  });

  it('should handle deployment without matching serving runtime', () => {
    const inferenceServiceWithoutRuntime = mockInferenceServiceK8sResource({
      name: 'model-no-runtime',
      namespace: 'test-project',
      runtimeName: 'nonexistent-runtime',
    });

    mockUseWatchInferenceServices.mockReturnValue([
      [inferenceServiceWithoutRuntime],
      true,
      undefined,
    ]);

    const renderResult = testHook(useWatchDeployments)(mockProject, undefined, undefined);

    const [deployments] = renderResult.result.current as DeploymentHookResult;

    expect(deployments).toHaveLength(1);
    expect(deployments?.[0].server).toBeUndefined();
  });

  it('should pass through loading state', () => {
    mockUseWatchInferenceServices.mockReturnValue([[], false, undefined]);

    const renderResult = testHook(useWatchDeployments)(mockProject, undefined, undefined);

    const [deployments, loaded] = renderResult.result.current as DeploymentHookResult;

    expect(deployments).toHaveLength(0);
    expect(loaded).toBe(false);
  });

  it('should pass through error state from inference services', () => {
    const mockError = new Error('Failed to fetch inference services');
    mockUseWatchInferenceServices.mockReturnValue([[], true, mockError]);

    const renderResult = testHook(useWatchDeployments)(mockProject, undefined, undefined);

    const [, , errors] = renderResult.result.current as DeploymentHookResult;

    expect(errors).toContain(mockError);
  });

  describe('denied KServe reads', () => {
    const forbidden = new K8sStatusError(mock403Error({}));
    beforeEach(() => {
      mockUseWatchInferenceServices.mockReturnValue([[], true, forbidden]);
    });

    it('should not be a page error where the host decides access per project', () => {
      const context: ProjectsContextType = {
        projects: [],
        modelServingProjects: [],
        nonActiveProjects: [],
        preferredProject: null,
        updatePreferredProject: jest.fn(),
        waitForProject: jest.fn(),
        loaded: true,
        loadError: undefined,
        getProjectDeploymentActions: () => ({ canEdit: true }),
      };
      const { result } = renderHook(() => useWatchDeployments(mockProject), {
        wrapper: ({ children }) =>
          React.createElement(ProjectsContext.Provider, { value: context }, children),
      });
      const [deployments, loaded, errors] = result.current as DeploymentHookResult;

      expect(deployments).toEqual([]);
      expect(loaded).toBe(true);
      expect(errors).toEqual([]);
    });

    it('should keep a denied ServingRuntime read an error: editing would lose it', () => {
      mockUseWatchInferenceServices.mockReturnValue([mockInferenceServices, true, undefined]);
      mockUseWatchServingRuntimes.mockReturnValue([[], true, forbidden]);
      const context: ProjectsContextType = {
        projects: [],
        modelServingProjects: [],
        nonActiveProjects: [],
        preferredProject: null,
        updatePreferredProject: jest.fn(),
        waitForProject: jest.fn(),
        loaded: true,
        loadError: undefined,
        getProjectDeploymentActions: () => ({ canEdit: true }),
      };
      const { result } = renderHook(() => useWatchDeployments(mockProject), {
        wrapper: ({ children }) =>
          React.createElement(ProjectsContext.Provider, { value: context }, children),
      });
      const [, , errors] = result.current as DeploymentHookResult;
      expect(errors).toEqual([forbidden]);
    });

    it('should still be reported elsewhere', () => {
      const renderResult = testHook(useWatchDeployments)(mockProject, undefined, undefined);
      const [, , errors] = renderResult.result.current as DeploymentHookResult;
      expect(errors).toContain(forbidden);
    });
  });

  it('should pass through error state from serving runtimes', () => {
    const mockError = new Error('Failed to fetch serving runtimes');
    mockUseWatchServingRuntimes.mockReturnValue([[], true, mockError]);

    const renderResult = testHook(useWatchDeployments)(mockProject, undefined, undefined);

    const [, , errors] = renderResult.result.current as DeploymentHookResult;

    expect(errors).toContain(mockError);
  });

  it('should expose ordered model Pods from the existing project watch', () => {
    const pod = (name: string, model?: string) =>
      mockPodK8sResource({
        name,
        labels: model ? { 'serving.kserve.io/inferenceservice': model } : undefined,
      });
    const first = pod('first', 'model-1');
    const second = pod('second', 'model-1');
    mockUseWatchDeploymentPods.mockReturnValue([
      [pod('other', 'model-2'), first, pod('unlabeled'), second],
      true,
      undefined,
    ]);
    const { result } = testHook(useWatchDeployments)(mockProject, undefined, undefined);
    expect(result.current[0]?.[0]?.podDiscovery).toEqual({ pods: [first, second], loaded: true });
    expect(mockUseWatchDeploymentPods).toHaveBeenCalledWith(mockProject, undefined, true);
  });

  it('should pass through error state from deployment pods', () => {
    const mockError = new Error('Failed to fetch deployment pods');
    mockUseWatchDeploymentPods.mockReturnValue([[], false, mockError]);
    const { result } = testHook(useWatchDeployments)(mockProject, undefined, undefined);
    expect(result.current[0]?.[0]?.podDiscovery).toEqual({
      pods: [],
      loaded: false,
      error: mockError,
    });

    const renderResult = testHook(useWatchDeployments)(mockProject, undefined, undefined);

    const [, , errors] = renderResult.result.current as DeploymentHookResult;

    expect(errors).toContain(mockError);
  });

  it('should keep deployments available without optional Kueue enrichment', () => {
    mockUseKueueStatusWithQueuePositions.mockReturnValue({
      kueueStatusByDeploymentKey: {},
      isLoading: false,
    });

    const renderResult = testHook(useWatchDeployments)(mockProject, undefined, undefined);

    const [deployments, loaded, errors] = renderResult.result.current as DeploymentHookResult;
    expect(deployments).toHaveLength(3);
    expect(loaded).toBe(true);
    expect(errors).toHaveLength(0);
  });

  it('should update deployments when filterFn changes', () => {
    const filterFn1 = (inferenceService: InferenceServiceKind) =>
      inferenceService.metadata.labels?.app === 'test';

    const renderResult = testHook(useWatchDeployments)(
      mockProject,
      undefined,
      filterFn1,
      undefined,
    );

    let [deployments] = renderResult.result.current as DeploymentHookResult;

    expect(deployments).toHaveLength(2);

    // Change filter to match different deployments
    const filterFn2 = (inferenceService: InferenceServiceKind) =>
      inferenceService.metadata.labels?.app === 'other';

    renderResult.rerender(mockProject, undefined, filterFn2, undefined);

    [deployments] = renderResult.result.current as DeploymentHookResult;

    expect(deployments).toHaveLength(1);
    expect(deployments?.[0].model.metadata.name).toBe('model-3');
  });

  it('should update deployments when inference services change', () => {
    const renderResult = testHook(useWatchDeployments)(mockProject, undefined, undefined);

    let [deployments] = renderResult.result.current as DeploymentHookResult;

    expect(deployments).toHaveLength(3);

    // Add a new inference service
    const newInferenceServices = [
      ...mockInferenceServices,
      mockInferenceServiceK8sResource({
        name: 'model-4',
        namespace: 'test-project',
        runtimeName: 'runtime-1',
      }),
    ];

    mockUseWatchInferenceServices.mockReturnValue([newInferenceServices, true, undefined]);

    renderResult.rerender(mockProject, undefined, undefined, undefined);

    [deployments] = renderResult.result.current as DeploymentHookResult;

    expect(deployments).toHaveLength(4);
  });

  it('should default status.kueueStatus to null (not undefined) when the IS has no entry in kueueStatusByDeploymentKey', () => {
    mockUseKueueStatusWithQueuePositions.mockReturnValue({
      kueueStatusByDeploymentKey: {},
      isLoading: false,
    });

    const renderResult = testHook(useWatchDeployments)(mockProject, undefined, undefined);

    const [deployments] = renderResult.result.current as DeploymentHookResult;

    expect(deployments?.[0]?.status?.kueueStatus).toBeNull();
  });

  it('should include all deployment properties', () => {
    const renderResult = testHook(useWatchDeployments)(mockProject, undefined, undefined);

    const [deployments] = renderResult.result.current as DeploymentHookResult;
    const deployment = deployments?.[0];

    expect(deployment).toMatchObject({
      modelServingPlatformId: 'kserve',
      model: expect.objectContaining({
        metadata: expect.objectContaining({
          name: 'model-1',
        }),
      }),
      server: expect.objectContaining({
        metadata: expect.objectContaining({
          name: 'runtime-1',
        }),
      }),
      status: expect.any(Object),
      endpoints: expect.any(Array),
    });
  });

  it('should pass labelSelectors to useWatchInferenceServices', () => {
    const labelSelectors = { 'custom-label': 'value' };

    testHook(useWatchDeployments)(mockProject, labelSelectors, undefined, undefined);

    expect(mockUseWatchInferenceServices).toHaveBeenCalledWith(
      mockProject,
      labelSelectors,
      undefined,
    );
  });

  it('should pass options to all watch hooks', () => {
    const opts = { dryRun: false };

    testHook(useWatchDeployments)(mockProject, undefined, undefined, opts);

    expect(mockUseWatchInferenceServices).toHaveBeenCalledWith(mockProject, undefined, opts);
    expect(mockUseWatchServingRuntimes).toHaveBeenCalledWith(mockProject, opts, true);
    expect(mockUseWatchDeploymentPods).toHaveBeenCalledWith(mockProject, opts, true);
    expect(mockUseKueueStatusWithQueuePositions).toHaveBeenCalledWith(
      mockInferenceServices,
      mockProject,
      [],
      opts,
    );
  });

  it('should handle complex filterFn logic', () => {
    // Add more specific labels to test complex filtering
    const servicesWithLabels = [
      mockInferenceServiceK8sResource({
        name: 'model-1',
        namespace: 'test-project',
        additionalLabels: {
          app: 'test',
          version: 'v1',
          environment: 'prod',
        },
      }),
      mockInferenceServiceK8sResource({
        name: 'model-2',
        namespace: 'test-project',
        additionalLabels: {
          app: 'test',
          version: 'v2',
          environment: 'dev',
        },
      }),
      mockInferenceServiceK8sResource({
        name: 'model-3',
        namespace: 'test-project',
        additionalLabels: {
          app: 'other',
          version: 'v1',
          environment: 'prod',
        },
      }),
    ];

    mockUseWatchInferenceServices.mockReturnValue([servicesWithLabels, true, undefined]);

    // Complex filter: app='test' AND environment='prod'
    const complexFilter = (inferenceService: InferenceServiceKind) => {
      const { labels } = inferenceService.metadata;
      return labels ? labels.app === 'test' && labels.environment === 'prod' : false;
    };

    const renderResult = testHook(useWatchDeployments)(
      mockProject,
      undefined,
      complexFilter,
      undefined,
    );

    const [deployments] = renderResult.result.current as DeploymentHookResult;

    expect(deployments).toHaveLength(1);
    expect(deployments?.[0].model.metadata.name).toBe('model-1');
  });

  it('should exclude InferenceServices matched by exclusion extensions', () => {
    const { useResolvedExtensions } = jest.requireMock('@odh-dashboard/plugin-core');
    (useResolvedExtensions as jest.Mock).mockReturnValue([
      [
        {
          properties: {
            platform: 'nvidia-nim',
            excludeFromPlatform: 'kserve',
            filter: (is: InferenceServiceKind) =>
              is.metadata.ownerReferences?.some(
                (ref: { kind: string }) => ref.kind === 'NIMService',
              ) ?? false,
          },
        },
      ],
      true,
      [],
    ]);

    const nimOwnedIS = mockInferenceServiceK8sResource({
      name: 'nim-model',
      namespace: 'test-project',
    });
    nimOwnedIS.metadata.ownerReferences = [
      {
        apiVersion: 'apps.nvidia.com/v1alpha1',
        kind: 'NIMService',
        name: 'my-nim',
        uid: 'abc-123',
      },
    ];

    mockUseWatchInferenceServices.mockReturnValue([
      [...mockInferenceServices, nimOwnedIS],
      true,
      undefined,
    ]);

    const renderResult = testHook(useWatchDeployments)(mockProject, undefined, undefined);

    const [deployments, loaded] = renderResult.result.current as DeploymentHookResult;

    expect(loaded).toBe(true);
    expect(deployments).toHaveLength(3);
    expect(deployments?.find((d) => d.model.metadata.name === 'nim-model')).toBeUndefined();
  });
});
