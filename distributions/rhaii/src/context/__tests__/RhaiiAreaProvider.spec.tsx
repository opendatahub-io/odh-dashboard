import React, { type FC, type PropsWithChildren } from 'react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  PluginEventType,
  PluginStoreProvider,
  useFeatureFlag,
} from '@openshift/dynamic-plugin-sdk';
import { Shell } from '@odh-dashboard/base-distribution';
import { LazyCodeRefComponent, PluginStore } from '@odh-dashboard/plugin-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { isRouteExtension } from '@odh-dashboard/plugin-core/extension-points';
import { mockLlmdResourceList, mockServingResourceList } from './mockServingResourceList';
import ServingDiscoveryBanner from '../../components/ServingDiscoveryBanner';
import { withRhaiiDeploymentWizardDefaults } from '../../components/RhaiiDeploymentWizardRoute';
import {
  DEPLOYMENT_WIZARD_PATH,
  DEPLOYMENT_WIZARD_ROUTE_PATTERN,
  DEPLOYMENTS_PATH,
} from '../../routes';
import AppBootstrapProvider from '../AppBootstrapProvider';
import { DASHBOARD_NAMESPACE_TIMEOUT_MS } from '../DashboardNamespaceContext';
import RhaiiAreaProvider from '../RhaiiAreaProvider';

let pluginStore: PluginStore;

const DEFAULT_STATUS = { kube: { namespace: 'opendatahub' } };
const SERVING_LLMD_URL = '/api/k8s/apis/serving.kserve.io/v1alpha2';
const SERVING_KSERVE_URL = '/api/k8s/apis/serving.kserve.io/v1beta1';
const SERVING_RUNTIME_URL = '/api/k8s/apis/serving.kserve.io/v1alpha1';

const jsonResponse = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body } as Response);

const errorResponse = (status: number): Response =>
  ({ ok: false, status, json: async () => ({}) } as Response);

const toUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input.url;
};

const createBootstrapFetch = (routeOverrides: Record<string, Response> = {}) => {
  const routes: Record<string, Response> = {
    '/api/status': jsonResponse(DEFAULT_STATUS),
    [SERVING_LLMD_URL]: jsonResponse(mockLlmdResourceList()),
    [SERVING_KSERVE_URL]: jsonResponse(mockServingResourceList('v1beta1', 'inferenceservices')),
    [SERVING_RUNTIME_URL]: jsonResponse(mockServingResourceList('v1alpha1', 'servingruntimes')),
    ...routeOverrides,
  };
  return jest.fn<Promise<Response>, Parameters<typeof fetch>>((input) => {
    const url = toUrl(input);
    if (!Object.hasOwn(routes, url)) {
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    }
    return Promise.resolve(routes[url]);
  });
};

/** The area provider reads the bootstrap state, so mount both like the app does. */
const AreaProviders: FC<PropsWithChildren<{ initialPath?: string }>> = ({
  children,
  initialPath = DEPLOYMENTS_PATH,
}) => (
  <PluginStoreProvider store={pluginStore}>
    <MemoryRouter initialEntries={[initialPath]}>
      <AppBootstrapProvider>
        <RhaiiAreaProvider>
          <Shell masthead={null} sidebar={null} banner={<ServingDiscoveryBanner />}>
            {children}
          </Shell>
        </RhaiiAreaProvider>
      </AppBootstrapProvider>
    </MemoryRouter>
  </PluginStoreProvider>
);

const AreaFlagProbe: FC = () => {
  const [llmdFlag] = useFeatureFlag('llmd-serving');
  const [kserveFlag] = useFeatureFlag('kserve');
  const modelServingArea = useIsAreaAvailable(SupportedArea.MODEL_SERVING).status;
  return (
    <span data-testid="area-flags">
      {[
        `llmd:${String(llmdFlag)}`,
        `kserve:${String(kserveFlag)}`,
        `model-serving:${String(modelServingArea)}`,
      ].join(' ')}
    </span>
  );
};

