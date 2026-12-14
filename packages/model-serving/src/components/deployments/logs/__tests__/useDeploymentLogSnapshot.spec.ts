import { act, renderHook } from '@testing-library/react';
import { checkAccess } from '@odh-dashboard/k8s-core/api/accessReview';
import { fetchPodLogSnapshot, PodLogHttpError } from '@odh-dashboard/k8s-core/api/podLogs';
import { useDeploymentLogSnapshot } from '../useDeploymentLogSnapshot';

jest.mock('@odh-dashboard/ui-core/utilities', () => ({ POLL_INTERVAL: 5000 }));
jest.mock('@odh-dashboard/k8s-core/api/accessReview');
jest.mock('@odh-dashboard/k8s-core/api/podLogs', () => ({
  ...jest.requireActual('@odh-dashboard/k8s-core/api/podLogs'),
  fetchPodLogSnapshot: jest.fn(),
}));

const access = jest.mocked(checkAccess);
const fetchLogs = jest.mocked(fetchPodLogSnapshot);
const target = { podUid: 'uid', podName: 'pod', containerName: 'container', previous: false };

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-03T00:00:00Z'));
  access.mockReset().mockResolvedValue(true);
  fetchLogs.mockReset().mockResolvedValue('base');
});

afterEach(() => jest.useRealTimers());

it('should check Current for new output without replacing the applied snapshot', async () => {
  const { result } = renderHook(() => useDeploymentLogSnapshot('project', target));
  await act(async () => {
    await Promise.resolve();
  });
  expect(result.current.state).toMatchObject({ text: 'base', hasNewOutput: false });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(4999);
  });
  expect(fetchLogs).toHaveBeenCalledTimes(1);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1);
  });
  expect(fetchLogs).toHaveBeenCalledTimes(2);
  expect(result.current.state).toMatchObject({ text: 'base', hasNewOutput: false });
  fetchLogs.mockResolvedValueOnce('rolled tail');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30000);
  });
  expect(result.current.state).toMatchObject({
    text: 'base',
    hasNewOutput: true,
    refreshing: false,
    lastRefreshedAt: Date.parse('2026-12-03T00:00:00Z'),
  });
});

it('should track empty snapshots and clear freshness for an empty probe', async () => {
  fetchLogs.mockResolvedValueOnce('');
  const { result } = renderHook(() => useDeploymentLogSnapshot('project', target));
  await act(async () => {
    await Promise.resolve();
  });
  expect(result.current.state).toMatchObject({ text: '', hasNewOutput: false });
  fetchLogs.mockResolvedValueOnce('first line');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30000);
  });
  expect(result.current.state).toMatchObject({ text: '', hasNewOutput: true });
  fetchLogs.mockResolvedValueOnce('');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30000);
  });
  expect(result.current.state).toMatchObject({ text: '', hasNewOutput: false });
});

it('should abort an in-flight probe for manual refresh and ignore its late result', async () => {
  let resolveProbe!: (text: string) => void;
  const { result } = renderHook(() => useDeploymentLogSnapshot('project', target));
  await act(async () => {
    await Promise.resolve();
  });
  fetchLogs.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveProbe = resolve;
    }),
  );
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30000);
  });
  const { signal } = fetchLogs.mock.calls[1][0];
  fetchLogs.mockResolvedValueOnce('forced');
  await act(async () => {
    result.current.refresh();
  });
  expect(signal?.aborted).toBe(true);
  expect(result.current.state).toMatchObject({ text: 'forced', hasNewOutput: false });
  await act(async () => {
    resolveProbe('stale');
  });
  expect(result.current.state).toMatchObject({ text: 'forced', hasNewOutput: false });
});

it('should allow Previous manual refresh without background requests', async () => {
  const { result } = renderHook(() =>
    useDeploymentLogSnapshot('project', { ...target, previous: true }),
  );
  await act(async () => {
    await Promise.resolve();
  });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(60000);
  });
  expect(fetchLogs).toHaveBeenCalledTimes(1);
  fetchLogs.mockResolvedValueOnce('previous refreshed');
  await act(async () => {
    result.current.refresh();
  });
  expect(fetchLogs.mock.calls[1][0].previous).toBe(true);
  expect(result.current.state).toMatchObject({ text: 'previous refreshed', hasNewOutput: false });
});

it('should cancel and ignore obsolete probes after replacement and unmount', async () => {
  let resolveProbe!: (text: string) => void;
  const { result, rerender, unmount } = renderHook(
    ({ uid }) => useDeploymentLogSnapshot('project', { ...target, podUid: uid }),
    { initialProps: { uid: 'first' } },
  );
  await act(async () => {
    await Promise.resolve();
  });
  fetchLogs.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveProbe = resolve;
    }),
  );
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30000);
  });
  const { signal } = fetchLogs.mock.calls[1][0];
  rerender({ uid: 'replacement' });
  await act(async () => {
    await Promise.resolve();
  });
  expect(signal?.aborted).toBe(true);
  await act(async () => {
    resolveProbe('stale');
  });
  expect(result.current.state).toMatchObject({ text: 'base', hasNewOutput: false });
  fetchLogs.mockReturnValueOnce(
    new Promise((resolve) => {
      void resolve;
    }),
  );
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30000);
  });
  const lastSignal = fetchLogs.mock.calls.at(-1)?.[0].signal;
  unmount();
  expect(lastSignal?.aborted).toBe(true);
});

it('should preserve freshness on transient probe errors and stop on denial', async () => {
  const { result } = renderHook(() => useDeploymentLogSnapshot('project', target));
  await act(async () => {
    await Promise.resolve();
  });
  fetchLogs.mockResolvedValueOnce('new');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30000);
  });
  fetchLogs.mockRejectedValueOnce(new Error('network'));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(5000);
  });
  expect(result.current.state).toMatchObject({ text: 'base', hasNewOutput: true });
  fetchLogs.mockRejectedValueOnce(new PodLogHttpError(403));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30000);
  });
  expect(result.current.state).toMatchObject({ status: 'denied' });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(60000);
  });
  expect(fetchLogs).toHaveBeenCalledTimes(4);
});

it('should stop checking when a Pod becomes unavailable', async () => {
  const { result } = renderHook(() => useDeploymentLogSnapshot('project', target));
  await act(async () => {
    await Promise.resolve();
  });
  fetchLogs.mockRejectedValueOnce(new PodLogHttpError(404));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30000);
  });
  expect(result.current.state).toMatchObject({ status: 'unavailable' });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(60000);
  });
  expect(fetchLogs).toHaveBeenCalledTimes(2);
});

it('should retry a failed manual refresh', async () => {
  const { result } = renderHook(() => useDeploymentLogSnapshot('project', target));
  await act(async () => {
    await Promise.resolve();
  });
  fetchLogs.mockRejectedValueOnce(new Error('network'));
  await act(async () => {
    result.current.refresh();
  });
  expect(result.current.state).toMatchObject({ status: 'fetch-error' });
  fetchLogs.mockResolvedValueOnce('recovered');
  await act(async () => {
    result.current.refresh();
  });
  expect(result.current.state).toMatchObject({ text: 'recovered', hasNewOutput: false });
});
