import { act, renderHook, waitFor } from '@testing-library/react';
import { useFeatureFlag } from '@openshift/dynamic-plugin-sdk';
import { useGetGatewayOptions } from '../useGatewayOptions';
import type { GatewayOption } from '../../../api/gatewayDiscovery';

const originalFetch = globalThis.fetch;
const fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();

jest.mock('@openshift/dynamic-plugin-sdk', () => ({
  useFeatureFlag: jest.fn(),
}));

const mockUseFeatureFlag = jest.mocked(useFeatureFlag);

const gatewayResponse = (gateways: GatewayOption[]): Response =>
  ({
    ok: true,
    headers: { get: () => 'application/json' },
    json: async () => ({ gateways }),
  } as unknown as Response);

beforeEach(() => {
  fetchMock.mockReset();
  mockUseFeatureFlag.mockReturnValue([false, () => undefined]);
  globalThis.fetch = fetchMock;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('useGetGatewayOptions', () => {
  it('should wait for a project before calling the gateway endpoint', async () => {
    const gateways = [
      { name: 'gateway', namespace: 'gateway-ns', listener: 'https', status: 'Ready' as const },
    ];
    fetchMock.mockResolvedValue(gatewayResponse(gateways));
    const { result, rerender, unmount } = renderHook(
      (namespace: string | undefined) => useGetGatewayOptions(namespace),
      { initialProps: undefined },
    );

    expect(result.current).toMatchObject({ data: [], loaded: false, error: undefined });
    expect(fetchMock).not.toHaveBeenCalled();

    rerender('model-project');
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.data).toEqual(gateways);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/service/model-serving/api/v1/gateways?namespace=model-project',
      { method: 'GET', signal: expect.any(AbortSignal) },
    );
    const signal = fetchMock.mock.calls[0][1]?.signal;
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it('should surface a denied gateway request as an error', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 403 } as Response);
    const { result } = renderHook(() => useGetGatewayOptions('model-project'));

    await waitFor(() =>
      expect(result.current.error).toEqual(new Error('Gateway discovery failed.')),
    );
    expect(result.current.data).toEqual([]);
  });

  it('should request the legacy endpoint when MaaS multi-tenancy is disabled', async () => {
    mockUseFeatureFlag.mockReturnValue([false, () => undefined]);
    fetchMock.mockResolvedValue(gatewayResponse([]));
    const { result } = renderHook(() => useGetGatewayOptions('model-project'));

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/service/model-serving/api/v1/gateways?namespace=model-project',
      { method: 'GET', signal: expect.any(AbortSignal) },
    );
  });

  it('should request the MaaS endpoint when MaaS multi-tenancy is enabled', async () => {
    mockUseFeatureFlag.mockReturnValue([true, () => undefined]);
    fetchMock.mockResolvedValue(gatewayResponse([]));
    const { result } = renderHook(() => useGetGatewayOptions('model-project'));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(fetchMock).toHaveBeenCalledWith('/maas/api/v1/gateways?namespace=model-project', {
      method: 'GET',
      signal: expect.any(AbortSignal),
    });
  });

  it('should use the legacy endpoint when the MaaS feature flag is unavailable', async () => {
    mockUseFeatureFlag.mockReturnValue([undefined as unknown as boolean, () => undefined]);
    fetchMock.mockResolvedValue(gatewayResponse([]));
    const { result } = renderHook(() => useGetGatewayOptions('model-project'));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/service/model-serving/api/v1/gateways?namespace=model-project',
      { method: 'GET', signal: expect.any(AbortSignal) },
    );
  });

  it('should discard discovery results from an old namespace', async () => {
    const requests: ((value: Response) => void)[] = [];
    fetchMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          requests.push(resolve);
        }),
    );
    const { result, rerender } = renderHook(({ namespace }) => useGetGatewayOptions(namespace), {
      initialProps: { namespace: 'old' },
    });
    rerender({ namespace: 'new' });

    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(async () =>
      requests[1](gatewayResponse([{ name: 'new-gateway', namespace: 'new' }])),
    );
    await act(async () =>
      requests[0](gatewayResponse([{ name: 'old-gateway', namespace: 'old' }])),
    );
    expect(result.current.data).toEqual([{ name: 'new-gateway', namespace: 'new' }]);
  });
});
