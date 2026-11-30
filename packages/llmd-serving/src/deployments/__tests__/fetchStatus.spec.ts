import { k8sGetResource, k8sListResourceItems } from '@openshift/dynamic-plugin-sdk-utils';
import { mockPodK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPodK8sResource';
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
