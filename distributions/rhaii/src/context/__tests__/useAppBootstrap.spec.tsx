import { act, renderHook, waitFor } from '@testing-library/react';
import { mockLlmdResourceList, mockServingResourceList } from './mockServingResourceList';
import { DASHBOARD_NAMESPACE_TIMEOUT_MS } from '../DashboardNamespaceContext';
import { useAppBootstrap, type AppBootstrap } from '../useAppBootstrap';

const jsonResponse = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body } as Response);

const errorResponse = (status: number): Response =>
  ({ ok: false, status, json: async () => ({}) } as Response);

const toUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input.url;
};

const SERVING_LLMD_URL = '/api/k8s/apis/serving.kserve.io/v1alpha2';
const SERVING_KSERVE_URL = '/api/k8s/apis/serving.kserve.io/v1beta1';
const SERVING_RUNTIME_URL = '/api/k8s/apis/serving.kserve.io/v1alpha1';

const routes: Record<string, Response> = {
  '/api/status': jsonResponse({
    kube: { namespace: 'rhaii-operator', userName: 'dev@redhat.com' },
  }),
  [SERVING_LLMD_URL]: jsonResponse(mockLlmdResourceList()),
  [SERVING_KSERVE_URL]: jsonResponse(mockServingResourceList('v1beta1', 'inferenceservices')),
  [SERVING_RUNTIME_URL]: jsonResponse(mockServingResourceList('v1alpha1', 'servingruntimes')),
};

const fetchMock = jest.fn<Promise<Response>, Parameters<typeof fetch>>();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation((input) => {
    const url = toUrl(input);
    if (!Object.hasOwn(routes, url)) {
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    }
    return Promise.resolve(routes[url]);
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  delete (globalThis as { fetch?: typeof fetch }).fetch;
});

