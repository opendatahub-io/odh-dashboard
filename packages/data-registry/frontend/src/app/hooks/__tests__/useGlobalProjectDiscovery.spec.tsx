import * as React from 'react';
import { act, render, renderHook, screen } from '@testing-library/react';
import { fetchGlobalProjectDiscovery } from '~/app/api/dataRegistry';
import {
  GlobalProjectDiscoveryProvider,
  useGlobalProjectDiscovery,
} from '~/app/hooks/useGlobalProjectDiscovery';

jest.mock('~/app/api/dataRegistry', () => ({
  fetchGlobalProjectDiscovery: jest.fn(),
}));

const mockFetchGlobalProjectDiscovery = jest.mocked(fetchGlobalProjectDiscovery);

const deferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

const strictWrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
  <React.StrictMode>{children}</React.StrictMode>
);

describe('useGlobalProjectDiscovery', () => {
  beforeEach(() => {
    mockFetchGlobalProjectDiscovery.mockReset();
  });

  it('restarts discovery after StrictMode effect replay and ignores the obsolete request', async () => {
    const obsoleteRequest = deferred<Awaited<ReturnType<typeof fetchGlobalProjectDiscovery>>>();
    const activeRequest = deferred<Awaited<ReturnType<typeof fetchGlobalProjectDiscovery>>>();
    const nextRequest = deferred<Awaited<ReturnType<typeof fetchGlobalProjectDiscovery>>>();
    mockFetchGlobalProjectDiscovery
      .mockReturnValueOnce(obsoleteRequest.promise)
      .mockReturnValueOnce(activeRequest.promise)
      .mockReturnValueOnce(nextRequest.promise);

    const { result } = renderHook(() => useGlobalProjectDiscovery(), { wrapper: strictWrapper });

    expect(mockFetchGlobalProjectDiscovery).toHaveBeenCalledTimes(2);
    await act(async () => {
      obsoleteRequest.resolve({ state: 'unset', projects: [] });
      await obsoleteRequest.promise;
    });
    expect(result.current[1]).toBe(false);

    await act(async () => {
      activeRequest.resolve({ state: 'selected', projects: [{ namespace: 'shared-data' }] });
      await activeRequest.promise;
    });
    expect(result.current[1]).toBe(true);
    expect(result.current[0]).toEqual({
      state: 'selected',
      projects: [{ namespace: 'shared-data' }],
    });

    await act(async () => {
      void result.current[3]();
    });
    expect(mockFetchGlobalProjectDiscovery).toHaveBeenCalledTimes(3);
    expect(result.current[1]).toBe(true);
    expect(result.current[0]).toEqual({
      state: 'selected',
      projects: [{ namespace: 'shared-data' }],
    });
    await act(async () => {
      nextRequest.resolve({ state: 'unset', projects: [] });
      await nextRequest.promise;
    });
    expect(result.current[1]).toBe(true);
    expect(result.current[0]).toEqual({ state: 'unset', projects: [] });
  });

  it('shares one discovery request with nested consumers', async () => {
    mockFetchGlobalProjectDiscovery.mockResolvedValue({
      state: 'selected',
      projects: [{ namespace: 'shared-data' }],
    });
    const Reader: React.FC = () => {
      const [discovery, loaded] = useGlobalProjectDiscovery();
      return <span>{loaded ? discovery?.projects[0]?.namespace : 'loading'}</span>;
    };

    render(
      <GlobalProjectDiscoveryProvider>
        <Reader />
        <Reader />
      </GlobalProjectDiscoveryProvider>,
    );

    expect(await screen.findAllByText('shared-data')).toHaveLength(2);
    expect(mockFetchGlobalProjectDiscovery).toHaveBeenCalledTimes(1);
  });

  it('keeps a failed discovery error visible until a retry succeeds', async () => {
    const failedRequest = deferred<Awaited<ReturnType<typeof fetchGlobalProjectDiscovery>>>();
    const retryRequest = deferred<Awaited<ReturnType<typeof fetchGlobalProjectDiscovery>>>();
    mockFetchGlobalProjectDiscovery
      .mockResolvedValueOnce({ state: 'selected', projects: [{ namespace: 'shared-data' }] })
      .mockReturnValueOnce(failedRequest.promise)
      .mockReturnValueOnce(retryRequest.promise);

    const { result } = renderHook(() => useGlobalProjectDiscovery());
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current[1]).toBe(true);
    expect(result.current[2]).toBeUndefined();

    const failedRefresh = result.current[3]();
    await act(async () => {
      failedRequest.reject(new Error('discovery failed'));
      await failedRefresh;
    });
    expect(result.current[0]).toEqual({
      state: 'selected',
      projects: [{ namespace: 'shared-data' }],
    });
    expect(result.current[2]).toEqual(new Error('discovery failed'));

    let retry: Promise<void> | undefined;
    act(() => {
      retry = result.current[3]();
    });
    expect(result.current[2]).toEqual(new Error('discovery failed'));

    await act(async () => {
      retryRequest.resolve({ state: 'selected', projects: [{ namespace: 'shared-data' }] });
      await retry;
    });
    expect(result.current[2]).toBeUndefined();
  });
});
