import { KueueWorkloadStatus } from '@odh-dashboard/k8s-core/kueue/types';
import { mockPodK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPodK8sResource';
import { ModelDeploymentState } from '@odh-dashboard/model-serving/shared';
import { mockLLMInferenceServiceK8sResource } from '@odh-dashboard/llmd-serving/__mocks__/mockLLMInferenceServiceK8sResource';
import type { LLMInferenceServiceKind } from '../../types';
import {
  getLLMdDeploymentConditions,
  getLLMdDeploymentStatus,
  getLLMInferenceServiceModelState,
  getLLMInferenceServiceStatusMessage,
} from '../status';

describe('LLM inference service lifecycle state', () => {
  it('should expose a missing configuration reported without severity by the controller', () => {
    const service = mockLLMInferenceServiceK8sResource({
      conditions: [
        {
          type: 'Ready',
          status: 'False',
          reason: 'ConfigNotFound',
          message:
            'LLMInferenceServiceConfig "missing-config" not found in namespaces [test-project]',
        },
      ],
    });
    expect(getLLMInferenceServiceModelState(service)).toBe(ModelDeploymentState.FAILED_TO_LOAD);
    expect(getLLMInferenceServiceStatusMessage(service)).toContain('missing-config');
  });

  it('should expose a missing scaling CRD reported without severity by the controller', () => {
    const message = 'no matches for kind "ScaledObject" in version "keda.sh/v1alpha1"';
    const service = mockLLMInferenceServiceK8sResource({
      conditions: ['Ready', 'WorkloadsReady', 'MainWorkloadReady'].map((type) => ({
        type,
        status: 'False',
        reason: 'ScalingCRDNotFound',
        message,
      })),
    });

    expect(getLLMInferenceServiceModelState(service)).toBe(ModelDeploymentState.FAILED_TO_LOAD);
    expect(getLLMInferenceServiceStatusMessage(service)).toBe(message);
  });

  it('should keep a resource in deleting state until Kubernetes removes it', () => {
    const service = mockLLMInferenceServiceK8sResource({ deleted: true, isReady: true });
    service.metadata.finalizers = ['serving.kserve.io/finalizer'];
    expect(getLLMInferenceServiceModelState(service)).toBe(ModelDeploymentState.DELETING);
    expect(getLLMInferenceServiceStatusMessage(service)).toContain('delet');
  });

  it('should expose an explicit controller failure and its actionable message', () => {
    const service = mockLLMInferenceServiceK8sResource({});
    service.status = {
      conditions: [
        {
          type: 'Ready',
          status: 'False',
          severity: 'Error',
          reason: 'InvalidModelConfig',
          message: 'The referenced model configuration does not exist.',
        },
      ],
    };
    expect(getLLMInferenceServiceModelState(service)).toBe(ModelDeploymentState.FAILED_TO_LOAD);
    expect(getLLMInferenceServiceStatusMessage(service)).toBe(
      'The referenced model configuration does not exist.',
    );
  });

  it.each([
    'Progressing',
    'MinimumReplicasUnavailable',
    'Stopped',
    'GatewaysNotReady',
    'HTTPRouteNotObserved',
    'HTTPRoutesNotReady',
    'WaitingForGateway',
    'InferencePoolNotReady',
  ])('should preserve ordinary startup and stopped transitions: %s', (reason) => {
    const service = mockLLMInferenceServiceK8sResource({});
    service.status = {
      conditions: [{ type: 'Ready', status: 'False', severity: 'Error', reason }],
    };
    expect(getLLMInferenceServiceModelState(service)).toBe(ModelDeploymentState.PENDING);
  });

  it('should keep a progressing rollout pending while it still carries an older child error', () => {
    const service = mockLLMInferenceServiceK8sResource({
      conditions: [
        {
          type: 'RouterReady',
          status: 'False',
          severity: 'Error',
          reason: 'PreviousGatewayError',
          message: 'The previous gateway failed.',
        },
        { type: 'Ready', status: 'False', reason: 'Progressing', message: 'Deploying the model.' },
      ],
    });
    expect(getLLMInferenceServiceModelState(service)).toBe(ModelDeploymentState.PENDING);
    expect(getLLMInferenceServiceStatusMessage(service)).toBe('Deploying the model.');
  });

  it('should use the failing child condition when Ready is unknown', () => {
    const service = mockLLMInferenceServiceK8sResource({});
    service.status = {
      conditions: [
        { type: 'Ready', status: 'Unknown' },
        {
          type: 'RouterReady',
          status: 'False',
          severity: 'Error',
          reason: 'InvalidGateway',
          message: 'The selected gateway is not available.',
        },
      ],
    };
    expect(getLLMInferenceServiceModelState(service)).toBe(ModelDeploymentState.FAILED_TO_LOAD);
    expect(getLLMInferenceServiceStatusMessage(service)).toBe(
      'The selected gateway is not available.',
    );
  });

  it.each(['True', 'Unknown'])('should not treat a %s condition as a failure', (status) => {
    const service = mockLLMInferenceServiceK8sResource({});
    service.status = {
      conditions: [{ type: 'Ready', status, severity: 'Error', reason: 'InvalidModelConfig' }],
    };
    expect(getLLMInferenceServiceModelState(service)).toBe(
      status === 'True' ? ModelDeploymentState.LOADED : ModelDeploymentState.UNKNOWN,
    );
  });

  it.each(['True', 'False'])(
    'should ignore stale child errors when Ready is %s or stopped',
    (status) => {
      const service = mockLLMInferenceServiceK8sResource({});
      service.status = {
        conditions: [
          { type: 'Ready', status, reason: status === 'False' ? 'Stopped' : undefined },
          { type: 'PresetsCombined', status: 'False', severity: 'Error', reason: 'ConfigNotFound' },
        ],
      };
      expect(getLLMInferenceServiceModelState(service)).toBe(
        status === 'True' ? ModelDeploymentState.LOADED : ModelDeploymentState.PENDING,
      );
    },
  );

  it('should ignore informational conditions that do not gate readiness', () => {
    const service = mockLLMInferenceServiceK8sResource({});
    service.status = {
      conditions: [
        { type: 'Ready', status: 'False', reason: 'Progressing' },
        { type: 'GroupDegraded', status: 'False', severity: 'Error' },
      ],
    };
    expect(getLLMInferenceServiceModelState(service)).toBe(ModelDeploymentState.PENDING);
  });

  it('should preserve deadline failures without an explicit severity', () => {
    const service = mockLLMInferenceServiceK8sResource({});
    service.status = {
      conditions: [{ type: 'Ready', status: 'False', reason: 'ProgressDeadlineExceeded' }],
    };
    expect(getLLMInferenceServiceModelState(service)).toBe(ModelDeploymentState.FAILED_TO_LOAD);
    expect(getLLMInferenceServiceStatusMessage(service)).toBe('ProgressDeadlineExceeded');
  });

  it.each([undefined, 'Warning', 'Info'])(
    'should keep an unrecognized reason pending when severity is %s',
    (severity) => {
      const service = mockLLMInferenceServiceK8sResource({});
      service.status = {
        conditions: [{ type: 'Ready', status: 'False', reason: 'WaitingForDependency', severity }],
      };
      expect(getLLMInferenceServiceModelState(service)).toBe(ModelDeploymentState.PENDING);
    },
  );
});

describe('getLLMdDeploymentStatus', () => {
  const failureMessage = 'Back-off restarting failed container main';
  const mockCrashingPod = () =>
    mockPodK8sResource({
      containerStatuses: [
        {
          name: 'main',
          ready: false,
          state: { waiting: { reason: 'CrashLoopBackOff', message: failureMessage } },
        },
      ],
    });

  it.each(['False', 'Unknown', undefined])(
    'should expose a crashing pod and its message when Ready is %s',
    (status) => {
      const service = mockLLMInferenceServiceK8sResource({
        conditions: status
          ? [{ type: 'Ready', status, reason: 'Progressing', message: 'Deploying the model.' }]
          : [],
      });

      const result = getLLMdDeploymentStatus(service, [mockCrashingPod()]);

      expect(result.state).toBe(ModelDeploymentState.FAILED_TO_LOAD);
      expect(result.message).toBe(`Container main is in CrashLoopBackOff: ${failureMessage}`);
    },
  );

  it('should expose an init container image pull failure through the pod status', () => {
    const message = 'Failed to pull image for model initialization';
    const service = mockLLMInferenceServiceK8sResource({ isReady: false });
    const pod = mockPodK8sResource({
      initContainerStatuses: [
        {
          name: 'model-init',
          ready: false,
          state: { waiting: { reason: 'ImagePullBackOff', message } },
        },
      ],
    });

    const result = getLLMdDeploymentStatus(service, [pod]);

    expect(result.state).toBe(ModelDeploymentState.FAILED_TO_LOAD);
    expect(result.message).toBe(`Container model-init is in ImagePullBackOff: ${message}`);
  });

  it('should preserve the serving state and message despite a crashing pod', () => {
    const message = 'The model is serving requests.';
    const service = mockLLMInferenceServiceK8sResource({
      conditions: [{ type: 'Ready', status: 'True', message }],
    });

    const result = getLLMdDeploymentStatus(service, [mockCrashingPod()]);

    expect(result.state).toBe(ModelDeploymentState.LOADED);
    expect(result.message).toBe(message);
  });

  it('should prioritize deletion over a crashing pod', () => {
    const service = mockLLMInferenceServiceK8sResource({ deleted: true, isReady: false });

    const result = getLLMdDeploymentStatus(service, [mockCrashingPod()]);

    expect(result.state).toBe(ModelDeploymentState.DELETING);
    expect(result.message).toBe(
      'Waiting for Kubernetes and serving controllers to finish deleting this deployment.',
    );
  });

  it('should preserve scheduling failures even when the service reports ready', () => {
    const service = mockLLMInferenceServiceK8sResource({ isReady: true });
    const pod = mockPodK8sResource({ isPending: true });

    const result = getLLMdDeploymentStatus(service, [pod]);

    expect(result.state).toBe(ModelDeploymentState.FAILED_TO_LOAD);
    expect(result.message).toContain('Insufficient');
  });

  it('should preserve the stopping toggle and condition while a failed pod is removed', () => {
    const service = mockLLMInferenceServiceK8sResource({
      isStopped: true,
      conditions: [{ type: 'Ready', status: 'False', reason: 'Stopped' }],
    });

    const result = getLLMdDeploymentStatus(service, [mockCrashingPod()], {
      status: KueueWorkloadStatus.Queued,
    });

    expect(result.state).toBe(ModelDeploymentState.FAILED_TO_LOAD);
    expect(result.message).toBe(`Container main is in CrashLoopBackOff: ${failureMessage}`);
    expect(result.stoppedStates).toEqual({
      isRunning: false,
      isStopped: false,
      isStarting: false,
      isStopping: true,
    });
    expect(result.conditions).toContainEqual(
      expect.objectContaining({ type: 'Stopped', status: 'True' }),
    );
  });

  it('should retain Kueue admission priority in the toggle and conditions for a failed pod', () => {
    const service = mockLLMInferenceServiceK8sResource({ isReady: false });
    const kueueStatus = { status: KueueWorkloadStatus.Queued, queueName: 'test-queue' };

    const result = getLLMdDeploymentStatus(service, [mockCrashingPod()], kueueStatus);

    expect(result.state).toBe(ModelDeploymentState.FAILED_TO_LOAD);
    expect(result.message).toBe(`Container main is in CrashLoopBackOff: ${failureMessage}`);
    expect(result.kueueStatus).toEqual(kueueStatus);
    expect(result.stoppedStates).toEqual({
      isRunning: false,
      isStopped: false,
      isStarting: true,
      isStopping: false,
    });
    expect(result.conditions).toContainEqual(
      expect.objectContaining({ type: 'CreatePod', status: 'Unknown', inProgress: true }),
    );
  });

  it('should retain stopped state when no deployment pods remain', () => {
    const service = mockLLMInferenceServiceK8sResource({ isStopped: true, isReady: false });

    const result = getLLMdDeploymentStatus(service, [], { status: KueueWorkloadStatus.Queued });

    expect(result.state).toBe(ModelDeploymentState.PENDING);
    expect(result.stoppedStates).toEqual({
      isRunning: false,
      isStopped: true,
      isStarting: false,
      isStopping: false,
    });
  });
});

describe('getLLMdDeploymentConditions', () => {
  it('should include deployment requested from creationTimestamp', () => {
    const isvc = mockLLMInferenceServiceK8sResource({
      creationTimestamp: '2026-05-19T16:40:38Z',
    });
    const conditions = getLLMdDeploymentConditions(isvc);

    expect(conditions[0]).toEqual({
      type: 'DeploymentRequested',
      label: 'Request deployment',
      status: 'True',
      lastTransitionTime: '2026-05-19T16:40:38Z',
    });
  });

  it('should map Ready condition to Deployment ready', () => {
    const isvc = mockLLMInferenceServiceK8sResource({ isReady: true });
    const conditions = getLLMdDeploymentConditions(isvc);

    const readyCondition = conditions.find((c) => c.type === 'Ready');
    expect(readyCondition).toBeDefined();
    expect(readyCondition?.label).toBe('Deployment ready');
    expect(readyCondition?.status).toBe('True');
  });

  it('should show Deployment stopped when Ready has reason Stopped', () => {
    const isvc: LLMInferenceServiceKind = {
      ...mockLLMInferenceServiceK8sResource({}),
      status: {
        conditions: [
          {
            type: 'Ready',
            status: 'False',
            reason: 'Stopped',
            message: 'Deployment has been stopped',
            lastTransitionTime: '2026-05-26T13:50:00Z',
          },
        ],
      },
    };
    const conditions = getLLMdDeploymentConditions(isvc);

    const stoppedCondition = conditions.find((c) => c.type === 'Stopped');
    expect(stoppedCondition).toBeDefined();
    expect(stoppedCondition?.label).toBe('Deployment stopped');
    expect(stoppedCondition?.status).toBe('True');
    expect(conditions.find((c) => c.type === 'Ready')).toBeUndefined();
  });

  it('should show error message for failed conditions', () => {
    const isvc: LLMInferenceServiceKind = {
      ...mockLLMInferenceServiceK8sResource({}),
      status: {
        conditions: [
          {
            type: 'WorkloadsReady',
            status: 'False',
            reason: 'MinimumReplicasUnavailable',
            message: 'Deployment does not have minimum availability.',
            lastTransitionTime: '2026-05-26T13:50:48Z',
          },
          {
            type: 'MainWorkloadReady',
            status: 'False',
            reason: 'MinimumReplicasUnavailable',
            message: 'Deployment does not have minimum availability.',
            lastTransitionTime: '2026-05-26T13:50:48Z',
          },
          {
            type: 'Ready',
            status: 'False',
            reason: 'MinimumReplicasUnavailable',
            lastTransitionTime: '2026-05-26T13:50:48Z',
          },
        ],
      },
    };
    const conditions = getLLMdDeploymentConditions(isvc);

    const workload = conditions.find((c) => c.type === 'WorkloadsReady');
    expect(workload).toBeDefined();
    const mainWorkload = workload?.children?.find((c) => c.type === 'MainWorkloadReady');
    expect(mainWorkload).toBeDefined();
    expect(mainWorkload?.status).toBe('False');
    expect(mainWorkload?.message).toBe('Deployment does not have minimum availability.');
  });

  it('should nest InferencePoolReady under Router / scheduler', () => {
    const isvc: LLMInferenceServiceKind = {
      ...mockLLMInferenceServiceK8sResource({}),
      status: {
        conditions: [
          {
            type: 'RouterReady',
            status: 'True',
            lastTransitionTime: '2026-05-26T13:51:21Z',
          },
          {
            type: 'InferencePoolReady',
            status: 'True',
            lastTransitionTime: '2026-05-26T13:50:40Z',
          },
          {
            type: 'HTTPRoutesReady',
            status: 'True',
            lastTransitionTime: '2026-05-26T13:50:48Z',
          },
          {
            type: 'SchedulerWorkloadReady',
            status: 'True',
            lastTransitionTime: '2026-05-26T13:51:21Z',
          },
          {
            type: 'Ready',
            status: 'True',
            lastTransitionTime: '2026-05-26T13:51:21Z',
          },
        ],
      },
    };
    const conditions = getLLMdDeploymentConditions(isvc);

    const router = conditions.find((c) => c.type === 'RouterReady');
    expect(router).toBeDefined();
    expect(router?.label).toBe('Router / scheduler');
    expect(router?.children).toHaveLength(3);
    expect(router?.children?.map((c) => c.type)).toEqual([
      'HTTPRoutesReady',
      'InferencePoolReady',
      'SchedulerWorkloadReady',
    ]);
  });

  it('should nest MainWorkloadReady under Model workload', () => {
    const isvc: LLMInferenceServiceKind = {
      ...mockLLMInferenceServiceK8sResource({}),
      status: {
        conditions: [
          {
            type: 'WorkloadsReady',
            status: 'False',
            reason: 'MinimumReplicasUnavailable',
            message: 'Deployment does not have minimum availability.',
            lastTransitionTime: '2026-05-26T13:50:48Z',
          },
          {
            type: 'MainWorkloadReady',
            status: 'False',
            reason: 'MinimumReplicasUnavailable',
            message: 'Deployment does not have minimum availability.',
            lastTransitionTime: '2026-05-26T13:50:48Z',
          },
          {
            type: 'Ready',
            status: 'False',
            reason: 'MinimumReplicasUnavailable',
            lastTransitionTime: '2026-05-26T13:50:48Z',
          },
        ],
      },
    };
    const conditions = getLLMdDeploymentConditions(isvc);

    const workload = conditions.find((c) => c.type === 'WorkloadsReady');
    expect(workload).toBeDefined();
    expect(workload?.label).toBe('Model workload');
    expect(workload?.children).toHaveLength(1);
    expect(workload?.children?.[0].type).toBe('MainWorkloadReady');
    expect(workload?.children?.[0].label).toBe('Main workload ready');
  });

  it('should filter out conditions with reason Stopped', () => {
    const isvc: LLMInferenceServiceKind = {
      ...mockLLMInferenceServiceK8sResource({}),
      status: {
        conditions: [
          {
            type: 'WorkloadsReady',
            status: 'False',
            reason: 'Stopped',
            lastTransitionTime: '2026-05-26T13:50:48Z',
          },
          {
            type: 'MainWorkloadReady',
            status: 'False',
            reason: 'Stopped',
            lastTransitionTime: '2026-05-26T13:50:48Z',
          },
          {
            type: 'Ready',
            status: 'False',
            reason: 'Stopped',
            lastTransitionTime: '2026-05-26T13:50:00Z',
          },
        ],
      },
    };
    const conditions = getLLMdDeploymentConditions(isvc);

    expect(conditions.find((c) => c.type === 'WorkloadsReady')).toBeUndefined();
    expect(conditions.find((c) => c.type === 'Stopped')).toBeDefined();
    expect(conditions.find((c) => c.type === 'Stopped')?.label).toBe('Deployment stopped');
  });

  it('should skip conditions not present on the resource', () => {
    const isvc: LLMInferenceServiceKind = {
      ...mockLLMInferenceServiceK8sResource({}),
      status: {
        conditions: [
          {
            type: 'Ready',
            status: 'True',
            lastTransitionTime: '2026-05-26T13:51:21Z',
          },
        ],
      },
    };
    const conditions = getLLMdDeploymentConditions(isvc);

    expect(conditions).toHaveLength(2);
    expect(conditions.map((c) => c.type)).toEqual(['DeploymentRequested', 'Ready']);
  });

  it('should handle resource with no status', () => {
    const isvc: LLMInferenceServiceKind = {
      ...mockLLMInferenceServiceK8sResource({}),
      status: undefined,
    };
    const conditions = getLLMdDeploymentConditions(isvc);

    expect(conditions).toHaveLength(1);
    expect(conditions.map((c) => c.type)).toEqual(['DeploymentRequested']);
  });

  it('should omit CreatePod entirely for non-Kueue deployments (no kueueStatus)', () => {
    const isvc: LLMInferenceServiceKind = {
      ...mockLLMInferenceServiceK8sResource({}),
      status: {
        conditions: [
          {
            type: 'PresetsCombined',
            status: 'Unknown',
            lastTransitionTime: '2026-05-26T13:49:27Z',
          },
        ],
      },
    };
    const conditions = getLLMdDeploymentConditions(isvc, null);

    expect(conditions.find((c) => c.type === 'CreatePod')).toBeUndefined();
  });

  it('should show CreatePod as Unknown with an in-progress spinner while merely Queued', () => {
    const isvc: LLMInferenceServiceKind = {
      ...mockLLMInferenceServiceK8sResource({}),
      status: undefined,
    };
    const conditions = getLLMdDeploymentConditions(isvc, {
      status: KueueWorkloadStatus.Queued,
      queueName: 'test-queue',
    });

    const createPod = conditions.find((c) => c.type === 'CreatePod');
    expect(createPod?.status).toBe('Unknown');
    expect(createPod?.inProgress).toBe(true);
  });

  it('should mark CreatePod as True once Kueue reports Admitted (quota reserved, scheduling gate lifted)', () => {
    const isvc: LLMInferenceServiceKind = {
      ...mockLLMInferenceServiceK8sResource({}),
      status: undefined,
    };
    const conditions = getLLMdDeploymentConditions(isvc, {
      status: KueueWorkloadStatus.Admitted,
      queueName: 'test-queue',
      timestamp: '2026-05-26T13:49:00Z',
    });

    const createPod = conditions.find((c) => c.type === 'CreatePod');
    expect(createPod?.status).toBe('True');
    expect(createPod?.inProgress).toBe(false);
    expect(createPod?.message).toBeUndefined();
    expect(createPod?.lastTransitionTime).toBe('2026-05-26T13:49:00Z');
  });

  it('should mark CreatePod as True once Kueue confirms the workload is Running (PodsReady)', () => {
    const isvc: LLMInferenceServiceKind = {
      ...mockLLMInferenceServiceK8sResource({}),
      status: undefined,
    };
    const conditions = getLLMdDeploymentConditions(isvc, {
      status: KueueWorkloadStatus.Running,
      queueName: 'test-queue',
      timestamp: '2026-05-26T13:50:00Z',
    });

    const createPod = conditions.find((c) => c.type === 'CreatePod');
    expect(createPod?.status).toBe('True');
    expect(createPod?.inProgress).toBe(false);
    expect(createPod?.message).toBeUndefined();
    expect(createPod?.lastTransitionTime).toBe('2026-05-26T13:50:00Z');
  });

  it('should still show the Kueue sub-step while BlockedOnPreemptionGates (quota reserved but pod creation still held)', () => {
    const isvc: LLMInferenceServiceKind = {
      ...mockLLMInferenceServiceK8sResource({}),
      status: undefined,
    };
    const conditions = getLLMdDeploymentConditions(isvc, {
      status: KueueWorkloadStatus.BlockedOnPreemptionGates,
      queueName: 'test-queue',
    });

    const createPod = conditions.find((c) => c.type === 'CreatePod');
    expect(createPod?.status).not.toBe('True');
  });

  it('should NOT mark CreatePod as True while AdmissionCheck is pending (Kueue only admits once all checks are ready)', () => {
    const isvc: LLMInferenceServiceKind = {
      ...mockLLMInferenceServiceK8sResource({}),
      status: undefined,
    };
    const conditions = getLLMdDeploymentConditions(isvc, {
      status: KueueWorkloadStatus.AdmissionCheck,
      queueName: 'test-queue',
    });

    const createPod = conditions.find((c) => c.type === 'CreatePod');
    expect(createPod?.status).not.toBe('True');
  });
});