const DeploymentWizardProbe: FC = () => {
  const extension = React.useMemo(
    () =>
      withRhaiiDeploymentWizardDefaults({
        type: 'app.route',
        properties: {
          path: DEPLOYMENT_WIZARD_ROUTE_PATTERN,
          component: async () => ({ default: () => <p>Deployment wizard</p> }),
        },
      }),
    [],
  );
  if (!isRouteExtension(extension)) {
    throw new Error('Expected the deployment wizard route');
  }
  return (
    <Routes>
      <Route
        path={extension.properties.path}
        element={<LazyCodeRefComponent component={extension.properties.component} />}
      />
    </Routes>
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  pluginStore = new PluginStore({});
  pluginStore.setFeatureFlags({ [SupportedArea.MODEL_SERVING]: true });
  globalThis.fetch = createBootstrapFetch();
  jest.spyOn(console, 'warn').mockImplementation();
  jest.spyOn(console, 'error').mockImplementation();
});

afterEach(() => {
  jest.restoreAllMocks();
  delete (globalThis as { fetch?: typeof fetch }).fetch;
});

describe('RhaiiAreaProvider serving capability discovery', () => {
  it('should open the wizard with the first verified platform and defer later platforms', async () => {
    const bootstrapFetch = createBootstrapFetch();
    let resolveLlmd: (response: Response) => void = () => undefined;
    globalThis.fetch = jest.fn<Promise<Response>, Parameters<typeof fetch>>((input) =>
      toUrl(input) === SERVING_LLMD_URL
        ? new Promise((resolve) => {
            resolveLlmd = resolve;
          })
        : bootstrapFetch(input),
    );

    render(
      <AreaProviders initialPath={DEPLOYMENT_WIZARD_PATH}>
        <AreaFlagProbe />
        <DeploymentWizardProbe />
      </AreaProviders>,
    );

    const wizard = await screen.findByText('Deployment wizard');
    expect(screen.getByRole('main')).toHaveTextContent('Checking model serving availability');
    expect(screen.getByTestId('area-flags')).toHaveTextContent(
      'llmd:false kserve:true model-serving:true',
    );

    await act(async () => resolveLlmd(jsonResponse(mockLlmdResourceList())));

    expect(screen.getByTestId('area-flags')).toHaveTextContent(
      'llmd:false kserve:true model-serving:true',
    );
    expect(screen.getByText('Deployment wizard')).toBe(wizard);
    expect(screen.queryByText('Checking model serving availability')).not.toBeInTheDocument();
    expect(screen.getByTestId('capabilities-pending-notice')).toBeInTheDocument();
  });

  it('should offer a serving retry after a timeout with the shell still mounted', async () => {
    jest.useFakeTimers();
    try {
      const bootstrapFetch = createBootstrapFetch();
      globalThis.fetch = jest.fn<Promise<Response>, Parameters<typeof fetch>>((input, options) =>
        toUrl(input) === SERVING_LLMD_URL
          ? new Promise((_resolve, reject) => {
              options?.signal?.addEventListener('abort', () =>
                reject(new DOMException('', 'AbortError')),
              );
            })
          : bootstrapFetch(input),
      );
      render(
        <AreaProviders>
          <AreaFlagProbe />
        </AreaProviders>,
      );

      const shell = await screen.findByRole('main');
      expect(shell).toHaveTextContent('Checking model serving availability');

      await act(async () => {
        jest.advanceTimersByTime(DASHBOARD_NAMESPACE_TIMEOUT_MS);
      });

      expect(screen.getByRole('main')).toBe(shell);
      expect(screen.getByTestId('capabilities-degraded-notice')).toHaveTextContent('LLM-d');
      expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
      expect(screen.getByTestId('area-flags')).toHaveTextContent(
        'llmd:false kserve:true model-serving:true',
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('should open a direct wizard link after Retry discovers its first serving platform', async () => {
    jest.useFakeTimers();
    try {
      const bootstrapFetch = createBootstrapFetch({
        [SERVING_KSERVE_URL]: errorResponse(404),
        '/api/k8s/apis': jsonResponse({ kind: 'APIGroupList', apiVersion: 'v1', groups: [] }),
      });
      let llmdRequests = 0;
      globalThis.fetch = jest.fn<Promise<Response>, Parameters<typeof fetch>>((input, options) =>
        toUrl(input) === SERVING_LLMD_URL && llmdRequests++ === 0
          ? new Promise((_resolve, reject) => {
              options?.signal?.addEventListener('abort', () =>
                reject(new DOMException('', 'AbortError')),
              );
            })
          : bootstrapFetch(input),
      );

      render(
        <AreaProviders initialPath={DEPLOYMENT_WIZARD_PATH}>
          <AreaFlagProbe />
          <DeploymentWizardProbe />
        </AreaProviders>,
      );
      await screen.findByText('Checking model serving availability');
      await act(async () => {
        jest.advanceTimersByTime(DASHBOARD_NAMESPACE_TIMEOUT_MS);
      });

      const retry = screen.getByRole('button', { name: 'Retry' });
      expect(screen.queryByText('Deployment wizard')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('heading', { name: 'Model serving is unavailable' }),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('area-flags')).toHaveTextContent('llmd:false kserve:false');

      fireEvent.click(retry);

      expect(await screen.findByText('Deployment wizard')).toBeInTheDocument();
      expect(screen.getByTestId('area-flags')).toHaveTextContent('llmd:true kserve:false');
    } finally {
      jest.useRealTimers();
    }
  });

  it('should preserve the disabled shell flag after remote-load failure', async () => {
    pluginStore.setFeatureFlags({ [SupportedArea.MODEL_SERVING]: false });
    render(
      <AreaProviders>
        <AreaFlagProbe />
      </AreaProviders>,
    );

    await waitFor(() =>
      expect(screen.getByTestId('area-flags')).toHaveTextContent(
        'llmd:true kserve:true model-serving:false',
      ),
    );
    expect(pluginStore.getFeatureFlags()[SupportedArea.MODEL_SERVING]).toBe(false);
  });

  it('should enable both serving areas when the cluster serves both resources', async () => {
    render(
      <AreaProviders>
        <AreaFlagProbe />
      </AreaProviders>,
    );

    await waitFor(() =>
      expect(screen.getByTestId('area-flags').textContent).toBe(
        'llmd:true kserve:true model-serving:true',
      ),
    );
  });

  it('should show an unavailable state and recheck newly installed APIs without a reload', async () => {
    const absent = {
      [SERVING_LLMD_URL]: errorResponse(404),
      [SERVING_KSERVE_URL]: errorResponse(404),
      '/api/k8s/apis': jsonResponse({ kind: 'APIGroupList', apiVersion: 'v1', groups: [] }),
    };
    const fetchMock = createBootstrapFetch(absent);
    globalThis.fetch = fetchMock;

    render(
      <AreaProviders initialPath={DEPLOYMENT_WIZARD_PATH}>
        <AreaFlagProbe />
        <DeploymentWizardProbe />
      </AreaProviders>,
    );

    expect(
      await screen.findByRole('heading', { name: 'Model serving is unavailable' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('area-flags')).toHaveTextContent(
      'llmd:false kserve:false model-serving:true',
    );
    expect(screen.getByRole('link', { name: 'Return to deployments' })).toHaveAttribute(
      'href',
      DEPLOYMENTS_PATH,
    );
    expect(screen.queryByText('Deployment wizard')).not.toBeInTheDocument();
    expect(screen.queryByTestId('capabilities-degraded-notice')).not.toBeInTheDocument();

    fetchMock.mockImplementation(
      createBootstrapFetch({ ...absent, [SERVING_LLMD_URL]: jsonResponse(mockLlmdResourceList()) }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Recheck serving platforms' }));

    expect(await screen.findByText('Deployment wizard')).toBeInTheDocument();
    expect(screen.getByTestId('area-flags')).toHaveTextContent('llmd:true kserve:false');
    expect(fetchMock.mock.calls.filter(([input]) => toUrl(input) === '/api/status')).toHaveLength(
      1,
    );
  });

  it('should gate only the missing capability when one serving resource is absent', async () => {
    globalThis.fetch = createBootstrapFetch({
      [SERVING_LLMD_URL]: jsonResponse(mockServingResourceList('v1alpha2')),
    });

    render(
      <AreaProviders>
        <AreaFlagProbe />
      </AreaProviders>,
    );

    await waitFor(() =>
      expect(screen.getByTestId('area-flags').textContent).toBe(
        'llmd:false kserve:true model-serving:true',
      ),
    );
  });

  it('should offer Retry when a 404 conflicts with the API group list', async () => {
    globalThis.fetch = createBootstrapFetch({
      [SERVING_LLMD_URL]: errorResponse(404),
      '/api/k8s/apis': jsonResponse({
        kind: 'APIGroupList',
        apiVersion: 'v1',
        groups: [
          {
            name: 'serving.kserve.io',
            versions: [{ version: 'v1alpha2', groupVersion: 'serving.kserve.io/v1alpha2' }],
          },
        ],
      }),
    });

    render(
      <AreaProviders>
        <AreaFlagProbe />
      </AreaProviders>,
    );

    await waitFor(() =>
      expect(screen.getByTestId('area-flags')).toHaveTextContent(
        'llmd:false kserve:true model-serving:true',
      ),
    );
    expect(
      within(screen.getByRole('main')).getByTestId('capabilities-degraded-notice'),
    ).toHaveTextContent('LLM-d');
    expect(screen.getByText('Retry')).toBeInTheDocument();
  });

  it.each([true, false])(
    'should retry the unverified platform without rechecking the enabled platform (recovers: %s)',
    async (recovers) => {
      const fetchMock = createBootstrapFetch({ [SERVING_LLMD_URL]: errorResponse(500) });
      globalThis.fetch = fetchMock;
      render(
        <AreaProviders initialPath="/other">
          <AreaFlagProbe />
        </AreaProviders>,
      );

      const retry = await screen.findByRole('button', { name: 'Retry' });
      const announcement = screen.getByRole('status');
      expect(announcement).toBeEmptyDOMElement();
      let resolveRetry: (response: Response) => void = () => undefined;
      fetchMock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRetry = resolve;
          }),
      );
      retry.focus();
      fireEvent.click(retry);

      expect(screen.getByRole('button', { name: 'Retrying…' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      expect(screen.getByTestId('area-flags')).toHaveTextContent('llmd:false kserve:true');

      resolveRetry(recovers ? jsonResponse(mockLlmdResourceList()) : errorResponse(503));
      if (recovers) {
        await waitFor(() =>
          expect(screen.queryByTestId('capabilities-degraded-notice')).toBeNull(),
        );
        expect(screen.getByTestId('area-flags')).toHaveTextContent('llmd:true kserve:true');
        expect(screen.getByRole('main')).toHaveFocus();
        expect(screen.getByRole('status')).toHaveTextContent('Serving platform update applied.');
      } else {
        expect(await screen.findByRole('button', { name: 'Retry' })).toHaveFocus();
        expect(retry).not.toHaveAttribute('aria-disabled');
        expect(screen.getByRole('status')).toBe(announcement);
        expect(announcement).toHaveTextContent(
          'Retry finished. Model serving availability could still not be verified.',
        );
        expect(screen.getByTestId('capabilities-degraded-notice')).toHaveTextContent('LLM-d');
        expect(screen.getByTestId('area-flags')).toHaveTextContent('llmd:false kserve:true');
      }
      expect(fetchMock.mock.calls.map(([request]) => toUrl(request))).toEqual([
        '/api/status',
        SERVING_LLMD_URL,
        SERVING_KSERVE_URL,
        SERVING_RUNTIME_URL,
        SERVING_LLMD_URL,
      ]);
    },
  );

  it.each([
    {
      scenario: 'opening the wizard during Retry',
      openWizard: true,
      exitLink: 'Return to deployments',
    },
    {
      scenario: 'opening the wizard after Retry',
      exitLink: 'Open wizard',
    },
    {
      scenario: 'explicitly applying from Deployments',
    },
    {
      scenario: 'explicitly applying from Deployments after tabbing away from Retry',
      moveFocus: true,
    },
  ])(
    'should defer extension refresh before $scenario',
    async ({ exitLink, openWizard, moveFocus }) => {
      const fetchMock = createBootstrapFetch({ [SERVING_LLMD_URL]: errorResponse(500) });
      globalThis.fetch = fetchMock;
      pluginStore = new PluginStore({
        llmdServing: [
          {
            type: 'test.llmd-extension',
            flags: { required: [SupportedArea.LLMD_SERVING] },
            properties: {},
          },
        ],
      });
      pluginStore.setFeatureFlags({ [SupportedArea.MODEL_SERVING]: true });
      const extensionsChanged = jest.fn();
      pluginStore.subscribe([PluginEventType.ExtensionsChanged], extensionsChanged);

      const LlmdAreaStatus: FC = () => (
        <span data-testid="llmd-area">
          {String(useIsAreaAvailable(SupportedArea.LLMD_SERVING).status)}
        </span>
      );
      render(
        <AreaProviders>
          <AreaFlagProbe />
          <LlmdAreaStatus />
          <Link to={DEPLOYMENT_WIZARD_PATH}>Open wizard</Link>
          <Link to={DEPLOYMENTS_PATH}>Return to deployments</Link>
        </AreaProviders>,
      );

      const retry = await screen.findByRole('button', { name: 'Retry' });
      const announcement = screen.getByRole('status');
      expect(announcement).toBeEmptyDOMElement();
      expect(screen.getByTestId('area-flags')).toHaveTextContent('llmd:false kserve:true');
      let resolveRetry: (response: Response) => void = () => undefined;
      fetchMock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRetry = resolve;
          }),
      );
      retry.focus();
      fireEvent.click(retry);
      expect(retry).toHaveFocus();
      const wizardLink = screen.getByRole('link', { name: 'Open wizard' });
      if (moveFocus) {
        wizardLink.focus();
      }
      if (openWizard) {
        fireEvent.click(wizardLink);
      }
      resolveRetry(jsonResponse(mockLlmdResourceList()));

      expect(await screen.findByTestId('capabilities-pending-notice')).toBeVisible();
      expect(screen.getByRole('status')).toBe(announcement);
      expect(announcement).toHaveTextContent(
        'New serving platforms are available. New serving platforms will be enabled when you leave this view.',
      );
      expect(screen.queryByTestId('capabilities-degraded-notice')).not.toBeInTheDocument();
      expect(extensionsChanged).not.toHaveBeenCalled();
      expect(screen.getByTestId('area-flags')).toHaveTextContent('llmd:false kserve:true');
      expect(screen.getByTestId('llmd-area')).toHaveTextContent('false');

      if (openWizard) {
        expect(screen.queryByRole('button', { name: 'Apply now' })).not.toBeInTheDocument();
      } else {
        const apply = screen.getByRole('button', { name: 'Apply now' });
        expect(apply).toBeEnabled();
        expect(moveFocus ? wizardLink : apply).toHaveFocus();
        expect(screen.getByTestId('capabilities-pending-notice')).toHaveTextContent(
          'Applying them now resets the Deployments table filters.',
        );
      }

      const nextAction = exitLink
        ? screen.getByRole('link', { name: exitLink })
        : screen.getByRole('button', { name: 'Apply now' });
      nextAction.focus();
      fireEvent.click(nextAction);
      expect(extensionsChanged).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('area-flags')).toHaveTextContent('llmd:true kserve:true');
      expect(screen.getByTestId('llmd-area')).toHaveTextContent('true');
      expect(screen.queryByTestId('capabilities-pending-notice')).not.toBeInTheDocument();
      expect(exitLink ? nextAction : screen.getByRole('main')).toHaveFocus();
      expect(screen.getByRole('status')).toBe(announcement);
      expect(announcement).toHaveTextContent('Serving platform update applied.');
    },
  );
});

describe('RhaiiAreaProvider unified selector gate', () => {
  it.each([
    [undefined, false],
    [false, false],
    [true, true],
  ])('should expose %s through the area contract', async (flag, expected) => {
    if (flag !== undefined) {
      pluginStore.setFeatureFlags({ 'unified-project-selector': flag });
    }
    const Status: FC = () => {
      const { status } = useIsAreaAvailable(SupportedArea.UNIFIED_PROJECT_SELECTOR);
      return <span data-testid="ups-status">{String(status)}</span>;
    };
    render(
      <AreaProviders>
        <Status />
      </AreaProviders>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('ups-status').textContent).toBe(String(expected)),
    );
  });
});
