import type { PodContainerStatus } from '@odh-dashboard/k8s-core';
import { mockPodK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPodK8sResource';
import { mockInferenceServiceK8sResource } from '../../../__mocks__/mockInferenceServiceK8sResource';
import { ModelDeploymentState } from '../../types';
import {
  checkModelPodStatus,
  getInferenceServiceModelState,
  getInferenceServiceStatusMessage,
} from '../kserveStatusUtils';

describe('checkModelPodStatus', () => {
  it.each(['initContainerStatuses', 'containerStatuses'] as const)(
    'should detect each failure reason in %s without a restart threshold',
    (statusField) => {
      for (const reason of [
        'CrashLoopBackOff',
        'ImagePullBackOff',
        'ErrImagePull',
        'CreateContainerConfigError',
        'CreateContainerError',
        'InvalidImageName',
      ]) {
        const pod = mockPodK8sResource({
          [statusField]: [
            {
              name: 'model',
              ready: false,
              restartCount: 0,
              state: { waiting: { reason, message: 'Runtime could not start' } },
            },
          ],
        });

        expect(checkModelPodStatus(pod)).toEqual({
          failedToSchedule: false,
          containerFailed: true,
          failureMessage: `Container model is in ${reason}: Runtime could not start`,
        });
      }
    },
  );

  it('should prioritize an init container failure over a regular container failure', () => {
    const pod = mockPodK8sResource({
      initContainerStatuses: [
        { name: 'download', ready: false, state: { waiting: { reason: 'ErrImagePull' } } },
      ],
      containerStatuses: [
        { name: 'model', ready: false, state: { waiting: { reason: 'CrashLoopBackOff' } } },
      ],
    });

    expect(checkModelPodStatus(pod).failureMessage).toBe('Container download is in ErrImagePull');
  });

  it.each<PodContainerStatus['state']>([
    { waiting: { reason: 'ContainerCreating' } },
    { waiting: { reason: 'PodInitializing' } },
    { waiting: {} },
    { waiting: true },
    { waiting: false },
    { running: true },
    { terminated: { reason: 'Completed', exitCode: 0 } },
    undefined,
  ])('should not classify normal or missing container state as failed: %j', (state) => {
    const pod = mockPodK8sResource({
      containerStatuses: [{ name: 'model', ready: false, state }],
      initContainerStatuses: [{ name: 'download', ready: true, state }],
    });

    expect(checkModelPodStatus(pod)).toEqual({ failedToSchedule: false, failureMessage: null });
  });

  it('should find a failed sidecar after a healthy container', () => {
    const pod = mockPodK8sResource({
      containerStatuses: [
        { name: 'model', ready: true, state: { running: true } },
        { name: 'sidecar', ready: false, state: { waiting: { reason: 'InvalidImageName' } } },
      ],
    });

    expect(checkModelPodStatus(pod)).toEqual({
      failedToSchedule: false,
      containerFailed: true,
      failureMessage: 'Container sidecar is in InvalidImageName',
    });
  });

  it.each([
    [{ reason: 'Error', exitCode: 1 }, ' (last exit: Error, code 1)'],
    [{ reason: 'OOMKilled', exitCode: 137 }, ' (last exit: OOMKilled, code 137)'],
    [{ exitCode: 0 }, ' (last exit: code 0)'],
    [true, ''],
    [undefined, ''],
  ] as const)(
    'should format CrashLoopBackOff with the last termination: %j',
    (terminated, detail) => {
      const pod = mockPodK8sResource({
        containerStatuses: [
          {
            name: 'model',
            ready: false,
            state: { waiting: { reason: 'CrashLoopBackOff', message: 'Back-off restarting' } },
            lastState: { terminated },
          },
        ],
      });

      expect(checkModelPodStatus(pod).failureMessage).toBe(
        `Container model is in CrashLoopBackOff${detail}: Back-off restarting`,
      );
    },
  );

  it('should not append stale termination details for image failures', () => {
    const pod = mockPodK8sResource({
      containerStatuses: [
        {
          name: 'model',
          ready: false,
          state: { waiting: { reason: 'ErrImagePull' } },
          lastState: { terminated: { reason: 'Error', exitCode: 1 } },
        },
      ],
    });

    expect(checkModelPodStatus(pod).failureMessage).toBe('Container model is in ErrImagePull');
  });

  it('should preserve Unschedulable priority and its scheduler message', () => {
    const pod = mockPodK8sResource({
      isPending: true,
      containerStatuses: [
        { name: 'model', ready: false, state: { waiting: { reason: 'CrashLoopBackOff' } } },
      ],
    });

    const result = checkModelPodStatus(pod);

    expect(result.failedToSchedule).toBe(true);
    expect(result.containerFailed).toBeFalsy();
    expect(result.failureMessage).toBe(pod.status?.conditions?.[0].message);
    expect(result.failureMessage).toContain('Insufficient');
  });

  it('should keep the scheduler fallback when an Unschedulable condition has no message', () => {
    const pod = mockPodK8sResource({ isPending: true });
    if (pod.status?.conditions?.[0]) {
      delete pod.status.conditions[0].message;
    }

    expect(checkModelPodStatus(pod)).toEqual({ failedToSchedule: true, failureMessage: null });
  });

  it('should ignore an old Unschedulable condition on a Running pod', () => {
    const pod = mockPodK8sResource({ isPending: true });
    if (pod.status) {
      pod.status.phase = 'Running';
    }

    expect(checkModelPodStatus(pod)).toEqual({ failedToSchedule: false, failureMessage: null });
  });

  it('should handle a missing pod, missing status, and empty container lists', () => {
    const pod = mockPodK8sResource({});
    delete pod.status;

    for (const model of [
      undefined,
      pod,
      mockPodK8sResource({ containerStatuses: [], initContainerStatuses: [] }),
    ]) {
      expect(checkModelPodStatus(model)).toEqual({ failedToSchedule: false, failureMessage: null });
    }
  });

  it('should recover when a previously failing container runs', () => {
    const pod = mockPodK8sResource({
      containerStatuses: [
        { name: 'model', ready: false, state: { waiting: { reason: 'CrashLoopBackOff' } } },
      ],
    });
    expect(checkModelPodStatus(pod).containerFailed).toBe(true);

    if (pod.status?.containerStatuses?.[0]) {
      pod.status.containerStatuses[0].state = { running: true };
    }

    expect(checkModelPodStatus(pod)).toEqual({ failedToSchedule: false, failureMessage: null });
  });
});

describe('InferenceService pod failure overrides', () => {
  it.each(['Pending', '', undefined])(
    'should expose a container failure when active state is %s',
    (activeModelState) => {
      const service = mockInferenceServiceK8sResource({
        activeModelState,
        targetModelState: 'Loading',
        missingStatus: activeModelState === undefined,
      });
      const podStatus = {
        failedToSchedule: false,
        containerFailed: true,
        failureMessage: 'Container model is in CrashLoopBackOff',
      };

      expect(getInferenceServiceModelState(service, podStatus)).toBe(
        ModelDeploymentState.FAILED_TO_LOAD,
      );
      expect(getInferenceServiceStatusMessage(service, podStatus)).toBe(podStatus.failureMessage);
    },
  );

  it('should retain scheduling failures and the insufficient resources fallback for serving models', () => {
    const service = mockInferenceServiceK8sResource({ activeModelState: 'Loaded' });
    const podStatus = { failedToSchedule: true };

    expect(getInferenceServiceModelState(service, podStatus)).toBe(
      ModelDeploymentState.FAILED_TO_LOAD,
    );
    expect(getInferenceServiceStatusMessage(service, podStatus)).toBe('Insufficient resources');
  });
});
