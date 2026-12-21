import { mockInferenceServiceK8sResource } from '@odh-dashboard/model-serving/__mocks__/mockInferenceServiceK8sResource';
import { mockPodK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPodK8sResource';
import { ModelDeploymentState } from '@odh-dashboard/model-serving/shared';
import { getNIMDeploymentStatus } from './status';

describe('getNIMDeploymentStatus', () => {
  const crashingPod = () =>
    mockPodK8sResource({
      labels: { 'app.kubernetes.io/name': 'test-nim' },
      containerStatuses: [
        {
          name: 'nim-container',
          ready: false,
          state: {
            waiting: {
              reason: 'CrashLoopBackOff',
              message: 'Back-off restarting failed container',
            },
          },
        },
      ],
    });

  it('should return LOADING when InferenceService is undefined', () => {
    const result = getNIMDeploymentStatus(undefined, [], 'test-nim');

    expect(result.state).toBe(ModelDeploymentState.LOADING);
    expect(result.message).toBe('Waiting for NIM Operator to provision InferenceService');
    expect(result.stoppedStates).toBeUndefined();
  });

  it('should derive status from InferenceService when it exists', () => {
    const is = mockInferenceServiceK8sResource({
      name: 'test-nim',
      namespace: 'test-project',
    });

    const result = getNIMDeploymentStatus(is, [], 'test-nim');

    expect(result.state).toBeDefined();
    expect(typeof result.state).toBe('string');
  });

  it('should match pod by app.kubernetes.io/name label and ignore unrelated crashing pods', () => {
    const is = mockInferenceServiceK8sResource({
      name: 'test-nim',
      namespace: 'test-project',
      activeModelState: 'Pending',
      targetModelState: 'Loading',
    });

    const matchingPod = mockPodK8sResource({
      name: 'test-nim-pod',
      namespace: 'test-project',
      isRunning: true,
      labels: { 'app.kubernetes.io/name': 'test-nim' },
    });

    const unmatchedPod = mockPodK8sResource({
      name: 'other-pod',
      namespace: 'test-project',
      labels: { 'app.kubernetes.io/name': 'other-service' },
      containerStatuses: crashingPod().status?.containerStatuses,
    });

    const result = getNIMDeploymentStatus(is, [unmatchedPod, matchingPod], 'test-nim');

    expect(result.state).toBe(ModelDeploymentState.LOADING);
    expect(result.message).toBe('Loading');
  });

  it('should report a crashing runtime container when the model is not serving', () => {
    const is = mockInferenceServiceK8sResource({
      name: 'test-nim',
      activeModelState: 'Pending',
      targetModelState: 'Loading',
    });

    const result = getNIMDeploymentStatus(is, [crashingPod()], 'test-nim');

    expect(result.state).toBe(ModelDeploymentState.FAILED_TO_LOAD);
    expect(result.message).toBe(
      'Container nim-container is in CrashLoopBackOff: Back-off restarting failed container',
    );
  });

  it('should report an init container image failure when the model is not serving', () => {
    const is = mockInferenceServiceK8sResource({
      name: 'test-nim',
      activeModelState: 'Pending',
      targetModelState: 'Loading',
    });
    const pod = mockPodK8sResource({
      labels: { 'app.kubernetes.io/name': 'test-nim' },
      containerStatuses: [
        { name: 'nim-container', ready: false, state: { waiting: { reason: 'PodInitializing' } } },
      ],
      initContainerStatuses: [
        {
          name: 'model-download',
          ready: false,
          state: {
            waiting: { reason: 'ImagePullBackOff', message: 'Failed to pull model download image' },
          },
        },
      ],
    });

    const result = getNIMDeploymentStatus(is, [pod], 'test-nim');

    expect(result.state).toBe(ModelDeploymentState.FAILED_TO_LOAD);
    expect(result.message).toBe(
      'Container model-download is in ImagePullBackOff: Failed to pull model download image',
    );
  });

  it.each([
    [ModelDeploymentState.LOADED, 'Loaded'],
    [ModelDeploymentState.LOADING, 'Redeploying'],
    [ModelDeploymentState.PENDING, 'Redeploying'],
  ])(
    'should preserve %s and its message when an active model is Loaded',
    (targetState, message) => {
      const is = mockInferenceServiceK8sResource({
        name: 'test-nim',
        targetModelState: targetState,
      });

      const result = getNIMDeploymentStatus(is, [crashingPod()], 'test-nim');

      expect(result.state).toBe(targetState);
      expect(result.message).toBe(message);
    },
  );

  it('should leave normal container startup in Loading', () => {
    const is = mockInferenceServiceK8sResource({
      name: 'test-nim',
      activeModelState: 'Pending',
      targetModelState: 'Loading',
    });
    const pod = mockPodK8sResource({
      labels: { 'app.kubernetes.io/name': 'test-nim' },
      containerStatuses: [
        {
          name: 'nim-container',
          ready: false,
          state: { waiting: { reason: 'ContainerCreating' } },
        },
      ],
    });

    const result = getNIMDeploymentStatus(is, [pod], 'test-nim');

    expect(result.state).toBe(ModelDeploymentState.LOADING);
    expect(result.message).toBe('Loading');
  });

  it('should prefer Running pod over Pending during re-rollout', () => {
    const is = mockInferenceServiceK8sResource({
      name: 'test-nim',
      namespace: 'test-project',
    });

    const pendingPod = mockPodK8sResource({
      name: 'test-nim-new-pod',
      namespace: 'test-project',
      isPending: true,
      isRunning: false,
      labels: { 'app.kubernetes.io/name': 'test-nim' },
    });

    const runningPod = mockPodK8sResource({
      name: 'test-nim-old-pod',
      namespace: 'test-project',
      isRunning: true,
      labels: { 'app.kubernetes.io/name': 'test-nim' },
    });

    const result = getNIMDeploymentStatus(is, [pendingPod, runningPod], 'test-nim');

    expect(result.state).not.toBe(ModelDeploymentState.FAILED_TO_LOAD);
  });

  it('should handle empty pods array', () => {
    const is = mockInferenceServiceK8sResource({
      name: 'test-nim',
      namespace: 'test-project',
    });

    const result = getNIMDeploymentStatus(is, [], 'test-nim');

    expect(result.state).toBeDefined();
    expect(result).toHaveProperty('message');
  });
});
