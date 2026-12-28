import * as React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useK8sWatchResource } from '@openshift/dynamic-plugin-sdk-utils';
import { PluginStoreProvider } from '@openshift/dynamic-plugin-sdk';
import { PluginStore } from '@odh-dashboard/plugin-core';
import { useHostApi, useWatchConnectionTypes } from '@odh-dashboard/plugin-core/host-api';
import { useTrackEvent, useTrackPageEvent } from '@odh-dashboard/analytics/react';
import {
  NotificationResponseStatus,
  NotificationWatcherContext,
  useNotification,
} from '@odh-dashboard/ui-core';
import { HardwareProfilesContext } from '@odh-dashboard/ui-core/context/HardwareProfilesContext';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  toConnectionTypeConfigMap,
  type ConnectionTypeConfigMap,
  type HardwareProfileKind,
} from '@odh-dashboard/k8s-core';
import { createTiltUriConnectionType } from '../../development/tilt/UriConnectionFixture';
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
  const [connectionTypes, loaded] = useWatchConnectionTypes();
  const { ConnectionTypeFormFields } = useHostApi();
  const {
    globalHardwareProfiles: [profiles],
  } = React.useContext(HardwareProfilesContext);
  return (
    <>
      {loaded ? (
        <span data-testid="connection-type-names">
          {connectionTypes.map((connectionType) => connectionType.metadata.name).join(',')}
        </span>
      ) : null}
      <ConnectionTypeFormFields fields={connectionTypes[0]?.data?.fields} />
      <span data-testid="hardware-profile-names">
        {profiles.map((profile) => profile.metadata.name).join(',')}
      </span>
    </>
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.replaceProperty(process, 'env', { ...process.env, RHAII_TILT_FIXTURES: 'false' });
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

const mockBootstrap = (
  kube: { namespace?: string } = { namespace: 'opendatahub' },
  uriConnectionType?: ConnectionTypeConfigMap,
) => {
  globalThis.fetch = jest.fn(async (url) => {
    if (url === '/api/status') {
      return { ok: true, json: async () => ({ kube }) } as Response;
    }
    if (url === '/api/segment-key') {
      return { ok: true, json: async () => ({ enabled: false }) } as Response;
    }
    if (url === '/api/connection-types/uri-v1') {
      if (uriConnectionType) {
        return { ok: true, json: async () => uriConnectionType } as Response;
      }
      return { ok: false, status: 404 } as Response;
    }
    throw new Error(`Unexpected request: ${String(url)}`);
  });
};

afterEach(() => {
  jest.restoreAllMocks();
  delete (globalThis as { fetch?: typeof fetch }).fetch;
});

describe('RhaiiAppProvider bootstrap', () => {
  it('should keep namespace-dependent watches stopped when status omits the namespace', async () => {
    mockBootstrap({});

    render(
      <RhaiiAppProvider>
        <ConnectionTypesConsumer />
      </RhaiiAppProvider>,
    );

    expect(await screen.findByTestId('bootstrap-error')).toHaveTextContent(
      'The server status did not include the application namespace.',
    );
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
    expect(screen.queryByTestId('hardware-profile-names')).not.toBeInTheDocument();
    expect(mockUseK8sWatchResource).not.toHaveBeenCalled();
    expect(jest.mocked(globalThis.fetch).mock.calls.map(([url]) => url)).toEqual(['/api/status']);
  });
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
  it.each([
    ['false', ''],
    ['true', 'uri-v1'],
  ])('should expose URI fixtures only when enabled (%s)', async (enabled, expected) => {
    process.env.RHAII_TILT_FIXTURES = enabled;
    render(
      <RhaiiAppProvider>
        <ConnectionTypesConsumer />
      </RhaiiAppProvider>,
    );

    expect((await screen.findByTestId('connection-type-names')).textContent).toBe(expected);
    if (enabled === 'true') {
      expect(jest.mocked(globalThis.fetch).mock.calls.map(([url]) => url)).not.toContain(
        '/api/connection-types/uri-v1',
      );
    }
    expect(screen.getByTestId('hardware-profile-names').textContent).toBe('default-profile');
  });

  it('should render the installed URI field with Tilt fixtures disabled', async () => {
    mockBootstrap(undefined, toConnectionTypeConfigMap(createTiltUriConnectionType('opendatahub')));
    render(
      <RhaiiAppProvider>
        <ConnectionTypesConsumer />
      </RhaiiAppProvider>,
    );

    expect(await screen.findByTestId('connection-type-names')).toHaveTextContent('uri-v1');
    expect(screen.getByRole('textbox', { name: 'URI' })).toBeRequired();
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/connection-types/uri-v1',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('should omit the URI field when the installed connection type is disabled', async () => {
    const connectionType = toConnectionTypeConfigMap(createTiltUriConnectionType('opendatahub'));
    connectionType.metadata.annotations = {
      ...connectionType.metadata.annotations,
      'opendatahub.io/disabled': 'true',
    };
    mockBootstrap(undefined, connectionType);
    render(
      <RhaiiAppProvider>
        <ConnectionTypesConsumer />
      </RhaiiAppProvider>,
    );

    expect(await screen.findByTestId('connection-type-names')).toBeEmptyDOMElement();
    expect(screen.queryByTestId('rhaii-model-uri')).not.toBeInTheDocument();
  });

  it('should watch the dashboard namespace resolved by the BFF', async () => {
    mockBootstrap({ namespace: 'redhat-ods-applications' });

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

describe('RhaiiAppProvider notifications', () => {
  it('should show an actionable error from a deployment notification watcher', async () => {
    const user = userEvent.setup();
    const viewDeployment = jest.fn();
    const DeploymentStatus: React.FC = () => {
      const { registerNotification } = React.useContext(NotificationWatcherContext);
      const notification = useNotification();
      return (
        <button
          type="button"
          onClick={() =>
            registerNotification({
              callback: () => {
                notification.error('Model deployment failed', 'Failed to load the model.', [
                  { title: 'View deployment', onClick: viewDeployment },
                ]);
                return Promise.resolve({ status: NotificationResponseStatus.STOP });
              },
            })
          }
        >
          Watch deployment
        </button>
      );
    };

    render(
      <RhaiiAppProvider>
        <DeploymentStatus />
      </RhaiiAppProvider>,
    );

    await user.click(await screen.findByRole('button', { name: 'Watch deployment' }));
    expect(await screen.findByText('Model deployment failed')).toBeVisible();
    expect(screen.getByText('Failed to load the model.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'View deployment' }));
    expect(viewDeployment).toHaveBeenCalledTimes(1);
  });
});

describe('RhaiiAppProvider tracking context', () => {
  it('should supply tracking callbacks when analytics is disabled', async () => {
    const { result } = renderHook(() => ({ track: useTrackEvent(), page: useTrackPageEvent() }), {
      wrapper: RhaiiAppProvider,
    });

    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current.track('Model Deleted', {})).toBeUndefined();
    expect(result.current.page()).toBeUndefined();
  });
});
