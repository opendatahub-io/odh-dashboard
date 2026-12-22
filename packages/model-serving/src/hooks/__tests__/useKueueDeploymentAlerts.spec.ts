import { testHook } from '@odh-dashboard/jest-config/hooks';
import { useNotification } from '@odh-dashboard/ui-core';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { KueueWorkloadStatus as Status } from '@odh-dashboard/k8s-core/kueue/types';
import type { KueueWorkloadStatusWithMessage } from '@odh-dashboard/k8s-core/kueue/types';
import type { Deployment } from '../../../extension-points';
import { mockInferenceServiceK8sResource } from '../../__mocks__/mockInferenceServiceK8sResource';
import { ModelDeploymentState } from '../../shared';
import {
  clearAlertedKueueEvents,
  notifyKueueDeploymentStatus,
  useKueueDeploymentAlerts,
} from '../useKueueDeploymentAlerts';

jest.mock('@odh-dashboard/ui-core', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core'),
  useNotification: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }));
const mockNavigate = jest.fn();
const notification = { error: jest.fn(), warning: jest.fn(), success: jest.fn(), info: jest.fn() };
const model = mockInferenceServiceK8sResource({ namespace: 'project', displayName: 'model' });
const projects = [mockProjectK8sResource({ k8sName: 'project', enableKueue: true })];
const deployment = (status?: Status, timestamp = 'T1'): Deployment => ({
  modelServingPlatformId: 'kserve',
  model,
  status: {
    state: ModelDeploymentState.PENDING,
    kueueStatus: status ? { status, timestamp } : undefined,
  },
});
const useAlerts = (items: Deployment[], loaded = true) =>
  useKueueDeploymentAlerts(items, loaded, projects);

beforeEach(() => {
  jest.clearAllMocks();
  clearAlertedKueueEvents();
  jest.mocked(useNotification).mockReturnValue(notification);
  jest
    .mocked(useIsAreaAvailable)
    .mockReturnValue({ status: true } as ReturnType<typeof useIsAreaAvailable>);
});

it.each([Status.Failed, Status.Inadmissible, Status.Preempted])(
  'should notify %s once, share startup deduplication, and reset after recovery',
  (status) => {
    const hook = testHook(useAlerts)([], true);
    const item = deployment(status);
    const notify = status === Status.Failed ? notification.error : notification.warning;
    hook.rerender([item], true);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toBe(
      status === Status.Failed
        ? 'Model deployment failed'
        : status === Status.Preempted
        ? 'Model deployment preempted'
        : 'Model deployment is inadmissible',
    );
    notifyKueueDeploymentStatus(model, item.status?.kueueStatus, notification, mockNavigate);
    hook.rerender([deployment()], true);
    hook.rerender([item], true);
    expect(notify).toHaveBeenCalledTimes(1);
    hook.rerender([deployment(Status.Queued)], true);
    hook.rerender([item], true);
    expect(notify).toHaveBeenCalledTimes(2);
    hook.unmount();
    const remounted = testHook(useAlerts)([item], true);
    expect(notify).toHaveBeenCalledTimes(2);
    remounted.unmount();
  },
);

it('should baseline history without suppressing the startup poller', () => {
  const item = deployment(Status.Failed);
  const hook = testHook(useAlerts)([item], true);
  expect(notification.error).not.toHaveBeenCalled();
  notifyKueueDeploymentStatus(model, item.status?.kueueStatus, notification, mockNavigate);
  hook.rerender([item], true);
  expect(notification.error).toHaveBeenCalledTimes(1);
});

it.each([Status.Failed, Status.Inadmissible, Status.Preempted])(
  'should track timestamps only for preemption (%s)',
  (status) => {
    const hook = testHook(useAlerts)([], true);
    hook.rerender([deployment(status)], true);
    hook.rerender([deployment(status, 'T2')], true);
    const notify = status === Status.Failed ? notification.error : notification.warning;
    expect(notify).toHaveBeenCalledTimes(status === Status.Preempted ? 2 : 1);
  },
);

it('should preserve a startup-only alert when a stale list reports Queued', () => {
  const hook = testHook(useAlerts)([deployment(Status.Queued)], true);
  const info = { status: Status.Failed };
  notifyKueueDeploymentStatus(model, info, notification, mockNavigate);
  hook.rerender([deployment(Status.Queued)], true);
  hook.rerender(
    [{ ...deployment(), status: { state: ModelDeploymentState.PENDING, kueueStatus: info } }],
    true,
  );
  expect(notification.error).toHaveBeenCalledTimes(1);
});

it('should keep replacement UIDs and namespaces independent', () => {
  const info: KueueWorkloadStatusWithMessage = { status: Status.Failed };
  for (const metadata of [
    model.metadata,
    { ...model.metadata, uid: 'replacement' },
    { ...model.metadata, namespace: 'another' },
  ]) {
    notifyKueueDeploymentStatus({ ...model, metadata }, info, notification, mockNavigate);
  }
  expect(notification.error).toHaveBeenCalledTimes(3);
});

it.each([Status.Failed, Status.Preempted, Status.Inadmissible])(
  'should attach working notification actions for %s',
  (status) => {
    const hook = testHook(useAlerts)([], true);
    hook.rerender([deployment(status)], true);
    const notify = status === Status.Failed ? notification.error : notification.warning;
    const actions = notify.mock.calls[0][2];
    expect(actions.map((action: { title: string }) => action.title)).toEqual(
      status === Status.Failed ? ['Redeploy model', 'View details'] : ['View details'],
    );
    actions.forEach((action: { onClick: () => void }) => action.onClick());
    expect(mockNavigate).toHaveBeenLastCalledWith(
      expect.stringContaining('/deployments/internal/project?modelUID='),
    );
  },
);
