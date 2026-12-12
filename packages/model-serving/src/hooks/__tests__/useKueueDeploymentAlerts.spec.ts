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
import { getKueueWorkloadStatusWithMessage } from '@odh-dashboard/k8s-core/kueue/workloadStatus';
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
      'The myModel model deployment failed because its requested resources (8 GPUs) exceeded the maximum queue quota (4 GPUs).',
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
        expect(navigate).toHaveBeenLastCalledWith(
          action === 'details'
            ? `/ai-hub/models/deployments/${model.model.metadata.namespace}`
            : expect.stringContaining('modelAction=redeploy'),
        );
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

  it.each([
    KueueWorkloadStatus.Failed,
    KueueWorkloadStatus.Inadmissible,
    KueueWorkloadStatus.Preempted,
  ])(
    'should suppress continuous %s updates but notify after recovery or a new workload',
    (status) => {
      const hook = testHook(useKueueDeploymentAlerts)([model], true);
      const notify = status === KueueWorkloadStatus.Failed ? error : warning;
      const first = { status, workloadName: 'workload-1', timestamp: 'T1' };
      hook.rerender([withStatus(model, first)], true);
      hook.rerender(
        [withStatus(model, { ...first, timestamp: 'T2', message: 'Updated reason' })],
        true,
      );
      hook.rerender([withStatus(model)], false);
      hook.rerender([withStatus(model, { ...first, timestamp: 'T3' })], true);
      expect(notify).toHaveBeenCalledTimes(1);
      hook.rerender([model], true);
      hook.rerender([withStatus(model, { ...first, timestamp: 'T4' })], true);
      expect(notify).toHaveBeenCalledTimes(2);
      hook.rerender(
        [withStatus(model, { ...first, workloadName: 'workload-2', timestamp: 'T4' })],
        true,
      );
      expect(notify).toHaveBeenCalledTimes(3);
    },
  );
  it.each([
    ['Pending', 'podset request (8) > maximum capacity (4)', true],
    ['Inadmissible', 'ClusterQueue does not exist', true],
    ['Pending', 'insufficient unused quota for nvidia.com/gpu', false],
  ] as const)('should handle raw quota condition %s: %s', (reason, message, shouldNotify) => {
    const info = getKueueWorkloadStatusWithMessage({
      apiVersion: 'kueue.x-k8s.io/v1beta2',
      kind: 'Workload',
      metadata: { name: 'model-workload', namespace: model.model.metadata.namespace },
      spec: {
        queueName: 'test-queue',
        podSets: [{ name: 'main', count: 1, template: { metadata: {}, spec: { containers: [] } } }],
      },
      status: {
        conditions: [
          {
            type: 'QuotaReserved',
            status: 'False',
            reason,
            message,
            lastTransitionTime: '2026-12-11T10:00:00Z',
          },
        ],
      },
    });
    expect(info.status).toBe(
      shouldNotify ? KueueWorkloadStatus.Inadmissible : KueueWorkloadStatus.Queued,
    );
    const hook = testHook(useKueueDeploymentAlerts)([model], true);
    hook.rerender([withStatus(model, info)], true);
    hook.rerender([withStatus(model, info)], true);
    expect(error).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledTimes(shouldNotify ? 1 : 0);
    if (shouldNotify) {
      expect(warning.mock.calls[0].slice(0, 2)).toEqual([
        'Model deployment is inadmissible',
        `The myModel model deployment is inadmissible. ${message}`,
      ]);
      warning.mock.calls[0][2][0].onClick();
      expect(navigate).toHaveBeenLastCalledWith(
        `/ai-hub/models/deployments/${model.model.metadata.namespace}`,
      );
    }
  });
  it.each([KueueWorkloadStatus.Failed, KueueWorkloadStatus.Inadmissible])(
    'should format raw GPU quota reasons for %s and preserve other reasons',
    (status) => {
      const prefix = `The myModel model deployment ${
        status === KueueWorkloadStatus.Failed ? 'failed' : 'is inadmissible'
      }`;
      const message =
        "couldn't assign flavors to pod set main: insufficient quota for nvidia.com/gpu in flavor default, previously considered podsets requests (0) + current podset request (12) > maximum capacity (6)";
      const hook = testHook(useKueueDeploymentAlerts)([model], true);
      const notify = status === KueueWorkloadStatus.Failed ? error : warning;
      hook.rerender([withStatus(model, { status, message, timestamp: 'T1' })], true);
      expect(notify.mock.calls[0][1]).toBe(
        `${prefix} because its requested resources (12 GPUs) ${
          status === KueueWorkloadStatus.Failed ? 'exceeded' : 'exceed'
        } the maximum queue quota (6 GPUs).`,
      );
      const otherReason = message.replace('requests (0)', 'requests (2)');
      hook.rerender([model], true);
      hook.rerender([withStatus(model, { status, message: otherReason, timestamp: 'T2' })], true);
      expect(notify.mock.calls[1][1]).toBe(`${prefix}. ${otherReason}`);
      hook.rerender([model], true);
      hook.rerender([withStatus(model, { status, timestamp: 'T3' })], true);
      expect(notify.mock.calls[2][1]).toBe(`${prefix}. View details for more information.`);
    },
  );
  it('should format CPU and memory capacity reasons without dropping unknown reasons', () => {
    const message =
      "couldn't assign flavors to pod set main: insufficient quota for cpu in flavor manual-lifecycle-flavor, previously considered podsets requests (0) + current podset request (2110m) > maximum capacity (0), insufficient quota for memory in flavor manual-lifecycle-flavor, previously considered podsets requests (0) + current podset request (4175Mi) > maximum capacity (0)";
    const info = { status: KueueWorkloadStatus.Inadmissible, message, timestamp: 'T1' };
    const hook = testHook(useKueueDeploymentAlerts)([model], true);
    hook.rerender([withStatus(model, info)], true);
    expect(warning.mock.calls[0][1]).toBe(
      'The myModel model deployment is inadmissible because its requested resources (2110m CPU, 4175Mi memory) exceed the maximum queue quota (0 CPU, 0 memory).',
    );
    const unknown = `${message}, another scheduling restriction`;
    hook.rerender([model], true);
    hook.rerender([withStatus(model, { ...info, message: unknown, timestamp: 'T2' })], true);
    expect(warning.mock.calls[1][1]).toBe(
      `The myModel model deployment is inadmissible. ${unknown}`,
    );
  });
});
