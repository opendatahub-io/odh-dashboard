import React, { type FC, type PropsWithChildren } from 'react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { act, renderHook } from '@testing-library/react';
import { PluginStoreProvider } from '@openshift/dynamic-plugin-sdk';
import { PluginStore } from '@odh-dashboard/plugin-core';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { DEPLOYMENT_WIZARD_PATH, DEPLOYMENTS_PATH } from '../../routes';
import { BootstrapStateContext } from '../AppBootstrapProvider';
import type { ServingCapabilities } from '../fetchServingCapabilities';
import { useServingCapabilityUpdates } from '../useServingCapabilityUpdates';

const renderUpdates = (initialPath: string, initialCapabilities: ServingCapabilities) => {
  const store = new PluginStore({});
  store.setFeatureFlags({ [SupportedArea.MODEL_SERVING]: false });
  let capabilities = initialCapabilities;

  const wrapper: FC<PropsWithChildren> = ({ children }) => (
    <MemoryRouter initialEntries={[initialPath]}>
      <PluginStoreProvider store={store}>
        <BootstrapStateContext.Provider
          value={{
            namespace: 'dashboard',
            userName: undefined,
            unverifiedPlatforms: [],
            initialDiscoveryPending: false,
            capabilities,
          }}
        >
          {children}
        </BootstrapStateContext.Provider>
      </PluginStoreProvider>
    </MemoryRouter>
  );
  const { result, rerender } = renderHook(
    () => ({ updates: useServingCapabilityUpdates(), navigate: useNavigate() }),
    { wrapper },
  );

  return {
    result,
    store,
    discover: (nextCapabilities: ServingCapabilities) => {
      capabilities = nextCapabilities;
      rerender();
    },
    navigate: async (path: string) => {
      await act(async () => {
        await result.current.navigate(path);
      });
    },
  };
};

describe('useServingCapabilityUpdates', () => {
  const kServeOnly = { kServe: true, llmdServing: false };
  const bothPlatforms = { kServe: true, llmdServing: true };

  it('should apply initial discovery and preserve the shell flag', () => {
    const { result, store, discover } = renderUpdates(DEPLOYMENT_WIZARD_PATH, kServeOnly);

    expect(result.current.updates.appliedCapabilities).toEqual(kServeOnly);
    expect(store.getFeatureFlags()).toEqual({
      [SupportedArea.MODEL_SERVING]: false,
      [SupportedArea.K_SERVE]: true,
      [SupportedArea.LLMD_SERVING]: false,
    });

    discover({ ...kServeOnly });
    expect(result.current.updates.discoveryUpdate.pending).toBe(false);
  });

  it('should defer a recovered platform across query changes until the Deployments project changes', async () => {
    const projectPath = `${DEPLOYMENTS_PATH}/first-project`;
    const { result, store, discover, navigate } = renderUpdates(projectPath, kServeOnly);

    discover(bothPlatforms);
    await navigate(`${projectPath}?view=table`);

    expect(result.current.updates.discoveryUpdate.pending).toBe(true);
    expect(result.current.updates.appliedCapabilities).toEqual(kServeOnly);
    expect(store.getFeatureFlags()[SupportedArea.LLMD_SERVING]).toBe(false);

    await navigate(`${DEPLOYMENTS_PATH}/second-project`);
    expect(result.current.updates.discoveryUpdate.pending).toBe(false);
    expect(result.current.updates.appliedCapabilities).toEqual(bothPlatforms);
    expect(store.getFeatureFlags()[SupportedArea.LLMD_SERVING]).toBe(true);
  });

  it('should defer updates across wizard subpaths without offering Apply now', async () => {
    const { result, store, discover, navigate } = renderUpdates(DEPLOYMENT_WIZARD_PATH, kServeOnly);

    discover(bothPlatforms);
    await navigate(`${DEPLOYMENT_WIZARD_PATH}/advanced`);

    expect(result.current.updates.discoveryUpdate).toEqual({
      initialDiscoveryPending: false,
      wizardAvailability: 'available',
      pending: true,
      applyNow: undefined,
    });
    expect(store.getFeatureFlags()[SupportedArea.LLMD_SERVING]).toBe(false);

    await navigate(DEPLOYMENTS_PATH);
    expect(result.current.updates.discoveryUpdate.pending).toBe(false);
    expect(store.getFeatureFlags()[SupportedArea.LLMD_SERVING]).toBe(true);
  });

  it('should apply a pending update on Deployments through Apply now', () => {
    const { result, store, discover } = renderUpdates(DEPLOYMENTS_PATH, kServeOnly);
    discover(bothPlatforms);

    const { applyNow } = result.current.updates.discoveryUpdate;
    expect(applyNow).toEqual(expect.any(Function));
    act(() => applyNow?.());

    expect(result.current.updates.discoveryUpdate.pending).toBe(false);
    expect(store.getFeatureFlags()[SupportedArea.LLMD_SERVING]).toBe(true);
  });

  it('should apply the first recovered platform immediately on Deployments', () => {
    const { result, store, discover } = renderUpdates(DEPLOYMENTS_PATH, {
      kServe: false,
      llmdServing: false,
    });

    discover(kServeOnly);

    expect(result.current.updates.discoveryUpdate.pending).toBe(false);
    expect(result.current.updates.appliedCapabilities).toEqual(kServeOnly);
    expect(store.getFeatureFlags()[SupportedArea.K_SERVE]).toBe(true);
  });
});
