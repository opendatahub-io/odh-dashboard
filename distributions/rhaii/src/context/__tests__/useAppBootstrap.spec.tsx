import { act, renderHook, waitFor } from '@testing-library/react';
import {
  DASHBOARD_NAMESPACE_TIMEOUT_MS,
  useAppBootstrap,
  type AppBootstrap,
} from '../useAppBootstrap';

const jsonResponse = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body } as Response);

const errorResponse = (status: number): Response =>
  ({ ok: false, status, json: async () => ({}) } as Response);

const bootstrapStatus = {
  namespace: 'rhaii-operator',
  userName: 'dev@redhat.com',
  userID: undefined,
  clusterID: undefined,
  isAdmin: false,
};

const fetchMock = jest.fn<Promise<Response>, Parameters<typeof fetch>>();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(jsonResponse({ kube: bootstrapStatus }));
  globalThis.fetch = fetchMock;
});

afterEach(() => {
  delete (globalThis as { fetch?: typeof fetch }).fetch;
});

describe('useAppBootstrap', () => {
  it('should bootstrap the namespace and user through the authenticated status endpoint', async () => {
    const { result } = renderHook(useAppBootstrap);

    await waitFor(() => expect(result.current.state).toEqual(bootstrapStatus));
    expect(result.current.error).toBeNull();
    expect(fetchMock.mock.calls).toEqual([['/api/status', { signal: expect.any(AbortSignal) }]]);
  });

  it('should set the error and keep the state unset on failure', async () => {
    fetchMock.mockResolvedValue(errorResponse(500));

    const { result } = renderHook(useAppBootstrap);

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error).toEqual(new Error('Unable to load the server status (HTTP 500).'));
    expect(result.current.state).toBeNull();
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

  it('should reload and clear the error', async () => {
    fetchMock.mockResolvedValueOnce(errorResponse(503));

    const { result } = renderHook(useAppBootstrap);
    await waitFor(() => expect(result.current.error).not.toBeNull());

    act(() => result.current.reload());

    await waitFor(() => expect(result.current.state).not.toBeNull());
    expect(result.current.error).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('should abort the status request when the timeout fires', async () => {
    jest.useFakeTimers();
    try {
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
    fetchMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveStatus = resolve;
        }),
    );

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
