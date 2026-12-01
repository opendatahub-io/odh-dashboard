import {
  k8sGetResource,
  k8sListResourceItems,
  K8sStatusError,
} from '@openshift/dynamic-plugin-sdk-utils';
import { mockPodK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPodK8sResource';
import { WorkloadModel } from '@odh-dashboard/k8s-core/api/models';
import {
  mock403Error,
  mock404Error,
  mock500Error,
} from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import { KUEUE_QUEUE_LABEL } from '@odh-dashboard/k8s-core/kueue/workloadStatus';
import { mockLLMInferenceServiceK8sResource } from '@odh-dashboard/llmd-serving/__mocks__/mockLLMInferenceServiceK8sResource';
import { fetchLLMdDeploymentStatus } from '../status';

jest.mock('@openshift/dynamic-plugin-sdk-utils', () => ({
  ...jest.requireActual('@openshift/dynamic-plugin-sdk-utils'),
  k8sGetResource: jest.fn(),
  k8sListResourceItems: jest.fn(),
}));

const mockGet = jest.mocked(k8sGetResource);
const mockList = jest.mocked(k8sListResourceItems);

const unschedulableWorkloadPod = () =>
  mockPodK8sResource({
    name: 'test-llm-inference-service-workload',
    isPending: true,
    labels: {
      'app.kubernetes.io/part-of': 'llminferenceservice',
      'app.kubernetes.io/name': 'test-llm-inference-service',
      'app.kubernetes.io/component': 'llminferenceservice-workload',
    },
  });

describe('fetchLLMdDeploymentStatus', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockList.mockReset();
  });

  it.each([
    new K8sStatusError(mock404Error({ message: 'model not found' })),
    new Error('Kubernetes request failed (HTTP 404)'),
  ])('should return null for a missing deployment (%p)', async (error) => {
    mockGet.mockRejectedValue(error);

    await expect(fetchLLMdDeploymentStatus('model', 'project')).resolves.toBeNull();
    expect(mockList).not.toHaveBeenCalled();
  });

  it.each([
    new K8sStatusError(mock403Error({ message: 'model-404 is forbidden' })),
    new K8sStatusError(mock500Error({ message: 'Kubernetes request failed (HTTP 404)' })),
    new Error('HTTP 500 while fetching model-404'),
  ])('should preserve non-404 fetch errors (%p)', async (error) => {
    mockGet.mockRejectedValue(error);

    await expect(fetchLLMdDeploymentStatus('model-404', 'project')).rejects.toBe(error);
    expect(mockList).not.toHaveBeenCalled();
  });

  it('lists only workload pods for status, matching the watch path filter', async () => {
    mockGet.mockResolvedValue(mockLLMInferenceServiceK8sResource({ isReady: true }) as never);
    mockList.mockResolvedValue([unschedulableWorkloadPod()] as never);

    const result = await fetchLLMdDeploymentStatus('test-llm-inference-service', 'test-project');

    expect(mockList).toHaveBeenCalledWith(
      expect.objectContaining({
        queryOptions: expect.objectContaining({
          ns: 'test-project',
          queryParams: expect.objectContaining({
            labelSelector: expect.stringContaining(
              'app.kubernetes.io/component=llminferenceservice-workload',
            ),
          }),
        }),
      }),
    );
    // The fetched workload pod drives the state machine, not just the table.
    expect(result?.status?.state).toBe('FailedToLoad');
    expect(result?.modelServingPlatformId).toBe('llmd-serving');
  });

  it('tolerates pod listing failures — the InferenceService status stays authoritative', async () => {
    mockGet.mockResolvedValue(mockLLMInferenceServiceK8sResource({ isReady: true }) as never);
    mockList.mockRejectedValue(new Error('pods is forbidden'));

    const result = await fetchLLMdDeploymentStatus('test-llm-inference-service', 'test-project');

    expect(result?.status?.state).toBe('Loaded');
    expect(result?.status?.stoppedStates?.isRunning).toBe(true);
    expect(mockList).toHaveBeenCalledTimes(1);
    expect(result?.podDiscovery).toBeUndefined();
  });

  it.each([
    [new K8sStatusError(mock403Error({})), true, false],
    [new K8sStatusError(mock403Error({})), false, true],
    [new Error('Kubernetes request failed (HTTP 403)'), true, false],
    [
      new K8sStatusError(mock500Error({ message: 'Kubernetes request failed (HTTP 403)' })),
      true,
      true,
    ],
    [new Error('connection refused'), true, true],
  ])(
    'should preserve the service status on %p with allowForbiddenPodList set to %p',
    async (error, allowForbiddenPodList, reported) => {
      mockGet.mockResolvedValue(mockLLMInferenceServiceK8sResource({ isReady: true }) as never);
      mockList.mockRejectedValue(error);

      const result = await fetchLLMdDeploymentStatus('test-model', 'test-project', {
        allowForbiddenPodList,
      });

      expect(result?.status?.state).toBe('Loaded');
      expect(result?.podDiscovery?.error).toBe(reported ? error : undefined);
    },
  );

  it('should preserve cancellation when the Pod list aborts', async () => {
    const controller = new AbortController();
    mockGet.mockResolvedValue(mockLLMInferenceServiceK8sResource({ isReady: true }) as never);
    mockList.mockImplementation(() => {
      controller.abort();
      return Promise.reject(controller.signal.reason);
    });

    await expect(
      fetchLLMdDeploymentStatus('test-model', 'test-project', {
        allowForbiddenPodList: true,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('keeps a queued deployment starting even when its Ready condition is stale', async () => {
    const service = mockLLMInferenceServiceK8sResource({ isReady: true });
    service.metadata.labels = { ...service.metadata.labels, [KUEUE_QUEUE_LABEL]: 'queue' };
    const pod = unschedulableWorkloadPod();
    pod.metadata.uid = 'workload-pod';
    pod.status = { phase: 'Pending' };
    mockGet.mockResolvedValue(service as never);
    mockList.mockResolvedValueOnce([pod] as never).mockResolvedValueOnce([
      {
        metadata: {
          name: 'queued-workload',
          ownerReferences: [{ kind: 'Pod', uid: pod.metadata.uid }],
        },
        spec: { queueName: 'queue' },
        status: { conditions: [{ type: 'QuotaReserved', status: 'False', reason: 'Pending' }] },
      },
    ] as never);

    const { signal } = new AbortController();
    const result = await fetchLLMdDeploymentStatus('test-llm-inference-service', 'test-project', {
      includeKueue: true,
      signal,
    });

    expect(mockList).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        model: WorkloadModel,
        queryOptions: expect.objectContaining({ ns: 'test-project' }),
        fetchOptions: { requestInit: { signal } },
      }),
    );
    expect(result?.status).toMatchObject({
      state: 'Loaded',
      kueueStatus: { status: 'Queued' },
      stoppedStates: { isStarting: true, isRunning: false },
    });
  });

  it('skips the Workload API when the Kueue capability is unavailable', async () => {
    const service = mockLLMInferenceServiceK8sResource({ isReady: true });
    service.metadata.labels = { ...service.metadata.labels, [KUEUE_QUEUE_LABEL]: 'queue' };
    mockGet.mockResolvedValue(service as never);
    mockList.mockResolvedValue([unschedulableWorkloadPod()] as never);

    await fetchLLMdDeploymentStatus('test-llm-inference-service', 'test-project');

    expect(mockList).toHaveBeenCalledTimes(1);
  });

  it('returns null when the InferenceService is gone', async () => {
    mockGet.mockRejectedValue(new Error('the server could not find the requested resource (404)'));

    await expect(
      fetchLLMdDeploymentStatus('test-llm-inference-service', 'test-project'),
    ).resolves.toBeNull();
    expect(mockList).not.toHaveBeenCalled();
  });

  it('propagates non-404 lookup errors', async () => {
    mockGet.mockRejectedValue(new Error('connection refused'));

    await expect(
      fetchLLMdDeploymentStatus('test-llm-inference-service', 'test-project'),
    ).rejects.toThrow('connection refused');
  });
});
