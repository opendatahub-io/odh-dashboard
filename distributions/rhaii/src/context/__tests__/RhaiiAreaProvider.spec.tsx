import React, { type FC, type PropsWithChildren } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PluginStoreProvider, useFeatureFlag } from '@openshift/dynamic-plugin-sdk';
import { PluginStore } from '@odh-dashboard/plugin-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import AppBootstrapProvider from '../AppBootstrapProvider';
import RhaiiAreaProvider from '../RhaiiAreaProvider';

let pluginStore: PluginStore;

const DEFAULT_STATUS = { kube: { namespace: 'opendatahub' } };
const SERVING_LLMD_URL = '/api/k8s/apis/serving.kserve.io/v1alpha2';
const SERVING_KSERVE_URL = '/api/k8s/apis/serving.kserve.io/v1beta1';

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
    [SERVING_LLMD_URL]: jsonResponse({ resources: [{ name: 'llminferenceservices' }] }),
    [SERVING_KSERVE_URL]: jsonResponse({ resources: [{ name: 'inferenceservices' }] }),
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
const AreaProviders: FC<PropsWithChildren> = ({ children }) => (
  <PluginStoreProvider store={pluginStore}>
    <AppBootstrapProvider>
      <RhaiiAreaProvider>{children}</RhaiiAreaProvider>
    </AppBootstrapProvider>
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

beforeEach(() => {
  jest.clearAllMocks();
  pluginStore = new PluginStore({});
  globalThis.fetch = createBootstrapFetch();
  jest.spyOn(console, 'warn').mockImplementation();
  jest.spyOn(console, 'error').mockImplementation();
});

afterEach(() => {
  jest.restoreAllMocks();
  delete (globalThis as { fetch?: typeof fetch }).fetch;
});

describe('RhaiiAreaProvider serving capability discovery', () => {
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

  it('should gate the serving areas when neither pinned version is served', async () => {
    globalThis.fetch = createBootstrapFetch({
      [SERVING_LLMD_URL]: errorResponse(404),
      [SERVING_KSERVE_URL]: errorResponse(404),
    });

    render(
      <AreaProviders>
        <AreaFlagProbe />
      </AreaProviders>,
    );

    await waitFor(() =>
      expect(screen.getByTestId('area-flags').textContent).toBe(
        'llmd:false kserve:false model-serving:true',
      ),
    );
  });

  it('should gate only the missing capability when one serving resource is absent', async () => {
    globalThis.fetch = createBootstrapFetch({
      [SERVING_LLMD_URL]: jsonResponse({ resources: [] }),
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

  it('should keep the other serving area enabled when discovery fails', async () => {
    globalThis.fetch = createBootstrapFetch({ [SERVING_LLMD_URL]: errorResponse(500) });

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
    expect(screen.getByTestId('capabilities-degraded-notice')).toHaveTextContent('LLM-d');
    expect(screen.getByText('Retry')).toBeInTheDocument();
  });

  it.each([true, false])(
    'should preserve the mounted form during discovery retry (recovers: %s)',
    async (recovers) => {
      const fetchMock = createBootstrapFetch({ [SERVING_LLMD_URL]: errorResponse(500) });
      globalThis.fetch = fetchMock;
      render(
        <AreaProviders>
          <AreaFlagProbe />
          <input aria-label="Model name" />
        </AreaProviders>,
      );

      const input = await screen.findByRole('textbox', { name: 'Model name' });
      fireEvent.change(input, { target: { value: 'unsaved-model' } });
      let resolveRetry: (response: Response) => void = () => undefined;
      fetchMock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRetry = resolve;
          }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

      expect(screen.getByRole('button', { name: 'Retrying…' })).toBeDisabled();
      expect(screen.getByTestId('area-flags')).toHaveTextContent('llmd:false kserve:true');
      expect(input).toHaveValue('unsaved-model');

      resolveRetry(
        recovers
          ? jsonResponse({ resources: [{ name: 'llminferenceservices' }] })
          : errorResponse(503),
      );
      if (recovers) {
        await waitFor(() =>
          expect(screen.queryByTestId('capabilities-degraded-notice')).toBeNull(),
        );
        expect(screen.getByTestId('area-flags')).toHaveTextContent('llmd:true kserve:true');
      } else {
        expect(await screen.findByRole('button', { name: 'Retry' })).toBeEnabled();
        expect(screen.getByTestId('area-flags')).toHaveTextContent('llmd:false kserve:true');
      }
      expect(screen.getByRole('textbox', { name: 'Model name' })).toBe(input);
      expect(input).toHaveValue('unsaved-model');
      expect(fetchMock.mock.calls.map(([request]) => toUrl(request))).toEqual([
        '/api/status',
        SERVING_LLMD_URL,
        SERVING_KSERVE_URL,
        SERVING_LLMD_URL,
      ]);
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
