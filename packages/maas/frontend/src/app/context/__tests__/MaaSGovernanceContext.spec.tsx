import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { AreaContext } from '@odh-dashboard/plugin-core/areas';
import { listAllGroups, listAllMaasModels, listSubscriptionsFrom } from '~/app/api/subscriptions';
import { listAuthPolicies } from '~/app/api/auth-policies';
import { listTenants, type MaaSTenant } from '~/app/api/tenants';
import {
  MaaSGovernanceProvider,
  useMaaSGovernanceContext,
} from '~/app/context/MaaSGovernanceContext';

jest.mock('~/app/api/subscriptions', () => ({
  listAllGroups: jest.fn(),
  listAllMaasModels: jest.fn(),
  listSubscriptionsFrom: jest.fn(),
}));

jest.mock('~/app/api/auth-policies', () => ({
  listAuthPolicies: jest.fn(),
}));

jest.mock('~/app/api/tenants', () => ({
  listTenants: jest.fn(),
}));

const emptyFetch = () => jest.fn().mockResolvedValue([]);
const tenant = (name: string, isDefault = false): MaaSTenant => ({
  name,
  default: isDefault,
  gateway: { name: `${name}-gateway` },
});
const flaggedWrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
  <AreaContext.Provider
    value={{
      dscStatus: null,
      dsciStatus: null,
      areasStatus: {
        maasMultiTenancy: {
          status: true,
          devFlags: null,
          featureFlags: null,
          reliantAreas: null,
          requiredComponents: null,
          requiredCapabilities: null,
        },
      },
    }}
  >
    <MaaSGovernanceProvider>{children}</MaaSGovernanceProvider>
  </AreaContext.Provider>
);

