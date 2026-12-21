import React from 'react';
import { render } from '@testing-library/react';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useNotification } from '@odh-dashboard/ui-core';
import { KueueWorkloadStatus } from '@odh-dashboard/k8s-core/kueue/types';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import type { Deployment, ModelServingPlatformWatchDeployments } from '../../../extension-points';
import { mockInferenceServiceK8sResource } from '../../__mocks__/mockInferenceServiceK8sResource';
import ModelDeploymentNotificationAction from '../../components/deployments/ModelDeploymentNotificationAction';
import { ModelDeploymentsProvider } from '../ModelDeploymentsContext';
import { clearAlertedKueueEvents } from '../../hooks/useKueueDeploymentAlerts';
import { ModelDeploymentState } from '../../shared/types';

jest.mock('react-router-dom', () => ({ useNavigate: jest.fn() }));
jest.mock('@odh-dashboard/ui-core', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core'),
  useNotification: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core', () => ({ useResolvedExtensions: jest.fn() }));
jest.mock('../../components/deployments/ModelDeploymentNotificationAction', () => ({
  __esModule: true,
  default: jest.fn(() => null),
}));

const expectNotificationState = (deployments: Deployment[], loaded: boolean) =>
  expect(ModelDeploymentNotificationAction).toHaveBeenLastCalledWith(
    expect.objectContaining({ deployments, loaded }),
    expect.anything(),
  );

describe('ModelDeploymentsProvider notifications', () => {
  const error = jest.fn();
  beforeEach(() => {
    jest.clearAllMocks();
    clearAlertedKueueEvents();
    jest.mocked(useNotification).mockReturnValue({
      error,
      warning: jest.fn(),
      success: jest.fn(),
      info: jest.fn(),
    });
    jest
      .mocked(useIsAreaAvailable)
      .mockReturnValue({ status: true } as ReturnType<typeof useIsAreaAvailable>);
  });

  it('should wait for project loading before reporting an empty deployment list', () => {
    jest.mocked(useResolvedExtensions).mockReturnValue([[], true, []]);
    const { rerender } = render(
      <ModelDeploymentsProvider projects={[]} projectsLoaded={false}>
        {null}
      </ModelDeploymentsProvider>,
    );
    expectNotificationState([], false);
    rerender(
      <ModelDeploymentsProvider projects={[]} projectsLoaded>
        {null}
      </ModelDeploymentsProvider>,
    );
    expectNotificationState([], true);
  });

  it('should notify from healthy watchers and wait for the new project after switching', () => {
    const project = mockProjectK8sResource({ k8sName: 'first', enableKueue: true });
    const other = mockProjectK8sResource({ k8sName: 'second', enableKueue: true });
    const deployment: Deployment = {
      modelServingPlatformId: 'kserve',
      model: mockInferenceServiceK8sResource({ namespace: 'first' }),
      status: {
        state: ModelDeploymentState.PENDING,
        kueueStatus: { status: KueueWorkloadStatus.Queued },
      },
    };
    const watch = jest.fn<
      ReturnType<ModelServingPlatformWatchDeployments['properties']['watch']>,
      []
    >();
    const otherWatch = jest.fn<
      ReturnType<ModelServingPlatformWatchDeployments['properties']['watch']>,
      []
    >();
    const watchers = [
      {
        type: 'model-serving.platform/watch-deployments',
        properties: { platform: 'kserve', watch },
      },
      {
        type: 'model-serving.platform/watch-deployments',
        properties: { platform: 'other', watch: otherWatch },
      },
    ].map((watcher) => ({ ...watcher, pluginName: 'test', uid: watcher.properties.platform }));
    jest.mocked(useResolvedExtensions).mockReturnValue([watchers, true, []]);
    watch.mockReturnValue([[deployment], false, undefined]);
    otherWatch.mockReturnValue([[], false, undefined]);
    const { rerender } = render(
      <ModelDeploymentsProvider projects={[project]}>{null}</ModelDeploymentsProvider>,
    );
    expectNotificationState([], false);
    watch.mockReturnValue([[deployment], true, undefined]);
    rerender(<ModelDeploymentsProvider projects={[project]}>{null}</ModelDeploymentsProvider>);
    expectNotificationState([deployment], false);
    otherWatch.mockReturnValue([[], true, undefined]);
    rerender(<ModelDeploymentsProvider projects={[project]}>{null}</ModelDeploymentsProvider>);
    expectNotificationState([deployment], true);
    const failed: Deployment = {
      ...deployment,
      status: {
        state: ModelDeploymentState.PENDING,
        kueueStatus: { status: KueueWorkloadStatus.Failed },
      },
    };
    otherWatch.mockReturnValue([[failed], true, [new Error('Forbidden')]]);
    rerender(<ModelDeploymentsProvider projects={[project]}>{null}</ModelDeploymentsProvider>);
    expect(error).not.toHaveBeenCalled();
    watch.mockReturnValue([[failed], true, undefined]);
    rerender(<ModelDeploymentsProvider projects={[project]}>{null}</ModelDeploymentsProvider>);
    expect(error).toHaveBeenCalledTimes(1);
    jest.mocked(ModelDeploymentNotificationAction).mockClear();
    watch.mockReturnValue([[], false, undefined]);
    otherWatch.mockReturnValue([[], false, undefined]);
    rerender(<ModelDeploymentsProvider projects={[other]}>{null}</ModelDeploymentsProvider>);
    expect(
      jest.mocked(ModelDeploymentNotificationAction).mock.calls.every(([props]) => !props.loaded),
    ).toBe(true);
    expectNotificationState([], false);
  });
});
