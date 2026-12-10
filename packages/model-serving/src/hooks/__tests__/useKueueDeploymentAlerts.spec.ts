import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { useNavigate } from 'react-router-dom';
import { testHook } from '@odh-dashboard/jest-config/hooks';
import { ProjectsContext, useNotification } from '@odh-dashboard/ui-core';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  KueueWorkloadStatus,
  type KueueWorkloadStatusWithMessage,
} from '@odh-dashboard/k8s-core/kueue/types';
import type { Deployment } from '../../../extension-points';
import { ModelDeploymentState } from '../../shared';
import { mockInferenceServiceK8sResource } from '../../__mocks__/mockInferenceServiceK8sResource';
import { clearAlertedKueueEvents, useKueueDeploymentAlerts } from '../useKueueDeploymentAlerts';

jest.mock('react-router-dom', () => ({ useNavigate: jest.fn() }));
jest.mock('@odh-dashboard/ui-core', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core'),
  useNotification: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));

const withStatus = (
  model: Deployment,
  kueueStatus?: KueueWorkloadStatusWithMessage,
): Deployment => ({
  ...model,
  status: { state: ModelDeploymentState.PENDING, kueueStatus },
});

describe('useKueueDeploymentAlerts', () => {
  const warning = jest.fn();
  const error = jest.fn();
  const navigate = jest.fn();
  let model: Deployment;

  afterEach(() => jest.restoreAllMocks());

  beforeEach(() => {
    jest.clearAllMocks();
    clearAlertedKueueEvents();
    model = withStatus(
      {
        modelServingPlatformId: 'kserve',
        model: mockInferenceServiceK8sResource({ displayName: 'myModel' }),
      },
      { status: KueueWorkloadStatus.Running },
    );
    jest.mocked(useNavigate).mockReturnValue(navigate);
    jest
      .mocked(useIsAreaAvailable)
      .mockReturnValue({ status: true } as ReturnType<typeof useIsAreaAvailable>);
    jest
      .mocked(useNotification)
      .mockReturnValue({ warning, error, success: jest.fn(), info: jest.fn() });
  });

  it.each([
    [
      KueueWorkloadStatus.Preempted,
      'Model deployment preempted',
      'The myModel model deployment was preempted by a higher-priority job at 07 Jan 2019, 23:33 UTC. It has reentered the queue.',
      ['details'],
    ],
    [
      KueueWorkloadStatus.Failed,
      'Model deployment failed',
      'The myModel model deployment failed. Requested resources (8 GPUs) exceed queue quota (4 GPUs).',
      ['redeploy', 'details'],
    ],
  ] as const)(
    'should announce %s once with copy and actions',
    async (status, title, body, actions) => {
      const formatDate = jest
        .spyOn(Date.prototype, 'toLocaleString')
        .mockReturnValue('07 Jan 2019, 23:33 UTC');
      const hook = testHook(useKueueDeploymentAlerts)([model], true);
      const changed = withStatus(model, {
        status,
        timestamp: '2019-01-08T05:03:00+05:30',
        message: 'Requested resources (8 GPUs) exceed queue quota (4 GPUs).',
      });
      hook.rerender([changed], true);
      hook.rerender([changed], true);
      const notify = status === KueueWorkloadStatus.Failed ? error : warning;
      await waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
      expect(notify.mock.calls[0].slice(0, 2)).toEqual([title, body]);
      if (status === KueueWorkloadStatus.Preempted) {
        expect(formatDate).toHaveBeenCalledWith(
          undefined,
          expect.objectContaining({ timeZone: 'UTC' }),
        );
      }
      actions.forEach((action, index) => {
        notify.mock.calls[0][2][index].onClick();
        expect(navigate).toHaveBeenLastCalledWith(expect.stringContaining(`modelAction=${action}`));
      });
    },
  );

  it('should not replay an existing failure on initial load', () => {
    const changed = withStatus(model, { status: KueueWorkloadStatus.Failed });
    const hook = testHook(useKueueDeploymentAlerts)([changed], false);
    hook.rerender([changed], true);
    hook.rerender([withStatus(model)], true);
    hook.rerender([changed], true);
    expect(warning).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'should alert for the first deployment only in a managed project: %s',
    (enableKueue) => {
      const projects = [
        mockProjectK8sResource({
          k8sName: model.model.metadata.namespace,
          enableKueue,
        }),
      ];
      const Wrapper: React.FC<React.PropsWithChildren> = ({ children }) =>
        React.createElement(
          ProjectsContext.Provider,
          {
            value: { ...React.useContext(ProjectsContext), projects },
          },
          children,
        );
      const { rerender } = renderHook(
        ({ deployments }) => useKueueDeploymentAlerts(deployments, true),
        { initialProps: { deployments: [] as Deployment[] }, wrapper: Wrapper },
      );
      rerender({ deployments: [withStatus(model, { status: KueueWorkloadStatus.Failed })] });
      expect(error).toHaveBeenCalledTimes(enableKueue ? 1 : 0);
    },
  );

  it('should notify a new failure after a workload disappears', () => {
    const hook = testHook(useKueueDeploymentAlerts)([model], true);
    const status = KueueWorkloadStatus.Failed;
    hook.rerender([withStatus(model, { status, timestamp: 'T1' })], true);
    expect(error).toHaveBeenCalledTimes(1);
    hook.rerender([withStatus(model)], true);
    hook.rerender([withStatus(model, { status, timestamp: 'T2' })], true);
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('should notify a new failure event even when the status is unchanged', () => {
    const hook = testHook(useKueueDeploymentAlerts)([model], true);
    hook.rerender(
      [withStatus(model, { status: KueueWorkloadStatus.Failed, timestamp: 'T1' })],
      true,
    );
    hook.rerender(
      [withStatus(model, { status: KueueWorkloadStatus.Failed, timestamp: 'T2' })],
      true,
    );
    expect(error).toHaveBeenCalledTimes(2);
  });
});