describe('MaaSGovernanceProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(listSubscriptionsFrom).mockReturnValue(emptyFetch());
    jest.mocked(listAllMaasModels).mockReturnValue(emptyFetch());
    jest.mocked(listAllGroups).mockReturnValue(emptyFetch());
    jest.mocked(listAuthPolicies).mockReturnValue(emptyFetch());
    jest.mocked(listTenants).mockReturnValue(jest.fn().mockResolvedValue([]));
  });

  it('should default to the all-subscriptions endpoint', async () => {
    const wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
      <MaaSGovernanceProvider>{children}</MaaSGovernanceProvider>
    );

    const { result } = renderHook(useMaaSGovernanceContext, { wrapper });

    await waitFor(() => expect(result.current.subscriptionsLoaded).toBe(true));
    expect(listSubscriptionsFrom).toHaveBeenCalledWith('all-subscriptions');
  });

  it('should use the admin-subscriptions endpoint when requested', async () => {
    const wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
      <MaaSGovernanceProvider subscriptionsEndpoint="admin-subscriptions">
        {children}
      </MaaSGovernanceProvider>
    );

    const { result } = renderHook(useMaaSGovernanceContext, { wrapper });

    await waitFor(() => expect(result.current.subscriptionsLoaded).toBe(true));
    expect(listSubscriptionsFrom).toHaveBeenCalledWith('admin-subscriptions');
    expect(listSubscriptionsFrom).not.toHaveBeenCalledWith('all-subscriptions');
  });

  it('should fetch every data source by default', async () => {
    const wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
      <MaaSGovernanceProvider>{children}</MaaSGovernanceProvider>
    );

    const { result } = renderHook(useMaaSGovernanceContext, { wrapper });

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(listAllMaasModels).toHaveBeenCalled();
    expect(listAllGroups).toHaveBeenCalled();
    expect(listAuthPolicies).toHaveBeenCalled();
  });

  it('should skip the Kubernetes-backed fetches when subscriptions only', async () => {
    const wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
      <MaaSGovernanceProvider subscriptionsEndpoint="admin-subscriptions" subscriptionsOnly>
        {children}
      </MaaSGovernanceProvider>
    );

    const { result } = renderHook(useMaaSGovernanceContext, { wrapper });

    await waitFor(() => expect(result.current.subscriptionsLoaded).toBe(true));
    expect(listSubscriptionsFrom).toHaveBeenCalledWith('admin-subscriptions');
    expect(listAuthPolicies).not.toHaveBeenCalled();
    expect(listAllMaasModels).not.toHaveBeenCalled();
    expect(listAllGroups).not.toHaveBeenCalled();
  });

  it('should report skipped fetches as loaded with empty data', async () => {
    const wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
      <MaaSGovernanceProvider subscriptionsOnly>{children}</MaaSGovernanceProvider>
    );

    const { result } = renderHook(useMaaSGovernanceContext, { wrapper });

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.policiesLoaded).toBe(true);
    expect(result.current.modelRefsLoaded).toBe(true);
    expect(result.current.groupsLoaded).toBe(true);
    expect(result.current.policies).toEqual([]);
    expect(result.current.modelRefs).toEqual([]);
    // The synthetic system:authenticated entry is still added for consumers that read groups.
    expect(result.current.groups).toEqual(['system:authenticated']);
    expect(result.current.error).toBeUndefined();
  });

  it('should not request tenants when the feature flag is off', async () => {
    const wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
      <MaaSGovernanceProvider>{children}</MaaSGovernanceProvider>
    );
    const { result } = renderHook(useMaaSGovernanceContext, { wrapper });

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(listTenants).not.toHaveBeenCalled();
    expect(result.current.selectedTenant).toBeUndefined();
    expect(result.current.tenantRequestOptions({})).toEqual({});
  });

  it('should wait for discovery and use the marked default tenant', async () => {
    let resolveTenants: (value: MaaSTenant[]) => void = () => undefined;
    const pendingTenants = new Promise<MaaSTenant[]>((resolve) => {
      resolveTenants = resolve;
    });
    jest.mocked(listTenants).mockReturnValue(jest.fn().mockReturnValue(pendingTenants));
    const subscriptionsFetch = jest.fn().mockResolvedValue([]);
    const policiesFetch = jest.fn().mockResolvedValue([]);
    const modelsFetch = jest.fn().mockResolvedValue([]);
    const groupsFetch = jest.fn().mockResolvedValue([]);
    jest.mocked(listSubscriptionsFrom).mockReturnValue(subscriptionsFetch);
    jest.mocked(listAuthPolicies).mockReturnValue(policiesFetch);
    jest.mocked(listAllMaasModels).mockReturnValue(modelsFetch);
    jest.mocked(listAllGroups).mockReturnValue(groupsFetch);

    const { result } = renderHook(useMaaSGovernanceContext, { wrapper: flaggedWrapper });
    expect(subscriptionsFetch).not.toHaveBeenCalled();
    expect(policiesFetch).not.toHaveBeenCalled();
    expect(modelsFetch).not.toHaveBeenCalled();

    await act(async () => resolveTenants([tenant('red'), tenant('blue', true)]));
    await waitFor(() => expect(result.current.selectedTenant?.name).toBe('blue'));
    await waitFor(() =>
      expect(subscriptionsFetch).toHaveBeenCalledWith(
        expect.objectContaining({ headers: expect.objectContaining({ 'x-maas-tenant': 'blue' }) }),
      ),
    );
    expect(policiesFetch).toHaveBeenCalledWith(
      expect.objectContaining({ headers: { 'x-maas-tenant': 'blue' } }),
    );
    expect(modelsFetch).toHaveBeenCalledWith(
      expect.objectContaining({ headers: { 'x-maas-tenant': 'blue' } }),
    );
    expect(groupsFetch.mock.calls[0][0].headers).toBeUndefined();
    expect(
      result.current.tenantRequestOptions({
        headers: { 'X-Test': 'present', 'X-MaaS-Tenant': 'red' },
      }),
    ).toEqual({
      headers: { 'X-Test': 'present', 'x-maas-tenant': 'blue' },
    });
  });

  it('should use the first tenant and reload after selection changes', async () => {
    jest
      .mocked(listTenants)
      .mockReturnValue(jest.fn().mockResolvedValue([tenant('red'), tenant('blue')]));
    const subscriptionsFetch = jest.fn().mockResolvedValue([]);
    jest.mocked(listSubscriptionsFrom).mockReturnValue(subscriptionsFetch);

    const { result } = renderHook(useMaaSGovernanceContext, { wrapper: flaggedWrapper });
    await waitFor(() => expect(result.current.selectedTenant?.name).toBe('red'));
    await waitFor(() => expect(subscriptionsFetch).toHaveBeenCalled());
    expect(result.current.tenantRequestOptions({}).headers).toEqual({ 'x-maas-tenant': 'red' });

    act(() => result.current.setSelectedTenant('blue'));
    await waitFor(() => expect(result.current.selectedTenant?.name).toBe('blue'));
    await waitFor(() =>
      expect(subscriptionsFetch).toHaveBeenCalledWith(
        expect.objectContaining({ headers: expect.objectContaining({ 'x-maas-tenant': 'blue' }) }),
      ),
    );
    act(() => result.current.setSelectedTenant('unknown'));
    expect(result.current.selectedTenant?.name).toBe('blue');
  });

  it.each([[], null])(
    'should handle discovery result %s without a tenant header',
    async (result) => {
      jest
        .mocked(listTenants)
        .mockReturnValue(
          result === null
            ? jest.fn().mockRejectedValue(new Error('unavailable'))
            : jest.fn().mockResolvedValue(result),
        );
      const subscriptionsFetch = jest.fn().mockResolvedValue([]);
      jest.mocked(listSubscriptionsFrom).mockReturnValue(subscriptionsFetch);

      const { result: hook } = renderHook(useMaaSGovernanceContext, { wrapper: flaggedWrapper });
      await waitFor(() => expect(hook.current.loaded).toBe(true));
      expect(hook.current.tenants).toEqual([]);
      if (result === null) {
        expect(hook.current.tenantsError?.message).toBe('unavailable');
      } else {
        expect(hook.current.tenantsError).toBeUndefined();
      }
      expect(hook.current.selectedTenant).toBeUndefined();
      if (result === null) {
        expect(subscriptionsFetch).toHaveBeenCalled();
        expect(subscriptionsFetch.mock.calls[0][0].headers).toBeUndefined();
      } else {
        expect(subscriptionsFetch).not.toHaveBeenCalled();
        expect(listAuthPolicies).not.toHaveBeenCalled();
        expect(listAllMaasModels).not.toHaveBeenCalled();
        expect(listAllGroups).not.toHaveBeenCalled();
      }
    },
  );

  it('should wait for a failed tenant request before loading data without a header', async () => {
    let rejectTenants: (error: Error) => void = () => undefined;
    const pendingTenants = new Promise<MaaSTenant[]>((_, reject) => {
      rejectTenants = reject;
    });
    jest.mocked(listTenants).mockReturnValue(jest.fn().mockReturnValue(pendingTenants));
    const subscriptionsFetch = jest.fn().mockResolvedValue([]);
    jest.mocked(listSubscriptionsFrom).mockReturnValue(subscriptionsFetch);

    const { result } = renderHook(useMaaSGovernanceContext, { wrapper: flaggedWrapper });
    expect(subscriptionsFetch).not.toHaveBeenCalled();

    await act(async () => rejectTenants(new Error('unavailable')));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.tenantsError?.message).toBe('unavailable');
    expect(subscriptionsFetch.mock.calls[0][0].headers).toBeUndefined();
  });

  it('should skip tenant discovery on the Portal subscriptions-only path', async () => {
    const wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
      <AreaContext.Provider
        value={{
          dscStatus: null,
          dsciStatus: null,
          areasStatus: {
            maasMultiTenancy: {
              status: true,
              devFlags: null,
              featureFlags: null,
              reliantAreas: null,
              requiredComponents: null,
              requiredCapabilities: null,
            },
          },
        }}
      >
        <MaaSGovernanceProvider subscriptionsOnly>{children}</MaaSGovernanceProvider>
      </AreaContext.Provider>
    );
    const { result } = renderHook(useMaaSGovernanceContext, { wrapper });

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(listTenants).not.toHaveBeenCalled();
    expect(result.current.selectedTenant).toBeUndefined();
  });
});
