import {
  commonFetch,
  K8sStatusError as SdkK8sStatusError,
} from '@openshift/dynamic-plugin-sdk-utils';
import { K8sStatusError } from '../../errorUtils';
import { fetchPodLogSnapshot, PodLogHttpError } from '../podLogs';

jest.mock('@openshift/dynamic-plugin-sdk-utils', () => ({
  ...jest.requireActual('@openshift/dynamic-plugin-sdk-utils'),
  commonFetch: jest.fn(),
}));

const fetchMock = jest.mocked(commonFetch);
const target = { namespace: 'test-project', podName: 'predictor', containerName: 'name&value' };

beforeEach(() => {
  fetchMock.mockReset();
});

it.each([false, true])('requests a bounded snapshot (previous=%s)', async (previous) => {
  const { signal } = new AbortController();
  const text = '{"kind":"Status","code":403}';
  fetchMock.mockResolvedValue({ ok: true, text: () => Promise.resolve(text) } as Response);
  await expect(fetchPodLogSnapshot({ ...target, previous, signal })).resolves.toBe(text);
  const [url, options] = fetchMock.mock.calls[0];
  const request = new URL(String(url), 'https://dashboard.example');
  expect(request.pathname).toMatch(/\/namespaces\/test-project\/pods\/predictor\/log$/);
  expect(request.searchParams.get('container')).toBe(target.containerName);
  expect(request.searchParams.get('tailLines')).toBe('500');
  expect(request.searchParams.get('limitBytes')).toBe('262144');
  expect(request.searchParams.get('previous')).toBe(previous ? 'true' : null);
  expect(options?.signal).toBe(signal);
});

it('preserves an SDK Kubernetes error', async () => {
  const error = new K8sStatusError({
    apiVersion: 'v1',
    kind: 'Status',
    code: 404,
    message: 'Pod not found',
    reason: 'NotFound',
    status: 'Failure',
  });
  fetchMock.mockRejectedValue(error);
  await expect(fetchPodLogSnapshot({ ...target, previous: false })).rejects.toBe(error);
});

it.each([400, 403, 404])('normalizes the SDK status error with code %s', async (code) => {
  const status = {
    apiVersion: 'v1',
    kind: 'Status',
    code,
    message: 'Request failed',
    reason: 'Failure',
    status: 'Failure' as const,
  };
  fetchMock.mockRejectedValue(new SdkK8sStatusError(status));
  const request = fetchPodLogSnapshot({ ...target, previous: false });
  await expect(request).rejects.toBeInstanceOf(PodLogHttpError);
  await expect(request).rejects.toMatchObject({ status: code, kubernetesMessage: status.message });
});

it('rejects an unsuccessful response returned by the SDK', async () => {
  fetchMock.mockResolvedValue({ ok: false, status: 403 } as Response);
  const request = fetchPodLogSnapshot({ ...target, previous: false });
  await expect(request).rejects.toBeInstanceOf(PodLogHttpError);
  await expect(request).rejects.toMatchObject({ status: 403 });
});
