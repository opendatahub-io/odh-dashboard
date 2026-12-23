import { act, renderHook, waitFor } from '@testing-library/react';
import { fetchDefaultMaaSTenant } from '@odh-dashboard/k8s-core/api/maasTenants';
import { MaaSTenantProvider, useMaaSTenant } from '~/app/context/MaaSTenantContext';
import useAiAssetModelAsServiceEnabled from '~/app/hooks/useAiAssetModelAsServiceEnabled';

jest.mock('@odh-dashboard/k8s-core/api/maasTenants', () => ({
  ...jest.requireActual('@odh-dashboard/k8s-core/api/maasTenants'),
  fetchDefaultMaaSTenant: jest.fn(),
}));
jest.mock('~/app/hooks/useAiAssetModelAsServiceEnabled', () => ({
  __esModule: true,
  default: jest.fn(),
}));

const fetchTenantMock = jest.mocked(fetchDefaultMaaSTenant);
const maaSEnabledMock = jest.mocked(useAiAssetModelAsServiceEnabled);

const NO_HEADER = { settled: true, requestOptions: {} };
const T2_HEADER = { settled: true, requestOptions: { headers: { 'x-maas-tenant': 'T2' } } };

describe('MaaSTenantProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    maaSEnabledMock.mockReturnValue(true);
  });

  it('should settle with the tenant header once the tenant is known', async () => {
    fetchTenantMock.mockResolvedValue('T2');
    const { result } = renderHook(useMaaSTenant, { wrapper: MaaSTenantProvider });

    expect(result.current).toEqual({ settled: false, requestOptions: {} });
    await waitFor(() => expect(result.current).toEqual(T2_HEADER));
    expect(fetchTenantMock).toHaveBeenCalledTimes(1);
  });

  it('should settle without a header when there is no tenant', async () => {
    fetchTenantMock.mockResolvedValue(null);
    const { result } = renderHook(useMaaSTenant, { wrapper: MaaSTenantProvider });

    await waitFor(() => expect(result.current).toEqual(NO_HEADER));
  });

  it('should be settled at once and not ask for tenants when MaaS is off', async () => {
    maaSEnabledMock.mockReturnValue(false);
    const { result } = renderHook(useMaaSTenant, { wrapper: MaaSTenantProvider });

    expect(result.current).toEqual(NO_HEADER);
    await act(async () => undefined);
    expect(result.current).toEqual(NO_HEADER);
    expect(fetchTenantMock).not.toHaveBeenCalled();
  });

  it('should wait again when MaaS is turned on, and drop the header when it is turned off', async () => {
    fetchTenantMock.mockResolvedValue('T2');
    maaSEnabledMock.mockReturnValue(false);
    const { result, rerender } = renderHook(useMaaSTenant, { wrapper: MaaSTenantProvider });

    maaSEnabledMock.mockReturnValue(true);
    rerender();
    expect(result.current.settled).toBe(false);
    await waitFor(() => expect(result.current).toEqual(T2_HEADER));

    maaSEnabledMock.mockReturnValue(false);
    rerender();
    expect(result.current).toEqual(NO_HEADER);
  });

  it('should abort the request on unmount', async () => {
    fetchTenantMock.mockReturnValue(
      new Promise(() => {
        /* never resolves */
      }),
    );
    const { unmount } = renderHook(useMaaSTenant, { wrapper: MaaSTenantProvider });

    unmount();
    expect(fetchTenantMock.mock.calls[0][0]?.signal?.aborted).toBe(true);
  });
});

describe('useMaaSTenant', () => {
  it('should be settled without a header when there is no provider', () => {
    expect(renderHook(useMaaSTenant).result.current).toEqual(NO_HEADER);
  });
});
