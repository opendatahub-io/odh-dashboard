import { act, renderHook, waitFor } from '@testing-library/react';
import { setUtilsConfig } from '@openshift/dynamic-plugin-sdk-utils';
import {
  useAccessReview,
  useAccessReviewResult,
  useHostApiCore,
} from '@odh-dashboard/plugin-core/host-api';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import { useGetGatewayOptions } from '@odh-dashboard/model-serving/shared/hooks/useGatewayOptions';
import HostApiProvider from '../HostApiProvider';
import { k8sFetch } from '../k8sFetch';

const originalFetch = globalThis.fetch;
const fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
const reviewUrl = '/api/k8s/apis/authorization.k8s.io/v1/selfsubjectaccessreviews';

// The SDK parses text; transport errors parse JSON. Neither path needs a browser Response body.
const response = (body: unknown, status = 201): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
    json: async () => body,
  } as Response);

const llmAttributes: AccessReviewResourceAttributes = {
  group: 'serving.kserve.io',
  resource: 'llminferenceservices',
  verb: 'create',
  namespace: 'model-project',
};

beforeAll(() => {
  setUtilsConfig({
    appFetch: k8sFetch,
    wsAppSettings: async () => ({ host: 'ws://localhost', subProtocols: [] }),
  });
});

beforeEach(() => {
  jest.useFakeTimers();
  fetchMock.mockReset();
  globalThis.fetch = fetchMock;
  jest.spyOn(console, 'warn').mockImplementation();
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
  globalThis.fetch = originalFetch;
});

