import { merge } from 'lodash-es';
import React, { act } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PluginStoreProvider } from '@openshift/dynamic-plugin-sdk';
import { PluginStore } from '@odh-dashboard/plugin-core';
import { RenderOptions } from '@testing-library/react';
import { renderHook } from '@odh-dashboard/jest-config/hooks';
import type { DashboardConfigKind } from '@odh-dashboard/k8s-core';
import { useBrowserStorage } from '@odh-dashboard/ui-core/utilities';
import axios from '@odh-dashboard/ui-core/utilities/axios';
import { definedFeatureFlags, SupportedAreasStateMap } from '#~/concepts/areas/const';
import useDevFeatureFlags, { useDevFlags } from '#~/app/featureFlags/useDevFeatureFlags';

jest.mock('react-router-dom', () => ({
  useSearchParams: jest.fn(() => [
    { get: jest.fn(() => null), has: jest.fn(() => false), delete: jest.fn() },
    jest.fn(),
  ]),
}));
jest.mock('@odh-dashboard/ui-core/utilities', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core/utilities'),
  useBrowserStorage: jest.fn(() => [null, jest.fn()]),
}));
jest.mock('@odh-dashboard/ui-core/utilities/axios', () => ({
  __esModule: true,
  default: {
    defaults: {
      headers: {
        common: [],
      },
    },
  },
}));
jest.mock('#~/concepts/areas/const', () => {
  const actual =
    jest.requireActual<typeof import('#~/concepts/areas/const')>('#~/concepts/areas/const');
  return {
    ...actual,
    definedFeatureFlags: [...actual.definedFeatureFlags, 'hideExample'],
    SupportedAreasStateMap: {
      ...actual.SupportedAreasStateMap,
      TestDevFlagArea: { devFlags: ['testDevFlag'] },
    },
  };
});

const axiosMock = jest.mocked(axios);
const useSearchParamsMock = jest.mocked(useSearchParams);
const useBrowserStorageMock = jest.mocked(useBrowserStorage);

const mockSession = (initialSessionFlags: Record<string, boolean> | null) => {
  let sessionFlags: Record<string, boolean> | null = initialSessionFlags;
  let bannerVisible = false;
  const setSessionFn = jest.fn().mockImplementation((value) => (sessionFlags = value));
  const setBannerFn = jest.fn().mockImplementation((value) => (bannerVisible = value));

  // Mock useBrowserStorage to handle both calls based on the storage key
  useBrowserStorageMock.mockImplementation((key: string) => {
    if (key === 'odh-feature-flags') {
      // First call is for sessionFlags
      return [sessionFlags, setSessionFn];
    }
    // Second call is for isBannerVisible
    return [bannerVisible, setBannerFn];
  });

  return { sessionFlags, setSessionFn, bannerVisible, setBannerFn };
};

const mockUseSearchParams = (queryFlags: { [key in string]: boolean } | null | boolean) => {
  const backing = new URLSearchParams({
    foo: 'bar',
    ...(queryFlags != null
      ? {
          devFeatureFlags:
            typeof queryFlags === 'boolean'
              ? queryFlags.toString()
              : Object.entries(queryFlags)
                  .map(([key, value]) => `${key}=${value}`)
                  .join(','),
        }
      : {}),
  });
  const getFn = jest.fn((name: string) => backing.get(name));
  const hasFn = jest.fn((name: string) => backing.has(name));
  const deleteFn = jest.fn((name: string) => backing.delete(name));
  const searchParams = {
    get: getFn,
    has: hasFn,
    delete: deleteFn,
    toString: () => backing.toString(),
  } as unknown as ReturnType<typeof useSearchParams>[0];
  const setSearchParamsFn = jest.fn();
  useSearchParamsMock.mockReturnValue([searchParams, setSearchParamsFn]);
  return { queryFlags, searchParams, setSearchParamsFn };
};

const renderOptions = (): RenderOptions => {
  const store = new PluginStore({});
  return {
    wrapper: ({ children }) => <PluginStoreProvider store={store}>{children}</PluginStoreProvider>,
  };
};

const areaDevFlags = [
  ...new Set(Object.values(SupportedAreasStateMap).flatMap((area) => area.devFlags ?? [])),
];

const allOverrideFlags = [...definedFeatureFlags, ...areaDevFlags];

const flagsAt = (value: boolean): Record<string, boolean> =>
  allOverrideFlags.reduce<Record<string, boolean>>((acc, flag) => {
    acc[flag] = value;
    return acc;
  }, {});

const dashboardConfigFlagsAt = (value: boolean): Record<string, boolean> =>
  definedFeatureFlags.reduce<Record<string, boolean>>((acc, flag) => {
    acc[flag] = value;
    return acc;
  }, {});

describe('useDevFlags', () => {
  it('should not offer guidedTour as a dev flag', () => {
    const renderResult = renderHook(() => useDevFlags(), renderOptions());
    expect(renderResult.result.current).toContain('testDevFlag');
    expect(renderResult.result.current).not.toContain('guidedTour');
  });
});

