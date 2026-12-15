import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { HostApiCoreContext, type HostApiCoreServices } from '@odh-dashboard/plugin-core/host-api';
import {
  useCanGetGuardrailConfiguration,
  useCanGetGuardrailServer,
  useCanListGuardrailConfigurations,
  useCanListGuardrailServers,
} from '~/app/hooks/useGuardrailsAccess';

const makeHostApi = (checkAccess: HostApiCoreServices['checkAccess']): HostApiCoreServices => ({
  dashboardNamespace: '',
  checkAccess,
  fetchDashboardConfig: jest.fn(),
  fetchClusterSettings: jest.fn(),
  updateClusterSettings: jest.fn(),
});

const renderHookWithAccess = (checkAccess: HostApiCoreServices['checkAccess']) =>
  renderHook(
    () => ({
      listServers: useCanListGuardrailServers('test-project'),
      getServer: useCanGetGuardrailServer('test-project', 'my-server'),
      listConfigurations: useCanListGuardrailConfigurations('test-project'),
      getConfiguration: useCanGetGuardrailConfiguration('test-project', 'my-config'),
    }),
    {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <HostApiCoreContext.Provider value={makeHostApi(checkAccess)}>
          {children}
        </HostApiCoreContext.Provider>
      ),
    },
  );

describe('useGuardrailsAccess', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should check list access for guardrails servers with the NemoGuardrails attributes', async () => {
    const checkAccess = jest.fn(() => Promise.resolve(true));
    const { result } = renderHookWithAccess(checkAccess);

    await waitFor(() =>
      expect(result.current.listServers).toEqual({ isAllowed: true, loaded: true }),
    );
    expect(checkAccess).toHaveBeenCalledWith({
      group: 'trustyai.opendatahub.io',
      resource: 'nemoguardrails',
      verb: 'list',
      name: '',
      namespace: 'test-project',
      subresource: '',
    });
  });

  it('should check name-aware get access for a guardrails server', async () => {
    const checkAccess = jest.fn(() => Promise.resolve(false));
    const { result } = renderHookWithAccess(checkAccess);

    await waitFor(() =>
      expect(result.current.getServer).toEqual({ isAllowed: false, loaded: true }),
    );
    expect(checkAccess).toHaveBeenCalledWith(
      expect.objectContaining({
        group: 'trustyai.opendatahub.io',
        resource: 'nemoguardrails',
        verb: 'get',
        name: 'my-server',
        namespace: 'test-project',
      }),
    );
  });

  it('should check list access for configurations with core ConfigMap attributes', async () => {
    const checkAccess = jest.fn(() => Promise.resolve(true));
    const { result } = renderHookWithAccess(checkAccess);

    await waitFor(() =>
      expect(result.current.listConfigurations).toEqual({ isAllowed: true, loaded: true }),
    );
    expect(checkAccess).toHaveBeenCalledWith(
      expect.objectContaining({ group: '', resource: 'configmaps', verb: 'list' }),
    );
  });

  it('should check name-aware get access for a configuration', async () => {
    const checkAccess = jest.fn(() => Promise.resolve(true));
    const { result } = renderHookWithAccess(checkAccess);

    await waitFor(() =>
      expect(result.current.getConfiguration).toEqual({ isAllowed: true, loaded: true }),
    );
    expect(checkAccess).toHaveBeenCalledWith(
      expect.objectContaining({ resource: 'configmaps', verb: 'get', name: 'my-config' }),
    );
  });

  it('should settle as denied when the access review fails', async () => {
    const checkAccess = jest.fn(() => Promise.reject(new Error('SSAR failed')));
    const { result } = renderHookWithAccess(checkAccess);

    await waitFor(() =>
      expect(result.current.listServers).toEqual({ isAllowed: false, loaded: true }),
    );
  });

  it('should not run the check while the namespace is empty', () => {
    const checkAccess = jest.fn(() => Promise.resolve(true));
    const { result } = renderHook(() => useCanListGuardrailServers(''), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <HostApiCoreContext.Provider value={makeHostApi(checkAccess)}>
          {children}
        </HostApiCoreContext.Provider>
      ),
    });

    expect(result.current).toEqual({ isAllowed: false, loaded: false });
    expect(checkAccess).not.toHaveBeenCalled();
  });
});
