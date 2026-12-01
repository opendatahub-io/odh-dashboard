import * as React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { K8sStatusError, useK8sWatchResource } from '@openshift/dynamic-plugin-sdk-utils';
import { LLMInferenceServiceModel } from '@odh-dashboard/llmd-serving/types';
import useK8sWatchResourceList from '@odh-dashboard/ui-core/hooks/useK8sWatchResourceList';
import { groupVersionKind } from '@odh-dashboard/k8s-core/api/k8sUtils';
import type { K8sAPIOptions } from '@odh-dashboard/k8s-core';
import HostApiProvider from '../HostApiProvider';

jest.mock('@openshift/dynamic-plugin-sdk-utils', () => ({
  ...jest.requireActual('@openshift/dynamic-plugin-sdk-utils'),
  useK8sModel: () => [undefined, false],
  useK8sWatchResource: jest.fn(),
}));

const useServingResourceList = (namespace: string, options?: K8sAPIOptions) =>
  useK8sWatchResourceList(
    { groupVersionKind: groupVersionKind(LLMInferenceServiceModel), namespace },
    LLMInferenceServiceModel,
    options,
  );

describe('RHAII Kubernetes list watch adapter', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });
  it('should relist and start a fresh watch after discovery is retried following a 403', async () => {
    jest.mocked(useK8sWatchResource).mockReturnValue([[], false, undefined]);
    const denied = new K8sStatusError({
      kind: 'Status',
      apiVersion: 'v1',
      status: 'Failure',
      code: 403,
      reason: 'Forbidden',
      message: 'Watch denied',
    });
    let discoveryAttempt = 0;
    const watchFetch = jest.fn(async (path: RequestInfo | URL, { signal }: RequestInit = {}) => {
      if (new URL(String(path), 'https://kubernetes.test').searchParams.has('watch')) {
        if (discoveryAttempt === 0) {
          return { ok: false, status: 403, json: async () => denied.status } as Response;
        }
        return new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      }
      return {
        ok: true,
        json: async () => ({ items: [], metadata: { resourceVersion: '10' } }),
      } as Response;
    });
    globalThis.fetch = watchFetch;
    const Wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
      <HostApiProvider discoveryAttempt={discoveryAttempt}>{children}</HostApiProvider>
    );
    const { result, rerender } = renderHook(() => useServingResourceList('test-project'), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(result.current).toEqual([[], false, denied]));
    expect(watchFetch).toHaveBeenCalledTimes(2);

    discoveryAttempt += 1;
    rerender();
    await waitFor(() => expect(watchFetch).toHaveBeenCalledTimes(4));
    expect(String(watchFetch.mock.calls[2][0])).toContain('limit=250');
    expect(String(watchFetch.mock.calls[3][0])).toContain('watch=true');
    expect(result.current).toEqual([[], true, undefined]);
  });

  it.each(['unmount', 'abort'])('should stop stale watches and handle %s', async (stop) => {
    const parent = new AbortController();
    const sdkWatch = jest.mocked(useK8sWatchResource).mockReturnValue([[], false, undefined]);
    const watchSignals = new Map<string, AbortSignal>();
    const watchFetch = async (
      path: RequestInfo | URL,
      { signal }: RequestInit = {},
    ): Promise<Response> => {
      const url = new URL(String(path), 'https://kubernetes.test');
      const namespace = url.pathname.split('/').at(-2) ?? '';
      if (url.searchParams.has('watch') && signal) {
        watchSignals.set(namespace, signal);
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      }
      return {
        ok: true,
        json: async () => ({
          items: [{ metadata: { name: namespace, namespace } }],
          metadata: { resourceVersion: '10' },
        }),
      } as Response;
    };
    globalThis.fetch = watchFetch;
    const { result, rerender, unmount } = renderHook(
      (namespace) => useServingResourceList(namespace, { signal: parent.signal }),
      { initialProps: 'first-project', wrapper: HostApiProvider },
    );
    await waitFor(() => {
      expect(watchSignals.get('first-project')?.aborted).toBe(false);
      expect(result.current).toEqual([
        [{ metadata: { name: 'first-project', namespace: 'first-project' } }],
        true,
        undefined,
      ]);
    });

    rerender('second-project');
    expect(parent.signal.aborted).toBe(false);
    expect(watchSignals.get('first-project')?.aborted).toBe(true);
    expect(result.current).toEqual([[], false, undefined]);
    await waitFor(() => {
      expect(watchSignals.get('second-project')?.aborted).toBe(false);
      expect(result.current).toEqual([
        [{ metadata: { name: 'second-project', namespace: 'second-project' } }],
        true,
        undefined,
      ]);
    });
    expect(sdkWatch).toHaveBeenLastCalledWith(null, LLMInferenceServiceModel, {
      signal: parent.signal,
    });

    if (stop === 'unmount') {
      unmount();
    } else {
      parent.abort(new Error('Parent cancelled the watch.'));
      expect(watchSignals.get('second-project')?.reason).toBe(parent.signal.reason);
    }
    expect(watchSignals.get('second-project')?.aborted).toBe(true);
  });
});