describe('useDevFeatureFlags', () => {
  it('should pass through dashboardConfig if no dev feature flags set', () => {
    const dashboardConfig = {
      spec: { dashboardConfig: { disableAppLauncher: true } },
    } as DashboardConfigKind;
    mockSession(null);
    const renderResult = renderHook(() => useDevFeatureFlags(dashboardConfig), renderOptions());
    expect(renderResult.result.current.dashboardConfig).toBe(dashboardConfig);
    expect(renderResult.result.current).toEqual({
      dashboardConfig,
      devFeatureFlags: null,
      resetDevFeatureFlags: expect.any(Function),
      setDevFeatureFlag: expect.any(Function),
      setDevFeatureFlagQueryVisible: expect.any(Function),
      isBannerVisible: false,
    });
  });

  it('should load flags from session', () => {
    const { sessionFlags, setSessionFn } = mockSession({
      disableHome: true,
      disableAppLauncher: false,
    });
    const dashboardConfig = {
      spec: { dashboardConfig: { enablement: true } },
    } as DashboardConfigKind;
    const renderResult = renderHook(() => useDevFeatureFlags(dashboardConfig), renderOptions());
    expect(renderResult.result.current).toEqual({
      dashboardConfig: merge({}, dashboardConfig, { spec: { dashboardConfig: sessionFlags } }),
      devFeatureFlags: sessionFlags,
      resetDevFeatureFlags: expect.any(Function),
      setDevFeatureFlag: expect.any(Function),
      setDevFeatureFlagQueryVisible: expect.any(Function),
      isBannerVisible: false,
    });

    expect(axiosMock.defaults.headers.common['x-odh-feature-flags']).toEqual(
      JSON.stringify({
        disableHome: true,
        disableAppLauncher: false,
      }),
    );

    act(() => renderResult.result.current.resetDevFeatureFlags(true));
    expect(setSessionFn).toHaveBeenCalledWith(null);
    act(() => renderResult.result.current.setDevFeatureFlag('disableInfo', false));
    expect(setSessionFn).toHaveBeenLastCalledWith({
      disableAppLauncher: false,
      disableHome: true,
      disableInfo: false,
    });
  });

  it('should recognize and override a dev-only flag without changing configured flags', () => {
    const { setSessionFn } = mockSession({ testDevFlag: true });
    const dashboardConfig = {
      spec: { dashboardConfig: { disableAppLauncher: true } },
    } as DashboardConfigKind;
    const renderResult = renderHook(() => useDevFeatureFlags(dashboardConfig), renderOptions());

    expect(renderResult.result.current.devFeatureFlags).toEqual({ testDevFlag: true });
    expect(renderResult.result.current.dashboardConfig?.spec.dashboardConfig).toEqual(
      dashboardConfig.spec.dashboardConfig,
    );

    act(() => renderResult.result.current.setDevFeatureFlag('testDevFlag', false));
    expect(setSessionFn).toHaveBeenLastCalledWith({ testDevFlag: false });
  });

  it('should load flags from query string', () => {
    const { setSessionFn } = mockSession(null);
    const { searchParams, setSearchParamsFn } = mockUseSearchParams({
      disableHome: true,
      enablement: true,
      info: false,
      invalid: true,
    });
    const dashboardConfig = {
      spec: { dashboardConfig: { disableAppLauncher: true } },
    } as DashboardConfigKind;
    const renderResult = renderHook(() => useDevFeatureFlags(dashboardConfig), renderOptions());
    expect(renderResult.result.current).toEqual({
      dashboardConfig: merge({}, dashboardConfig, {
        spec: {
          dashboardConfig: {
            disableAppLauncher: true,
            disableHome: true,
            enablement: true,
            disableInfo: true,
          },
        },
      }),
      devFeatureFlags: {
        disableHome: true,
        enablement: true,
        disableInfo: true,
      },
      resetDevFeatureFlags: expect.any(Function),
      setDevFeatureFlag: expect.any(Function),
      setDevFeatureFlagQueryVisible: expect.any(Function),
      isBannerVisible: true,
    });

    expect(searchParams.delete).toHaveBeenCalledWith('devFeatureFlags');
    expect(setSearchParamsFn.mock.calls[0][0].toString()).toEqual(
      new URLSearchParams({ foo: 'bar' }).toString(),
    );

    expect(setSessionFn).toHaveBeenCalledWith({
      disableHome: true,
      enablement: true,
      disableInfo: true,
    });
  });

  it('should resolve a hide-prefixed flag from a positive query override', () => {
    mockSession(null);
    mockUseSearchParams({ example: true });
    const dashboardConfig = {
      spec: { dashboardConfig: {} },
    } as DashboardConfigKind;

    const renderResult = renderHook(() => useDevFeatureFlags(dashboardConfig), renderOptions());

    expect(renderResult.result.current.devFeatureFlags).toEqual({ hideExample: false });
  });

  it('should load flags from query string with true', () => {
    mockUseSearchParams(true);
    mockSession(null);
    const dashboardConfig = {
      spec: { dashboardConfig: { disableAppLauncher: true } },
    } as DashboardConfigKind;
    const renderResult = renderHook(() => useDevFeatureFlags(dashboardConfig), renderOptions());
    expect(renderResult.result.current).toEqual({
      dashboardConfig: merge({}, dashboardConfig, {
        spec: {
          dashboardConfig: dashboardConfigFlagsAt(false),
        },
      }),
      devFeatureFlags: flagsAt(false),
      resetDevFeatureFlags: expect.any(Function),
      setDevFeatureFlag: expect.any(Function),
      setDevFeatureFlagQueryVisible: expect.any(Function),
      isBannerVisible: true,
    });
  });

  it('should load flags from query string with false', () => {
    mockUseSearchParams(false);
    mockSession(null);
    const dashboardConfig = {
      spec: { dashboardConfig: { disableAppLauncher: false } },
    } as DashboardConfigKind;
    const renderResult = renderHook(() => useDevFeatureFlags(dashboardConfig), renderOptions());
    expect(renderResult.result.current).toEqual({
      dashboardConfig: merge({}, dashboardConfig, {
        spec: {
          dashboardConfig: dashboardConfigFlagsAt(true),
        },
      }),
      devFeatureFlags: flagsAt(true),
      resetDevFeatureFlags: expect.any(Function),
      setDevFeatureFlag: expect.any(Function),
      setDevFeatureFlagQueryVisible: expect.any(Function),
      isBannerVisible: true,
    });
  });
});
