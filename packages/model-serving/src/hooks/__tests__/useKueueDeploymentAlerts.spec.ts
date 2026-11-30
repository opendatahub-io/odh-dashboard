import { useNavigate } from 'react-router-dom';
import { testHook } from '@odh-dashboard/jest-config/hooks';
import { useNotification } from '@odh-dashboard/ui-core';
import {
  KueueWorkloadStatus,
  type KueueWorkloadStatusWithMessage,
} from '@odh-dashboard/k8s-core/kueue/types';
import type { Deployment } from '../../../extension-points';
import { ModelDeploymentState } from '../../shared';
import { mockInferenceServiceK8sResource } from '../../__mocks__/mockInferenceServiceK8sResource';
import { useKueueDeploymentAlerts } from '../useKueueDeploymentAlerts';

jest.mock('react-router-dom', () => ({ useNavigate: jest.fn() }));
jest.mock('@odh-dashboard/ui-core', () => ({ useNotification: jest.fn() }));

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
  beforeEach(() => {
    jest.clearAllMocks();
    model = withStatus(
      {
        modelServingPlatformId: 'kserve',
        model: mockInferenceServiceK8sResource({ displayName: 'myModel' }),
      },
      { status: KueueWorkloadStatus.Running },
    );
    jest.mocked(useNavigate).mockReturnValue(navigate);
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
    'should announce %s once with copy and durable actions',
    (status, title, body, actions) => {
      const hook = testHook(useKueueDeploymentAlerts)([model], true, true);
      const changed = withStatus(model, {
        status,
        timestamp: '2019-01-08T05:03:00+05:30',
        message: 'Requested resources (8 GPUs) exceed queue quota (4 GPUs).',
      });
      hook.rerender([changed], true, true);
      hook.rerender([changed], true, true);
      hook.rerender(undefined, false, true);
      hook.rerender([withStatus(model)], true, true);
      hook.rerender([changed], true, true);
      const notify = status === KueueWorkloadStatus.Failed ? error : warning;
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify.mock.calls[0].slice(0, 2)).toEqual([title, body]);
      expect(notify.mock.calls[0][2].map((action: { title: string }) => action.title)).toEqual(
        actions.map((action) => (action === 'details' ? 'View details' : 'Redeploy model')),
      );
      hook.unmount();
      actions.forEach((action, index) => {
        notify.mock.calls[0][2][index].onClick();
        expect(navigate).toHaveBeenLastCalledWith(expect.stringContaining(`modelAction=${action}`));
        expect(navigate).toHaveBeenLastCalledWith(
          expect.stringContaining(`modelUID=${model.model.metadata.uid ?? ''}`),
        );
      });
    },
  );

  it.each([
    KueueWorkloadStatus.Failed,
    KueueWorkloadStatus.Preempted,
    KueueWorkloadStatus.Inadmissible,
  ])('should not replay an existing %s on initial load', (status) => {
    const changed = withStatus(model, { status });
    const hook = testHook(useKueueDeploymentAlerts)([changed], false, true);
    hook.rerender([changed], true, true);
    hook.rerender([changed], true, true);
    expect(warning).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('should skip alerts when Kueue is disabled', () => {
    const hook = testHook(useKueueDeploymentAlerts)([model], true, true);
    hook.rerender([withStatus(model, { status: KueueWorkloadStatus.Failed })], true, false);
    hook.rerender([withStatus(model, { status: KueueWorkloadStatus.Preempted })], true, false);
    expect(error).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
  });

  it.each([KueueWorkloadStatus.Failed, KueueWorkloadStatus.Preempted])(
    'should ignore timestamp-only changes to %s and announce a new transition',
    (status) => {
      const hook = testHook(useKueueDeploymentAlerts)([model], true, true);
      const notify = status === KueueWorkloadStatus.Failed ? error : warning;
      const first = withStatus(model, {
        status,
        timestamp: '2026-11-23T12:00:00Z',
      });
      hook.rerender([first], true, true);
      hook.rerender([model], true, true);
      hook.rerender([first], true, true);
      expect(notify).toHaveBeenCalledTimes(1);
      const later = withStatus(model, { status, timestamp: '2026-11-23T13:00:00Z' });
      hook.rerender([later], true, true);
      expect(notify).toHaveBeenCalledTimes(1);
      hook.rerender([model], true, true);
      hook.rerender([later], true, true);
      expect(notify).toHaveBeenCalledTimes(2);
    },
  );

  it.each([undefined, 'QA simulated failure'])(
    'should include the model name without inventing a quota reason (%s)',
    (message) => {
      const hook = testHook(useKueueDeploymentAlerts)([model], true, true);
      hook.rerender(
        [withStatus(model, { status: KueueWorkloadStatus.Failed, message })],
        true,
        true,
      );
      expect(error.mock.calls[0][1]).toBe(
        `The myModel model deployment failed. ${message ?? 'View details for more information.'}`,
      );
    },
  );
});