describe('RHAII host access reviews through the Kubernetes transport', () => {
  it.each<AccessReviewResourceAttributes>([
    llmAttributes,
    { ...llmAttributes, verb: 'list' },
    { ...llmAttributes, verb: 'get', name: 'model' },
    { ...llmAttributes, verb: 'delete', name: 'model' },
    { group: '', resource: 'secrets', verb: 'create', namespace: 'model-project' },
    { group: '', resource: 'secrets', verb: 'get', namespace: 'model-project', name: 'connection' },
    {
      group: 'rbac.authorization.k8s.io',
      resource: 'rolebindings',
      verb: 'create',
      namespace: 'model-project',
    },
    { group: 'kueue.x-k8s.io', resource: 'clusterqueues', verb: 'get' },
  ])('should review only the requested caller permission: %j', async (attributes) => {
    fetchMock.mockResolvedValue(response({ status: { allowed: true } }));
    const { result } = renderHook(() => useAccessReview(attributes), { wrapper: HostApiProvider });

    expect(result.current).toEqual([false, false]);
    await waitFor(() => expect(result.current).toEqual([true, true]));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      reviewUrl,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          apiVersion: 'authorization.k8s.io/v1',
          kind: 'SelfSubjectAccessReview',
          spec: {
            resourceAttributes: {
              group: attributes.group ?? '',
              resource: attributes.resource ?? '',
              subresource: attributes.subresource ?? '',
              verb: attributes.verb,
              name: attributes.name ?? '',
              namespace: attributes.namespace ?? '',
            },
          },
        }),
      }),
    );
    // Authentication is supplied by the existing same-origin transport, not synthetic subjects.
    expect(fetchMock.mock.calls[0][1]?.headers).toEqual({
      'Content-Type': 'application/json;charset=UTF-8',
      Accept: 'application/json',
    });
  });

  it('should preserve an explicit denial', async () => {
    fetchMock.mockResolvedValue(response({ status: { allowed: false } }));
    const { result } = renderHook(() => useAccessReview(llmAttributes), {
      wrapper: HostApiProvider,
    });
    await waitFor(() => expect(result.current).toEqual([false, true]));
  });

  it.each([401, 403, 404, 500])(
    'should deny an HTTP %s response even if its body contains an approval',
    async (status) => {
      fetchMock.mockResolvedValue(response({ status: { allowed: true } }, status));
      const { result } = renderHook(() => useAccessReview(llmAttributes), {
        wrapper: HostApiProvider,
      });
      await waitFor(() => expect(result.current).toEqual([false, true]));
    },
  );

  it.each([null, {}, { status: {} }, { status: { allowed: 'true' } }])(
    'should deny an inconclusive or malformed review: %j',
    async (body) => {
      fetchMock.mockResolvedValue(response(body));
      const { result } = renderHook(() => useAccessReview(llmAttributes), {
        wrapper: HostApiProvider,
      });
      await waitFor(() => expect(result.current).toEqual([false, true]));
    },
  );

  it('should deny invalid JSON instead of leaving the check pending', async () => {
    const invalid = response(undefined);
    fetchMock.mockResolvedValue({ ...invalid, text: async () => '<html>Sign in</html>' });
    const { result } = renderHook(() => useAccessReview(llmAttributes), {
      wrapper: HostApiProvider,
    });
    await waitFor(() => expect(result.current).toEqual([false, true]));
  });

  it('should deny a network failure', async () => {
    fetchMock.mockRejectedValue(new Error('Connection unavailable'));
    const { result } = renderHook(() => useAccessReview(llmAttributes), {
      wrapper: HostApiProvider,
    });
    await waitFor(() => expect(result.current).toEqual([false, true]));
  });

  it('should surface an access review timeout as a failure', async () => {
    fetchMock.mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), {
            once: true,
          });
        }),
    );
    const { result } = renderHook(() => useAccessReviewResult(llmAttributes), {
      wrapper: HostApiProvider,
    });
    expect(result.current.loaded).toBe(false);

    await act(async () => jest.advanceTimersByTimeAsync(30_000));

    expect(result.current).toMatchObject({
      allowed: false,
      loaded: true,
      error: { name: 'TimeoutError', message: 'Kubernetes access review timed out.' },
    });
  });

  it('should expose transport rejection to direct host API callers', async () => {
    fetchMock.mockResolvedValue(response({}, 401));
    const { result } = renderHook(useHostApiCore, { wrapper: HostApiProvider });
    await expect(
      result.current.checkAccess({
        ...llmAttributes,
        group: 'serving.kserve.io',
        resource: 'llminferenceservices',
        name: '',
        subresource: '',
        namespace: 'model-project',
      }),
    ).rejects.toThrow('HTTP 401');
  });

  it('should revoke the previous namespace approval while reviewing the next namespace', async () => {
    const resolvers: ((value: Response) => void)[] = [];
    fetchMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const { result, rerender } = renderHook(
      (namespace) => useAccessReview({ ...llmAttributes, namespace }),
      { initialProps: 'first-project', wrapper: HostApiProvider },
    );
    await act(async () => resolvers[0](response({ status: { allowed: true } })));
    expect(result.current).toEqual([true, true]);

    rerender('second-project');
    expect(result.current).toEqual([false, false]);
    await act(async () => resolvers[1](response({ status: { allowed: false } })));
    expect(result.current).toEqual([false, true]);
    expect(fetchMock.mock.calls[1][1]?.body).toContain('"namespace":"second-project"');
  });

  it('should not make a request for a disabled check', () => {
    const { result } = renderHook(() => useAccessReview(llmAttributes, false), {
      wrapper: HostApiProvider,
    });
    expect(result.current).toEqual([false, false]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// RHAI-50760: Core BFF serves gateway discovery natively on xKS, so the RHAII
// host supplies the same data service as the ODH host.
describe('RHAII host gateway discovery', () => {
  it('should query the Core BFF gateway route for the project', async () => {
    const gateways = [
      { name: 'rh-ai-gateway', namespace: 'rh-ai-gateway', listener: 'https', status: 'Ready' },
    ];
    fetchMock.mockResolvedValue(response({ gateways }, 200));
    const { result } = renderHook(() => useGetGatewayOptions('model-project'), {
      wrapper: HostApiProvider,
    });

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.data).toEqual(gateways);
    expect(result.current.error).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/api/service/model-serving/api/v1/gateways?namespace=model-project',
    );
  });

  it('should surface a denied Gateway list as an error, not as no gateways', async () => {
    // The sanitized Kubernetes Status the Core BFF returns for a denied Gateway list.
    fetchMock.mockResolvedValue(
      response(
        {
          kind: 'Status',
          apiVersion: 'v1',
          metadata: {},
          status: 'Failure',
          message: 'the requested operation is forbidden',
          reason: 'Forbidden',
          details: { group: 'gateway.networking.k8s.io', kind: 'gateways' },
          code: 403,
        },
        403,
      ),
    );
    const { result } = renderHook(() => useGetGatewayOptions('model-project'), {
      wrapper: HostApiProvider,
    });

    await waitFor(() => expect(result.current.error).toBeDefined());
    expect(result.current.data).toEqual([]);
  });
});
