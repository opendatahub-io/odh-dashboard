import React, { type FC, type PropsWithChildren } from 'react';
import { renderHook } from '@testing-library/react';
import { PluginStoreProvider } from '@openshift/dynamic-plugin-sdk';
import { PluginStore } from '@odh-dashboard/plugin-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import RhaiiAreaProvider from '../RhaiiAreaProvider';

describe('RhaiiAreaProvider', () => {
  it.each([
    { modelServing: true, kserve: true, llmd: true },
    { modelServing: false, kserve: true, llmd: true },
    { modelServing: true, kserve: false, llmd: false },
  ])('should expose the configured serving flags (%j)', (flags) => {
    const store = new PluginStore({});
    store.setFeatureFlags({
      [SupportedArea.MODEL_SERVING]: flags.modelServing,
      [SupportedArea.K_SERVE]: flags.kserve,
      [SupportedArea.LLMD_SERVING]: flags.llmd,
    });
    const wrapper: FC<PropsWithChildren> = ({ children }) => (
      <PluginStoreProvider store={store}>
        <RhaiiAreaProvider>{children}</RhaiiAreaProvider>
      </PluginStoreProvider>
    );

    const { result } = renderHook(
      () => ({
        modelServing: useIsAreaAvailable(SupportedArea.MODEL_SERVING).status,
        kserve: useIsAreaAvailable(SupportedArea.K_SERVE).status,
        llmd: useIsAreaAvailable(SupportedArea.LLMD_SERVING).status,
      }),
      { wrapper },
    );

    expect(result.current).toEqual(flags);
  });
});
