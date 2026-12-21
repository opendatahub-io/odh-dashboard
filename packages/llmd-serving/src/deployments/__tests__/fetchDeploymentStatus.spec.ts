import { k8sGetResource, k8sListResourceItems } from '@openshift/dynamic-plugin-sdk-utils';
import { K8sStatusError } from '@odh-dashboard/k8s-core';
import type { WorkloadKind } from '@odh-dashboard/k8s-core';
import { PodModel, WorkloadModel } from '@odh-dashboard/k8s-core/api/models';
import { mockPodK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPodK8sResource';
import { KueueWorkloadStatus } from '@odh-dashboard/k8s-core/kueue/types';
import { ModelDeploymentState } from '@odh-dashboard/model-serving/shared';
import { mockLLMInferenceServiceK8sResource } from '../../__mocks__/mockLLMInferenceServiceK8sResource';
import { fetchDeploymentStatus } from '../fetchDeploymentStatus';

jest.mock('@openshift/dynamic-plugin-sdk-utils', () => ({
  ...jest.requireActual('@openshift/dynamic-plugin-sdk-utils'),
  k8sGetResource: jest.fn(),
  k8sListResourceItems: jest.fn(),
}));

beforeEach(() => jest.resetAllMocks());

it.each([
  ['Evicted', 'True', 'Preempted', 'Higher priority job', KueueWorkloadStatus.Preempted],
  ['Finished', 'True', 'Failed', 'Deployment failed', KueueWorkloadStatus.Failed],
  [
    'QuotaReserved',
    'False',
    'Pending',
    'request (8) > maximum capacity (4)',
    KueueWorkloadStatus.Inadmissible,
  ],
] as const)(
  'should fetch and map %s for the LLM startup fetcher',
  async (type, status, reason, message, expected) => {
    const model = mockLLMInferenceServiceK8sResource({ isReady: false });
    const pod = mockPodK8sResource({
      labels: {
        'app.kubernetes.io/name': model.metadata.name,
        'app.kubernetes.io/component': 'llminferenceservice-workload',
      },
    });
    pod.metadata.uid = 'model-pod-uid';
    pod.status = { phase: 'Pending' };
    const workload: WorkloadKind = {
      apiVersion: 'kueue.x-k8s.io/v1beta2',
      kind: 'Workload',
      metadata: {
        name: 'workload-1',
        ownerReferences: [
          { apiVersion: 'v1', kind: 'Pod', name: pod.metadata.name, uid: 'model-pod-uid' },
        ],
      },
      spec: { podSets: [] },
      status: {
        conditions: [{ type, status, reason, message, lastTransitionTime: '2026-11-23T12:00:00Z' }],
      },
    };
    jest.mocked(k8sGetResource).mockResolvedValue(model);
    jest
      .mocked(k8sListResourceItems)
      .mockResolvedValueOnce([pod])
      .mockResolvedValueOnce([workload]);
    const result = await fetchDeploymentStatus(model.metadata.name, model.metadata.namespace);
    expect(result).toMatchObject({
      modelServingPlatformId: 'llmd-serving',
      model,
      status: {
        state: ModelDeploymentState.PENDING,
        kueueStatus: { status: expected, workloadName: 'workload-1' },
      },
    });
    expect(k8sListResourceItems).toHaveBeenCalledWith(
      expect.objectContaining({
        model: PodModel,
        queryOptions: expect.objectContaining({
          ns: model.metadata.namespace,
          queryParams: {
            labelSelector: `app.kubernetes.io/part-of=llminferenceservice,app.kubernetes.io/name=${model.metadata.name},app.kubernetes.io/component=llminferenceservice-workload`,
          },
        }),
      }),
    );
    expect(k8sListResourceItems).toHaveBeenCalledWith({
      model: WorkloadModel,
      queryOptions: { ns: model.metadata.namespace },
    });
  },
);

it('should propagate a failed deployment lookup', async () => {
  const error = new Error('Deployment lookup failed');
  jest.mocked(k8sGetResource).mockRejectedValue(error);
  jest.mocked(k8sListResourceItems).mockResolvedValue([]);
  await expect(fetchDeploymentStatus('model', 'project')).rejects.toBe(error);
});

it.each([403, 500])('should tolerate only a forbidden Pod lookup (%s)', async (code) => {
  const model = mockLLMInferenceServiceK8sResource({ isReady: true });
  const error = new K8sStatusError({
    apiVersion: 'v1',
    kind: 'Status',
    status: 'Failure',
    reason: 'Forbidden',
    code,
    message: 'Pod lookup failed',
  });
  jest.mocked(k8sGetResource).mockResolvedValue(model);
  jest.mocked(k8sListResourceItems).mockRejectedValue(error);
  const result = fetchDeploymentStatus(model.metadata.name, model.metadata.namespace);
  if (code === 403) {
    await expect(result).resolves.toMatchObject({
      model,
      status: { state: ModelDeploymentState.LOADED },
    });
  } else {
    await expect(result).rejects.toBe(error);
  }
});
