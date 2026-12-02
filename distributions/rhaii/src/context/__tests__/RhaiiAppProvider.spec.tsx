import * as React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { render, renderHook, screen, waitFor } from '@testing-library/react';
import { useK8sWatchResource } from '@openshift/dynamic-plugin-sdk-utils';
import { PluginStoreProvider } from '@openshift/dynamic-plugin-sdk';
import { PluginStore } from '@odh-dashboard/plugin-core';
import { useWatchConnectionTypes } from '@odh-dashboard/plugin-core/host-api';
import { useTrackEvent, useTrackPageEvent } from '@odh-dashboard/analytics/react';
import { HardwareProfilesContext } from '@odh-dashboard/ui-core/context/HardwareProfilesContext';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import type { HardwareProfileKind } from '@odh-dashboard/k8s-core';
import { mockServingResourceList } from './mockServingResourceList';
import RhaiiAppProviderComponent from '../RhaiiAppProvider';

jest.mock('@openshift/dynamic-plugin-sdk-utils', () => ({
  ...jest.requireActual('@openshift/dynamic-plugin-sdk-utils'),
  useK8sModel: () => [undefined, false],
  useK8sWatchResource: jest.fn(),
}));

const mockUseK8sWatchResource = jest.mocked(useK8sWatchResource);

jest.mock('../ProjectsContextProvider', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));

let pluginStore: PluginStore;

const RhaiiAppProvider: React.FC<React.PropsWithChildren> = ({ children }) => (
  <PluginStoreProvider store={pluginStore}>
    <MemoryRouter>
      <RhaiiAppProviderComponent>{children}</RhaiiAppProviderComponent>
    </MemoryRouter>
  </PluginStoreProvider>
);

const ConnectionTypesConsumer: React.FC = () => {
  const [connectionTypes] = useWatchConnectionTypes();
  const {
    globalHardwareProfiles: [profiles],
  } = React.useContext(HardwareProfilesContext);
  return (
    <>
      <span data-testid="connection-type-names">
        {connectionTypes.map((connectionType) => connectionType.metadata.name).join(',')}
      </span>
      <span data-testid="hardware-profile-names">
        {profiles.map((profile) => profile.metadata.name).join(',')}
      </span>
    </>
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  pluginStore = new PluginStore({});
  const profiles: HardwareProfileKind[] = [
    {
      apiVersion: 'infrastructure.opendatahub.io/v1',
      kind: 'HardwareProfile',
      metadata: { name: 'default-profile', namespace: 'opendatahub' },
      spec: { identifiers: [] },
    },
  ];
  mockUseK8sWatchResource.mockReturnValue([profiles, true, undefined]);
  mockBootstrap();
});

const mockBootstrap = (namespace = 'opendatahub') => {
  globalThis.fetch = jest.fn(async (url) => {
    if (url === '/api/status') {
      return {
        ok: true,
        json: async () => ({ kube: { namespace } }),
      } as Response;
    }
    if (
      url === '/api/k8s/apis/serving.kserve.io/v1alpha2' ||
      url === '/api/k8s/apis/serving.kserve.io/v1beta1'
    ) {
      const version = url.endsWith('v1alpha2') ? 'v1alpha2' : 'v1beta1';
      return { ok: true, json: async () => mockServingResourceList(version) } as Response;
    }
    throw new Error(`Unexpected request: ${String(url)}`);
  });
};

afterEach(() => {
  jest.restoreAllMocks();
  delete (globalThis as { fetch?: typeof fetch }).fetch;
});

describe('RhaiiAppProvider unified selector gate', () => {
  it.each([
    [undefined, false],
    [false, false],
    [true, true],
  ])('should expose %s through the area contract', async (flag, expected) => {
    if (flag !== undefined) {
      pluginStore.setFeatureFlags({ 'unified-project-selector': flag });
    }
    const Status: React.FC = () => {
      const { status } = useIsAreaAvailable(SupportedArea.UNIFIED_PROJECT_SELECTOR);
      return <span data-testid="ups-status">{String(status)}</span>;
    };
    render(
      <RhaiiAppProvider>
        <Status />
      </RhaiiAppProvider>,
    );
    expect((await screen.findByTestId('ups-status')).textContent).toBe(String(expected));
  });
});

describe('RhaiiAppProvider connections and hardware profiles', () => {
  it('should expose the built-in URI connection type and hardware profiles', async () => {
    render(
      <RhaiiAppProvider>
        <ConnectionTypesConsumer />
      </RhaiiAppProvider>,
    );

    expect((await screen.findByTestId('connection-type-names')).textContent).toBe('uri-v1');
    expect(screen.getByTestId('hardware-profile-names').textContent).toBe('default-profile');
  });

  it('should watch the dashboard namespace resolved by the BFF', async () => {
    mockBootstrap('redhat-ods-applications');

    render(
      <RhaiiAppProvider>
        <ConnectionTypesConsumer />
      </RhaiiAppProvider>,
    );

    await waitFor(() =>
      expect(mockUseK8sWatchResource).toHaveBeenLastCalledWith(
        expect.objectContaining({ namespace: 'redhat-ods-applications' }),
        expect.objectContaining({ kind: 'HardwareProfile' }),
        undefined,
      ),
    );
  });
});

describe('RhaiiAppProvider tracking', () => {
  it('should mount a tracking no-op without accessing or initializing the global SDK', async () => {
    const originalAnalytics = Object.getOwnPropertyDescriptor(window, 'analytics');
    const sdk = { track: jest.fn(), page: jest.fn() };
    const analyticsRead = jest.fn(() => sdk);
    const analyticsWrite = jest.fn();

    try {
      Object.defineProperty(window, 'analytics', {
        configurable: true,
        get: analyticsRead,
        set: analyticsWrite,
      });
      const { result, rerender } = renderHook(
        () => ({ track: useTrackEvent(), page: useTrackPageEvent() }),
        { wrapper: RhaiiAppProvider },
      );

      await waitFor(() => expect(result.current).not.toBeNull());
      const initial = result.current;
      rerender();
      expect(result.current.track).toBe(initial.track);
      expect(result.current.page).toBe(initial.page);
      expect(
        result.current.track('custom-event', { outcome: 'submit', success: false }),
      ).toBeUndefined();
      expect(result.current.page()).toBeUndefined();
      expect(analyticsRead).not.toHaveBeenCalled();
      expect(analyticsWrite).not.toHaveBeenCalled();
      expect(sdk.track).not.toHaveBeenCalled();
      expect(sdk.page).not.toHaveBeenCalled();

      Reflect.deleteProperty(window, 'analytics');
      expect(() => result.current.track('custom-event', {})).not.toThrow();
      expect(() => result.current.page()).not.toThrow();
      expect(Object.getOwnPropertyDescriptor(window, 'analytics')).toBeUndefined();
    } finally {
      if (originalAnalytics) {
        Object.defineProperty(window, 'analytics', originalAnalytics);
      } else {
        Reflect.deleteProperty(window, 'analytics');
      }
    }
  });
});
