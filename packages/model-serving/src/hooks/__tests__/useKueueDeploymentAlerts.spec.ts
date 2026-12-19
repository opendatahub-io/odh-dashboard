import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { useNavigate } from 'react-router-dom';
import { testHook } from '@odh-dashboard/jest-config/hooks';
import { useNotification } from '@odh-dashboard/ui-core';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  KueueWorkloadStatus,
  type KueueWorkloadStatusWithMessage,
} from '@odh-dashboard/k8s-core/kueue/types';
import type { Deployment } from '../../../extension-points';
import { ModelDeploymentState } from '../../shared';
import { mockInferenceServiceK8sResource } from '../../__mocks__/mockInferenceServiceK8sResource';
import {
  clearAlertedKueueEvents,
  notifyKueueDeploymentStatus,
  useKueueDeploymentAlerts,
} from '../useKueueDeploymentAlerts';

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
  let projects: ProjectKind[];
  const useAlerts = (deployments: Deployment[] | undefined, loaded: boolean) =>
    useKueueDeploymentAlerts(deployments, loaded, projects);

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
    projects = [
      mockProjectK8sResource({
        k8sName: model.model.metadata.namespace,
        enableKueue: true,
      }),
    ];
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
  ] as const)('should announce %s once with copy and actions', (status, title, body, actions) => {
    const formatDate = jest
      .spyOn(Date.prototype, 'toLocaleString')
      .mockReturnValue('07 Jan 2019, 23:33 UTC');
    const hook = testHook(useAlerts)([model], true);
    const changed = withStatus(model, {
      status,
      timestamp: '2019-01-08T05:03:00+05:30',
      message: 'Requested resources (8 GPUs) exceed queue quota (4 GPUs).',
    });
    hook.rerender([changed], true);
    const notify = status === KueueWorkloadStatus.Failed ? error : warning;
    expect(notify).toHaveBeenCalledTimes(1);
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
          ? `/ai-hub/models/deployments/${model.model.metadata.namespace}?modelUID=${
              model.model.metadata.uid ?? ''
            }`
          : `/ai-hub/models/deployments/${
              model.model.metadata.namespace
            }?modelAction=redeploy&modelUID=${model.model.metadata.uid ?? ''}`,
      );
    });
  });

  it.each([
    [KueueWorkloadStatus.Failed, '2026-11-23T12:00:00Z', '2026-11-23T12:01:00Z'],
    [KueueWorkloadStatus.Inadmissible, '2026-11-23T12:00:00Z', '2026-11-23T12:01:00Z'],
    [KueueWorkloadStatus.Preempted, undefined, undefined],
  ] as const)(
    'should deduplicate %s between the list and startup poller',
    (status, first, second) => {
      const hook = testHook(useAlerts)([model], true);
      const info = { status, workloadName: 'workload-1', timestamp: first };
      hook.rerender([withStatus(model, info)], true);
      notifyKueueDeploymentStatus(
        model.model,
        { ...info, timestamp: second },
        { error, warning, success: jest.fn(), info: jest.fn() },
        navigate,
      );
      const notify = status === KueueWorkloadStatus.Failed ? error : warning;
      expect(notify).toHaveBeenCalledTimes(1);
      hook.rerender([model], true);
      hook.rerender([withStatus(model, info)], true);
      expect(notify).toHaveBeenCalledTimes(2);
    },
  );

  it.each([true, false])(
    'should alert after an empty list only when the project is Kueue-managed: %s',
    (enableKueue) => {
      projects = [
        mockProjectK8sResource({
          k8sName: model.model.metadata.namespace,
          enableKueue,
        }),
      ];
      const hook = testHook(useAlerts)([], true);
      hook.rerender([withStatus(model, { status: KueueWorkloadStatus.Failed })], true);
      expect(error).toHaveBeenCalledTimes(enableKueue ? 1 : 0);
    },
  );

  it.each([
    [KueueWorkloadStatus.Failed, undefined],
    [KueueWorkloadStatus.Failed, 'T1'],
    [KueueWorkloadStatus.Inadmissible, 'T1'],
    [KueueWorkloadStatus.Preempted, 'T1'],
  ] as const)('should suppress repeated %s and allow a new episode (%s)', (status, timestamp) => {
    const notify = status === KueueWorkloadStatus.Failed ? error : warning;
    const info = { status, timestamp, workloadName: 'workload-1' };
    const failed = withStatus(model, info);
    const hook = testHook(useAlerts)([failed], true);
    expect(notify).not.toHaveBeenCalled();
    hook.rerender([withStatus(model)], true);
    hook.rerender([failed], true);
    expect(notify).not.toHaveBeenCalled();

    hook.rerender([withStatus(model, { status: KueueWorkloadStatus.Queued })], true);
    expect(notify).not.toHaveBeenCalled();
    hook.rerender([failed], true);
    const updatedTimestamp = status === KueueWorkloadStatus.Preempted ? timestamp : 'T2';
    hook.rerender(
      [withStatus(model, { ...info, timestamp: updatedTimestamp, message: 'Updated' })],
      true,
    );
    hook.rerender([withStatus(model)], false);
    hook.rerender([failed], true);
    expect(notify).toHaveBeenCalledTimes(1);

    hook.rerender([model], true);
    hook.rerender([failed], true);
    notifyKueueDeploymentStatus(
      model.model,
      info,
      { error, warning, success: jest.fn(), info: jest.fn() },
      navigate,
    );
    expect(notify).toHaveBeenCalledTimes(2);
    hook.rerender([withStatus(model, { ...info, workloadName: 'workload-2' })], true);
    expect(notify).toHaveBeenCalledTimes(3);
    hook.rerender([withStatus(model)], true);
    hook.rerender([withStatus(model, { ...info, timestamp: 'T3' })], true);
    expect(notify).toHaveBeenCalledTimes(4);
  });

  it('should notify new preemption timestamps without an observed recovery', () => {
    const info = {
      status: KueueWorkloadStatus.Preempted,
      workloadName: 'workload-1',
      timestamp: '2026-12-15T10:00:00Z',
    };
    const hook = testHook(useAlerts)([withStatus(model, info)], true);
    expect(warning).not.toHaveBeenCalled();
    for (const timestamp of ['2026-12-15T11:00:00Z', '2026-12-15T12:00:00Z']) {
      hook.rerender([withStatus(model, { ...info, timestamp })], true);
      hook.rerender([withStatus(model, { ...info, timestamp, message: 'Updated' })], true);
    }
    expect(warning).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])(
    'should allow recovery after observation eviction (initially baselined: %s)',
    (baselined) => {
      const failed = withStatus(model, {
        status: KueueWorkloadStatus.Inadmissible,
        workloadName: 'workload-1',
      });
      const hook = testHook(useAlerts)([baselined ? failed : model], true);
      hook.rerender([failed], true);
      expect(warning).toHaveBeenCalledTimes(baselined ? 0 : 1);

      // Another watcher baselines enough existing failures to evict this observation.
      const otherModels = Array.from({ length: 200 }, (_, index) => ({
        ...failed,
        model: {
          ...failed.model,
          metadata: { ...failed.model.metadata, uid: `other-${index}` },
        },
      }));
      const other = testHook(useAlerts)(otherModels, true);
      expect(warning).toHaveBeenCalledTimes(baselined ? 0 : 1);
      hook.rerender([model], true);
      hook.rerender([failed], true);
      expect(warning).toHaveBeenCalledTimes(baselined ? 1 : 2);
      other.unmount();
    },
  );

  it.each([KueueWorkloadStatus.Queued, KueueWorkloadStatus.Admitted])(
    'should not repeat a startup-watcher alert after the list reports %s',
    (status) => {
      const hook = testHook(useAlerts)(
        [withStatus(model, { status: KueueWorkloadStatus.Queued })],
        true,
      );
      const info = { status: KueueWorkloadStatus.Failed, workloadName: 'workload-1' };
      notifyKueueDeploymentStatus(
        model.model,
        info,
        { error, warning, success: jest.fn(), info: jest.fn() },
        navigate,
      );
      expect(error).toHaveBeenCalledTimes(1);

      hook.rerender([withStatus(model, { status })], true);
      hook.rerender([withStatus(model, info)], true);
      expect(error).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['T1', undefined])(
    'should allow recovery after remounting with timestamp %s',
    (timestamp) => {
      const failed = withStatus(model, {
        status: KueueWorkloadStatus.Inadmissible,
        workloadName: 'workload-1',
        timestamp,
      });
      const hook = testHook(useAlerts)([model], true);
      hook.rerender([failed], true);
      expect(warning).toHaveBeenCalledTimes(1);
      hook.unmount();

      const remounted = testHook(useAlerts)(
        [
          withStatus(model, {
            status: KueueWorkloadStatus.Queued,
            workloadName: 'workload-1',
          }),
        ],
        true,
      );
      remounted.rerender([failed], true);
      expect(warning).toHaveBeenCalledTimes(2);
    },
  );

  it('should baseline an existing failure when switching to a previously unwatched project', () => {
    const otherProject = mockProjectK8sResource({ k8sName: 'other', enableKueue: true });
    const hook = testHook(useAlerts)([model], true);
    const other = withStatus(
      { ...model, model: mockInferenceServiceK8sResource({ namespace: 'other' }) },
      {
        status: KueueWorkloadStatus.Failed,
        timestamp: 'T1',
      },
    );
    projects = [otherProject];
    hook.rerender([other], false);
    hook.rerender([other], true);
    expect(error).not.toHaveBeenCalled();
    hook.rerender([withStatus(other, { status: KueueWorkloadStatus.Running })], true);
    hook.rerender([other], true);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('should suppress alerts until the watched project is confirmed as managed', () => {
    const managed = projects;
    projects = [];
    const hook = testHook(useAlerts)([model], true);
    const failed = withStatus(model, { status: KueueWorkloadStatus.Failed });
    hook.rerender([failed], true);
    expect(error).not.toHaveBeenCalled();
    projects = managed;
    hook.rerender([failed], true);
    expect(error).not.toHaveBeenCalled();
    hook.rerender([model], true);
    hook.rerender([failed], true);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it.each([KueueWorkloadStatus.Failed, KueueWorkloadStatus.Inadmissible])(
    'should format raw GPU quota reasons for %s and preserve other reasons',
    (status) => {
      const prefix = `The myModel model deployment ${
        status === KueueWorkloadStatus.Failed ? 'failed' : 'is inadmissible'
      }`;
      const message =
        "couldn't assign flavors to pod set main: insufficient quota for nvidia.com/gpu in flavor default, previously considered podsets requests (0) + current podset request (12) > maximum capacity (6)";
      const hook = testHook(useAlerts)([model], true);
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
});