describe('useAppBootstrap', () => {
  it('should resolve the state from both fetches', async () => {
    const { result } = renderHook(useAppBootstrap);

    await waitFor(() => expect(result.current.state?.initialDiscoveryPending).toBe(false));
    expect(result.current.error).toBeNull();
    expect(result.current.state).toEqual({
      namespace: 'rhaii-operator',
      userName: 'dev@redhat.com',
      capabilities: { llmdServing: true, kServe: true },
      unverifiedPlatforms: [],
      initialDiscoveryPending: false,
    });
  });

  it('should set the error and keep the state unset on failure', async () => {
    fetchMock.mockImplementation((input) =>
      toUrl(input) === '/api/status'
        ? Promise.resolve(errorResponse(500))
        : Promise.resolve(routes[toUrl(input)]),
    );

    const { result } = renderHook(useAppBootstrap);

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error).toEqual(new Error('Unable to load the server status (HTTP 500).'));
    expect(result.current.state).toBeNull();
  });

  it('should abort the in-flight discovery fetch when the status fetch fails', async () => {
    let discoveryAborted = false;
    fetchMock.mockImplementation((input, options) => {
      if (toUrl(input) === '/api/status') {
        return Promise.resolve(errorResponse(500));
      }
      return new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          discoveryAborted = true;
          reject(new DOMException('The operation was aborted', 'AbortError'));
        });
      });
    });

    const { result } = renderHook(useAppBootstrap);

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(discoveryAborted).toBe(true);
  });

  it('should map an abort to a timeout message', async () => {
    fetchMock.mockImplementation(() =>
      Promise.reject(new DOMException('The operation was aborted', 'AbortError')),
    );

    const { result } = renderHook(useAppBootstrap);

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error).toEqual(new Error('The server did not respond in time.'));
  });

  it('should map a timeout during the body read to a timeout message', async () => {
    // Headers arrive, but the body read is still pending when the timeout aborts —
    // the abort must not be misreported as a missing namespace.
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation((_input, options) =>
        Promise.resolve({
          ok: true,
          json: () =>
            new Promise((_resolve, reject) => {
              const signal = options?.signal;
              if (signal?.aborted) {
                reject(new DOMException('The operation was aborted', 'AbortError'));
                return;
              }
              signal?.addEventListener('abort', () =>
                reject(new DOMException('The operation was aborted', 'AbortError')),
              );
            }),
        } as unknown as Response),
      );

      const { result } = renderHook(useAppBootstrap);

      act(() => {
        jest.advanceTimersByTime(DASHBOARD_NAMESPACE_TIMEOUT_MS);
      });

      await waitFor(() => expect(result.current.error).not.toBeNull());
      expect(result.current.error).toEqual(new Error('The server did not respond in time.'));
    } finally {
      jest.useRealTimers();
    }
  });

  it('should wrap a non-Error rejection', async () => {
    fetchMock.mockImplementation(() => Promise.reject('gateway closed'));

    const { result } = renderHook(useAppBootstrap);

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error).toEqual(new Error('Bootstrap failed.'));
  });

  it('should share one abort signal across all bootstrap fetches', async () => {
    const { result } = renderHook(useAppBootstrap);
    await waitFor(() => expect(result.current.state?.initialDiscoveryPending).toBe(false));

    const signals = fetchMock.mock.calls.map(([, options]) => options?.signal);
    expect(signals).toHaveLength(4);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(new Set(signals).size).toBe(1);
  });

  it('should keep the healthy discovery request running when its sibling fails', async () => {
    let resolveKServe: (response: Response) => void = () => undefined;
    fetchMock.mockImplementation((input) => {
      const url = toUrl(input);
      if (url === SERVING_LLMD_URL) {
        return Promise.reject(new Error('discovery unavailable'));
      }
      if (url === SERVING_KSERVE_URL) {
        return new Promise((resolve) => {
          resolveKServe = resolve;
        });
      }
      return Promise.resolve(routes[url]);
    });

    const { result } = renderHook(useAppBootstrap);

    await act(async () => {
      resolveKServe(routes[SERVING_KSERVE_URL]);
    });

    expect(result.current.state?.capabilities).toEqual({ llmdServing: false, kServe: true });
    expect(result.current.state?.unverifiedPlatforms).toEqual(['llmdServing']);
  });

  it('should reload and clear the error', async () => {
    let status = errorResponse(503);
    fetchMock.mockImplementation((input) =>
      toUrl(input) === '/api/status'
        ? Promise.resolve(status)
        : Promise.resolve(routes[toUrl(input)]),
    );

    const { result } = renderHook(useAppBootstrap);
    await waitFor(() => expect(result.current.error).not.toBeNull());

    status = jsonResponse({ kube: { namespace: 'rhaii-operator' } });
    act(() => result.current.reload());

    await waitFor(() => expect(result.current.state).not.toBeNull());
    expect(result.current.error).toBeNull();
    // The whole bootstrap re-fetched, not just the failed route.
    expect(fetchMock.mock.calls.filter((c) => toUrl(c[0]) === '/api/status')).toHaveLength(2);
  });

  it('should abort both fetches when the timeout fires', async () => {
    jest.useFakeTimers();
    try {
      // Reject each fetch when its shared signal aborts, like a real transport.
      fetchMock.mockImplementation(
        (_input, options) =>
          new Promise((_resolve, reject) => {
            options?.signal?.addEventListener('abort', () =>
              reject(new DOMException('The operation was aborted', 'AbortError')),
            );
          }),
      );

      const { result } = renderHook(useAppBootstrap);

      act(() => {
        jest.advanceTimersByTime(DASHBOARD_NAMESPACE_TIMEOUT_MS);
      });

      await waitFor(() => expect(result.current.error).not.toBeNull());
      expect(result.current.error).toEqual(new Error('The server did not respond in time.'));
    } finally {
      jest.useRealTimers();
    }
  });

  it('should ignore a resolution that lands after unmount', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation();
    let resolveStatus: (value: Response) => void = () => undefined;
    fetchMock.mockImplementation((input) => {
      if (toUrl(input) === '/api/status') {
        return new Promise((resolve) => {
          resolveStatus = resolve;
        });
      }
      return Promise.resolve(routes[toUrl(input)]);
    });

    const { result, unmount } = renderHook(useAppBootstrap);
    const before: AppBootstrap = result.current;
    unmount();

    await act(async () => {
      resolveStatus(jsonResponse({ kube: { namespace: 'late' } }));
    });

    // No state update, and no act warning from the late resolution.
    expect(result.current).toBe(before);
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
