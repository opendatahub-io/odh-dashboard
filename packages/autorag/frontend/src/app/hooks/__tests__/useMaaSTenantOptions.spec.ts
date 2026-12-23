import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { fetchDefaultMaaSTenant } from '@odh-dashboard/k8s-core/api/maasTenants';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import React from 'react';
import { getMaaSModels } from '~/app/api/k8s';
import { getMaaSSubscriptions } from '~/app/api/maas';
import { useMaaSModelsQuery, useMaaSSubscriptionsQuery } from '~/app/hooks/queries';

jest.mock('@odh-dashboard/k8s-core/api/maasTenants', () => ({
  ...jest.requireActual('@odh-dashboard/k8s-core/api/maasTenants'),
  fetchDefaultMaaSTenant: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('~/app/api/k8s', () => ({
  getMaaSModels: jest.fn(),
}));
jest.mock('~/app/api/maas', () => ({
  getMaaSSubscriptions: jest.fn(),
}));

const fetchTenantMock = jest.mocked(fetchDefaultMaaSTenant);
const useIsAreaAvailableMock = jest.mocked(useIsAreaAvailable);

describe('MaaS tenant header of the AutoRAG configure queries', () => {
  const requestModels = jest.fn();
  const requestSubscriptions = jest.fn();

  const renderQueries = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return renderHook(
      () => ({
        models: useMaaSModelsQuery('test-ns', 'maas-secret'),
        subscriptions: useMaaSSubscriptionsQuery('test-ns'),
      }),
      {
        wrapper: ({ children }: React.PropsWithChildren) =>
          React.createElement(QueryClientProvider, { client }, children),
      },
    );
  };

  const setMaaSEnabled = (status: boolean) =>
    useIsAreaAvailableMock.mockReturnValue({ status } as ReturnType<typeof useIsAreaAvailable>);

  beforeEach(() => {
    jest.clearAllMocks();
    setMaaSEnabled(true);
    requestModels.mockResolvedValue({ models: [] });
    requestSubscriptions.mockResolvedValue({ subscriptions: [] });
    jest.mocked(getMaaSModels).mockReturnValue(() => requestModels);
    jest.mocked(getMaaSSubscriptions).mockReturnValue(() => requestSubscriptions);
  });

  it('should keep both queries loading until the tenant is known, then send its header', async () => {
    let resolveTenant: (tenant: string | null) => void = () => undefined;
    fetchTenantMock.mockReturnValue(
      new Promise((resolve) => {
        resolveTenant = resolve;
      }),
    );
    const { result } = renderQueries();

    await waitFor(() => expect(fetchTenantMock).toHaveBeenCalled());
    expect(result.current.models.isLoading).toBe(true);
    expect(result.current.subscriptions.isLoading).toBe(true);
    expect(requestModels).not.toHaveBeenCalled();
    expect(requestSubscriptions).not.toHaveBeenCalled();

    resolveTenant('T2');
    await waitFor(() => expect(result.current.models.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.subscriptions.isSuccess).toBe(true));

    const withTenant = { headers: { 'x-maas-tenant': 'T2' }, signal: expect.any(AbortSignal) };
    expect(requestModels.mock.calls).toEqual([[withTenant]]);
    expect(requestSubscriptions.mock.calls).toEqual([[withTenant]]);
    expect(fetchTenantMock).toHaveBeenCalledTimes(1);
  });

  it('should send no header when there is no tenant', async () => {
    fetchTenantMock.mockResolvedValue(null);
    const { result } = renderQueries();

    await waitFor(() => expect(result.current.models.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.subscriptions.isSuccess).toBe(true));
    expect(requestModels.mock.calls).toEqual([[{ signal: expect.any(AbortSignal) }]]);
    expect(requestSubscriptions.mock.calls).toEqual([[{ signal: expect.any(AbortSignal) }]]);
  });

  it('should look again after a lookup without a tenant, and keep a found tenant', async () => {
    fetchTenantMock.mockResolvedValueOnce(null).mockResolvedValue('T2');
    const { result } = renderQueries();
    await waitFor(() => expect(result.current.models.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.subscriptions.isSuccess).toBe(true));
    // Both queries asked at the same time and shared the first lookup.
    expect(fetchTenantMock).toHaveBeenCalledTimes(1);

    await result.current.models.refetch();
    expect(fetchTenantMock).toHaveBeenCalledTimes(2);
    expect(requestModels.mock.lastCall[0].headers).toEqual({ 'x-maas-tenant': 'T2' });

    await result.current.subscriptions.refetch();
    expect(fetchTenantMock).toHaveBeenCalledTimes(2);
    expect(requestSubscriptions.mock.lastCall[0].headers).toEqual({ 'x-maas-tenant': 'T2' });
  });

  it('should not ask for tenants when Models as a Service is off', async () => {
    setMaaSEnabled(false);
    const { result } = renderQueries();

    await waitFor(() => expect(result.current.models.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.subscriptions.isSuccess).toBe(true));
    expect(fetchTenantMock).not.toHaveBeenCalled();
    expect(requestModels.mock.calls).toEqual([[{ signal: expect.any(AbortSignal) }]]);
  });
});
