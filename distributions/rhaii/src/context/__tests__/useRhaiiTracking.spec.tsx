import * as React from 'react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { act, renderHook, waitFor } from '@testing-library/react';
import { PluginStoreProvider } from '@openshift/dynamic-plugin-sdk';
import { PluginStore } from '@odh-dashboard/plugin-core';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import type { RouteExtension } from '@odh-dashboard/plugin-core/extension-points';
import { initSegment } from '@odh-dashboard/analytics';
import { useTrackEvent, useTrackPageEvent } from '@odh-dashboard/analytics/react';
import { deploymentRoutes } from '@odh-dashboard/model-serving/extensions/deployments';
import RhaiiAppProviderComponent from '../RhaiiAppProvider';
import { DEPLOYMENTS_PATH, MODELS_PATH } from '../../routes';
import rhaiiExtensions from '../../extensions';

jest.mock('@odh-dashboard/analytics', () => ({
  ...jest.requireActual('@odh-dashboard/analytics'),
  initSegment: jest.fn(),
}));

jest.mock('../HardwareProfilesContextProvider', () => ({
  __esModule: true,
  default: ({ children }: React.PropsWithChildren) => children,
}));

jest.mock('../ProjectsContextProvider', () => ({
  __esModule: true,
  default: ({ children }: React.PropsWithChildren) => children,
}));

const mockInitSegment = jest.mocked(initSegment);
const reportRoute = {
  type: 'app.route',
  properties: {
    id: 'project-report',
    path: '/projects/:project/reports/:report',
    component: () => import('../../RedirectToModels'),
  },
} satisfies RouteExtension;
const pluginStore = new PluginStore({
  rhaii: rhaiiExtensions,
  modelServing: deploymentRoutes,
  reports: [reportRoute],
});
pluginStore.setFeatureFlags({ [SupportedArea.MODEL_SERVING]: true });

const RhaiiAppProvider: React.FC<React.PropsWithChildren> = ({ children }) => (
  <PluginStoreProvider store={pluginStore}>
    <MemoryRouter initialEntries={[window.location.pathname]}>
      <RhaiiAppProviderComponent>{children}</RhaiiAppProviderComponent>
    </MemoryRouter>
  </PluginStoreProvider>
);

beforeEach(() => {
  mockInitSegment.mockReset();
  mockInitSegment.mockResolvedValue(undefined);
  jest.replaceProperty(process, 'env', {
    ...process.env,
    RHAII_TILT_BUILD: 'false',
    RHAII_TILT_FIXTURES: 'false',
    RHAII_TILT_SEGMENT_URL: '',
    RHAII_TILT_SEGMENT_KEY: '',
  });
  mockBootstrap();
});

afterEach(() => {
  jest.restoreAllMocks();
  Reflect.deleteProperty(window, 'analytics');
  delete (globalThis as { fetch?: typeof fetch }).fetch;
});

const segmentResponse = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body } as Response);

const dashboardPage = { path: '/', url: '/', title: 'Dashboard', referrer: '', search: '' };
const deploymentsPage = {
  path: DEPLOYMENTS_PATH,
  url: DEPLOYMENTS_PATH,
  title: 'Model deployments',
  referrer: '',
  search: '',
};

const mockBootstrap = (
  kube: {
    namespace?: string;
    userID?: string;
    userName?: string;
    isAdmin?: boolean;
    clusterID?: string;
  } = {
    namespace: 'opendatahub',
  },
  getSegment = () => Promise.resolve(segmentResponse({ enabled: false })),
) => {
  globalThis.fetch = jest.fn(async (url) => {
    if (url === '/api/status') {
      return {
        ok: true,
        json: async () => ({ kube }),
      } as Response;
    }
    if (url === '/api/segment-key') {
      return getSegment();
    }
    throw new Error(`Unexpected request: ${String(url)}`);
  });
};

describe('useRhaiiTracking', () => {
  const useTracking = () => ({
    track: useTrackEvent(),
    page: useTrackPageEvent(),
    navigate: useNavigate(),
  });
  const getKey = async () => segmentResponse({ enabled: true, segmentKey: 'browser-write-key' });

  const installSegment = (loaded = Promise.resolve()) => {
    let userID: string | undefined;
    const sdk = {
      track: jest.fn(),
      page: jest.fn(),
      identify: jest.fn((id: string) => {
        userID = id;
      }),
      reset: jest.fn(() => {
        userID = undefined;
      }),
      user: () => ({ id: () => userID, traits: jest.fn() }),
    };
    mockInitSegment.mockImplementation(async () => {
      window.analytics = Object.assign(
        loaded.then(() => [sdk]),
        sdk,
      );
    });
    return sdk;
  };

  it('sends Tilt events to the local receiver even with fixtures disabled', async () => {
    process.env.RHAII_TILT_BUILD = 'true';
    process.env.RHAII_TILT_SEGMENT_URL = 'http://127.0.0.1:4999';
    process.env.RHAII_TILT_SEGMENT_KEY = 'test-tilt-key';
    const userID = 'ab'.repeat(32);
    mockBootstrap({ namespace: 'opendatahub', userID }, getKey);
    const sdk = installSegment();
    const { result, rerender } = renderHook(useTracking, { wrapper: RhaiiAppProvider });

    await waitFor(() => expect(sdk.page).toHaveBeenCalledTimes(1));
    expect(sdk.identify).toHaveBeenCalledWith(userID, expect.anything(), expect.anything());
    expect(fetch).not.toHaveBeenCalledWith('/api/segment-key', expect.anything());
    expect(mockInitSegment).toHaveBeenCalledWith({
      segmentKey: 'test-tilt-key',
      enabled: true,
      useQueryString: false,
      cdnURL: 'http://127.0.0.1:4999',
      apiHost: '127.0.0.1:4999/v1',
      protocol: 'http',
    });
    rerender();
    expect(mockInitSegment).toHaveBeenCalledTimes(1);
    act(() => result.current.track('Example event', {}));
    expect(sdk.track).toHaveBeenCalledWith('Example event', expect.anything(), expect.anything());
  });

  it('keeps the default Tilt build off even when the API is configured for hosted Segment', async () => {
    process.env.RHAII_TILT_BUILD = 'true';
    mockBootstrap({ namespace: 'opendatahub' }, getKey);
    const { result } = renderHook(useTracking, { wrapper: RhaiiAppProvider });

    await waitFor(() => expect(result.current).not.toBeNull());
    expect(fetch).toHaveBeenCalledWith('/api/status', expect.anything());
    expect(fetch).not.toHaveBeenCalledWith('/api/segment-key', expect.anything());
    expect(mockInitSegment).not.toHaveBeenCalled();
  });

  it('should identify using the hashed ID before counting the initial page and later pathname changes', async () => {
    const userID = 'ab'.repeat(32);
    mockBootstrap({ namespace: 'opendatahub', userID, userName: 'dev@example.test' }, getKey);
    const sdk = installSegment();
    const { result, rerender } = renderHook(useTracking, { wrapper: RhaiiAppProvider });

    await waitFor(() => expect(sdk.page).toHaveBeenCalledTimes(1));
    expect(sdk.identify.mock.calls).toEqual([
      [userID, { isAdmin: false }, { page: dashboardPage }],
    ]);
    expect(sdk.page.mock.invocationCallOrder[0]).toBeGreaterThan(
      sdk.identify.mock.invocationCallOrder[0],
    );

    rerender();
    act(() => result.current.navigate(MODELS_PATH));
    expect(sdk.page.mock.calls[1][1]).toMatchObject({ path: MODELS_PATH, title: 'Models' });
    const deploymentRoute = `${DEPLOYMENTS_PATH}/internal/private-project`;
    act(() => result.current.navigate(deploymentRoute));
    expect(sdk.page).toHaveBeenLastCalledWith(undefined, deploymentsPage, {
      app: { version: '' },
      page: deploymentsPage,
    });
    act(() => result.current.navigate(`${deploymentRoute}?filter=ready`));
    expect(sdk.page).toHaveBeenCalledTimes(3);
    act(() => result.current.navigate(`${DEPLOYMENTS_PATH}/deploy/private-project`));
    expect(sdk.page).toHaveBeenNthCalledWith(4, undefined, deploymentsPage, {
      app: { version: '' },
      page: deploymentsPage,
    });
    act(() => result.current.navigate(`${DEPLOYMENTS_PATH}-preview/private-project`));
    expect(sdk.page).toHaveBeenLastCalledWith(undefined, dashboardPage, {
      app: { version: '' },
      page: dashboardPage,
    });
    expect(sdk.identify).toHaveBeenCalledTimes(1);
  });

  it('should track a newly registered route using its pattern and ID', async () => {
    mockBootstrap(undefined, getKey);
    const sdk = installSegment();
    const { result } = renderHook(useTracking, { wrapper: RhaiiAppProvider });
    await waitFor(() => expect(sdk.page).toHaveBeenCalledTimes(1));

    act(() =>
      result.current.navigate('/projects/private-project/reports/private-report?key=value'),
    );

    const reportPage = {
      path: '/projects/:project/reports/:report',
      url: '/projects/:project/reports/:report',
      title: 'project-report',
      referrer: '',
      search: '',
    };
    expect(sdk.page).toHaveBeenNthCalledWith(2, undefined, reportPage, {
      app: { version: '' },
      page: reportPage,
    });
  });

  it.each([
    ['configured', '9be1c42a-8d53-4aca-8250-78b45ab4f343'],
    ['absent', undefined],
    ['blank', '  '],
  ])(
    'should use the same %s cluster ID for all event types across reloads',
    async (_label, clusterID) => {
      const userID = 'ab'.repeat(32);
      mockBootstrap({ namespace: 'opendatahub', userID, clusterID }, getKey);
      const sdk = installSegment();
      const metadata = clusterID?.trim() ? { clusterID } : {};
      const trackProps = { outcome: 'submit' };

      for (const load of [1, 2]) {
        const { result, unmount } = renderHook(useTracking, { wrapper: RhaiiAppProvider });
        await waitFor(() => expect(sdk.page).toHaveBeenCalledTimes(load));
        expect(sdk.page.mock.calls[load - 1]).toEqual([
          undefined,
          { ...dashboardPage, ...metadata },
          { app: { version: '' }, page: dashboardPage },
        ]);
        expect(sdk.identify.mock.calls[load - 1]).toEqual([
          userID,
          { isAdmin: false, ...metadata },
          { page: dashboardPage },
        ]);
        result.current.track('Model Deleted', trackProps);
        expect(sdk.track.mock.calls[load - 1].slice(0, 2)).toEqual([
          'Model Deleted',
          { ...trackProps, ...metadata },
        ]);
        unmount();
      }
    },
  );

  it.each([
    ['another user', 'bc'.repeat(32)],
    ['an anonymous session', undefined],
  ])('should clear the previous identity before tracking %s', async (_label, nextUserID) => {
    const firstUserID = 'ab'.repeat(32);
    mockBootstrap({ namespace: 'opendatahub', userID: firstUserID }, getKey);
    const sdk = installSegment();
    const first = renderHook(useTracking, { wrapper: RhaiiAppProvider });
    await waitFor(() => expect(sdk.page).toHaveBeenCalledTimes(1));
    expect(sdk.user().id()).toBe(firstUserID);
    first.unmount();

    mockBootstrap({ namespace: 'opendatahub', userID: nextUserID, isAdmin: true }, getKey);
    const next = renderHook(useTracking, { wrapper: RhaiiAppProvider });
    await waitFor(() => expect(sdk.page).toHaveBeenCalledTimes(2));
    expect(sdk.reset).toHaveBeenCalledTimes(1);
    expect(sdk.page.mock.invocationCallOrder[1]).toBeGreaterThan(
      sdk.reset.mock.invocationCallOrder[0],
    );
    expect(sdk.user().id()).toBe(nextUserID);
    expect(sdk.identify.mock.calls).toEqual([
      [firstUserID, { isAdmin: false }, { page: dashboardPage }],
      ...(nextUserID ? [[nextUserID, { isAdmin: true }, { page: dashboardPage }]] : []),
    ]);
    next.result.current.track('Model Deleted', { outcome: 'submit' });
    expect(sdk.track).toHaveBeenCalledTimes(1);
  });

  it('should forward custom events with sanitized page context and preserve supplied policies', async () => {
    mockBootstrap(undefined, getKey);
    const sdk = installSegment();
    const originalURL = window.location.href;
    const originalTitle = document.title;
    window.history.replaceState(null, '', '/private-namespace/private-model?filter=private-query');
    document.title = 'Private model';
    jest.spyOn(document, 'referrer', 'get').mockReturnValue('https://private.example/referrer');

    try {
      const { result } = renderHook(useTracking, { wrapper: RhaiiAppProvider });
      await waitFor(() =>
        expect(mockInitSegment).toHaveBeenCalledWith({
          segmentKey: 'browser-write-key',
          enabled: true,
          useQueryString: false,
          cdnURL: 'https://console.redhat.com/connections/cdn',
          apiHost: 'console.redhat.com/connections/api/v1',
        }),
      );
      await waitFor(() => expect(sdk.page).toHaveBeenCalledTimes(1));
      const properties = { outcome: 'submit', success: false };
      result.current.track('Model Deployed', properties);
      expect(sdk.track).toHaveBeenCalledWith('Model Deployed', properties, {
        app: { version: '' },
        page: {
          path: '/ai-hub/models/deployments',
          url: '/ai-hub/models/deployments',
          title: 'Model deployments',
          referrer: '',
          search: '',
        },
      });

      const page = {
        path: '/diagnostics',
        url: '/diagnostics',
        title: 'Diagnostics',
        referrer: '',
        search: '',
      };
      result.current.track('Diagnostics opened', {}, { pageContextPolicy: () => page });
      expect(sdk.track).toHaveBeenLastCalledWith(
        'Diagnostics opened',
        {},
        {
          app: { version: '' },
          page,
        },
      );
      expect(sdk.identify).not.toHaveBeenCalled();
      expect(
        jest.mocked(fetch).mock.calls.filter(([url]) => url === '/api/segment-key'),
      ).toHaveLength(1);

      sdk.track.mockRejectedValueOnce(new Error('Segment blocked'));
      expect(() => result.current.track('Model Deleted', {})).not.toThrow();
      sdk.track.mockImplementationOnce(() => {
        throw new Error('Segment unavailable');
      });
      expect(() => result.current.track('Model Deleted', {})).not.toThrow();
    } finally {
      Reflect.deleteProperty(window, 'analytics');
      window.history.replaceState(null, '', originalURL);
      document.title = originalTitle;
    }
  });

  it.each([
    ['invalid', async () => segmentResponse({ enabled: true, segmentKey: 123 })],
    [
      'disabled with a key',
      async () => segmentResponse({ enabled: false, segmentKey: 'browser-write-key' }),
    ],
    ['failed', async () => Promise.reject(new Error('fetch failed'))],
    [
      'pending',
      () =>
        new Promise<Response>(() => {
          // Simulate a request that never settles.
        }),
    ],
  ])('should keep the shell usable when the key request is %s', async (_case, getSegment) => {
    mockBootstrap(undefined, getSegment);
    const { result, unmount } = renderHook(useTracking, { wrapper: RhaiiAppProvider });
    await waitFor(() => expect(result.current).not.toBeNull());

    expect(result.current.track('Model Deleted', { outcome: 'submit' })).toBeUndefined();
    expect(mockInitSegment).not.toHaveBeenCalled();
    const segmentRequest = jest
      .mocked(fetch)
      .mock.calls.find(([url]) => url === '/api/segment-key');
    expect(segmentRequest?.[1]?.signal?.aborted).toBe(false);
    unmount();
    expect(segmentRequest?.[1]?.signal?.aborted).toBe(true);
  });

  it('should send the initial page, subsequent pages, and wizard entries after startup', async () => {
    let resolveKey: (response: Response) => void = () => undefined;
    const key = new Promise<Response>((resolve) => {
      resolveKey = resolve;
    });
    let resolveLoad: () => void = () => undefined;
    const loaded = new Promise<void>((resolve) => {
      resolveLoad = resolve;
    });
    mockBootstrap({ namespace: 'opendatahub', userID: 'ab'.repeat(32) }, () => key);
    const sdk = installSegment(loaded);
    const { result, rerender } = renderHook(useTracking, { wrapper: RhaiiAppProvider });

    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/segment-key', expect.anything()));
    const event = 'Model Serving Deploy Wizard Started';
    const trackDuringStartup = result.current.track;
    act(() => {
      result.current.track(event, {});
      result.current.navigate(MODELS_PATH);
    });
    expect(mockInitSegment).not.toHaveBeenCalled();

    await act(async () => resolveKey(await getKey()));
    expect(mockInitSegment).toHaveBeenCalledTimes(1);
    let context = deploymentsPage;
    act(() => {
      result.current.track(event, {}, { pageContextPolicy: () => context });
      context = dashboardPage;
      result.current.navigate(`${DEPLOYMENTS_PATH}/private-project?filter=ready`);
    });
    expect(sdk.track).not.toHaveBeenCalled();
    expect(sdk.page).not.toHaveBeenCalled();

    await act(async () => resolveLoad());
    rerender();
    expect(sdk.identify).toHaveBeenCalledTimes(1);
    const modelsPage = { ...dashboardPage, path: MODELS_PATH, url: MODELS_PATH, title: 'Models' };
    expect(sdk.page.mock.calls).toEqual(
      [dashboardPage, modelsPage, deploymentsPage].map((page) => [
        undefined,
        page,
        { app: { version: '' }, page },
      ]),
    );
    expect(sdk.track).toHaveBeenCalledTimes(2);
    expect(sdk.track).toHaveBeenNthCalledWith(
      1,
      event,
      {},
      { app: { version: '' }, page: deploymentsPage },
    );
    const deliveryOrder = [
      sdk.identify.mock.invocationCallOrder[0],
      sdk.page.mock.invocationCallOrder[0],
      sdk.track.mock.invocationCallOrder[0],
      sdk.page.mock.invocationCallOrder[1],
      sdk.track.mock.invocationCallOrder[1],
      sdk.page.mock.invocationCallOrder[2],
    ];
    expect(deliveryOrder).toEqual(deliveryOrder.toSorted((a, b) => a - b));
    expect(sdk.track).toHaveBeenNthCalledWith(
      2,
      event,
      {},
      { app: { version: '' }, page: deploymentsPage },
    );

    trackDuringStartup('Model Deployed', {});
    expect(sdk.track).toHaveBeenCalledTimes(3);
    expect(sdk.track).toHaveBeenLastCalledWith(
      'Model Deployed',
      {},
      {
        app: { version: '' },
        page: deploymentsPage,
      },
    );
  });

  it('should keep the initial and latest pages in capture order when startup fills the queue', async () => {
    let resolveLoad: () => void = () => undefined;
    const loaded = new Promise<void>((resolve) => {
      resolveLoad = resolve;
    });
    mockBootstrap(undefined, getKey);
    const sdk = installSegment(loaded);
    const { result } = renderHook(useTracking, { wrapper: RhaiiAppProvider });
    await waitFor(() => expect(mockInitSegment).toHaveBeenCalledTimes(1));

    for (let i = 0; i < 40; i += 1) {
      act(() => result.current.navigate(`${DEPLOYMENTS_PATH}/${i}`));
    }
    result.current.track('Model Serving Deploy Wizard Started', {});
    act(() => result.current.navigate(MODELS_PATH));
    for (let i = 0; i < 40; i += 1) {
      result.current.track('Model Deployed', {});
    }
    await act(async () => resolveLoad());

    expect(sdk.page).toHaveBeenCalledTimes(32);
    expect(sdk.page).toHaveBeenNthCalledWith(1, undefined, dashboardPage, {
      app: { version: '' },
      page: dashboardPage,
    });
    const modelsPage = { ...dashboardPage, path: MODELS_PATH, url: MODELS_PATH, title: 'Models' };
    expect(sdk.page).toHaveBeenLastCalledWith(undefined, modelsPage, {
      app: { version: '' },
      page: modelsPage,
    });
    expect(sdk.track).toHaveBeenCalledTimes(32);
    const lastPageCall = sdk.page.mock.invocationCallOrder[31];
    expect(lastPageCall).toBeGreaterThan(sdk.track.mock.invocationCallOrder[0]);
    expect(lastPageCall).toBeLessThan(sdk.track.mock.invocationCallOrder[1]);
    act(() => result.current.navigate(DEPLOYMENTS_PATH));
    expect(sdk.page).toHaveBeenCalledTimes(33);
  });

  it('should discard pending telemetry after unmounting while the SDK loads', async () => {
    let resolveLoad: () => void = () => undefined;
    const loaded = new Promise<void>((resolve) => {
      resolveLoad = resolve;
    });
    const userID = 'ab'.repeat(32);
    mockBootstrap({ namespace: 'opendatahub', userID }, getKey);
    const sdk = installSegment(loaded);
    const { result, unmount } = renderHook(useTracking, { wrapper: RhaiiAppProvider });

    await waitFor(() => expect(mockInitSegment).toHaveBeenCalledTimes(1));
    result.current.track('Model Serving Deploy Wizard Started', {});
    unmount();
    await act(async () => resolveLoad());

    expect(sdk.identify).not.toHaveBeenCalled();
    expect(sdk.page).not.toHaveBeenCalled();
    expect(sdk.track).not.toHaveBeenCalled();
  });

  it.each([
    ['disabled', () => Promise.resolve(segmentResponse({ enabled: false }))],
    ['failed', () => Promise.reject(new Error('fetch failed'))],
  ])('should discard queued telemetry when the key request is %s', async (_case, getSegment) => {
    let finishRequest: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      finishRequest = resolve;
    });
    mockBootstrap(undefined, async () => {
      await pending;
      return getSegment();
    });
    const sdk = installSegment();
    const { result } = renderHook(useTracking, { wrapper: RhaiiAppProvider });
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/segment-key', expect.anything()));

    const trackDuringStartup = result.current.track;
    trackDuringStartup('Model Serving Deploy Wizard Started', {});
    await act(async () => finishRequest());
    trackDuringStartup('Model Deployed', {});
    expect(mockInitSegment).not.toHaveBeenCalled();
    expect(sdk.page).not.toHaveBeenCalled();
    expect(sdk.track).not.toHaveBeenCalled();
  });

  it('should keep deployment tracking usable when SDK setup fails', async () => {
    mockBootstrap(undefined, async () =>
      segmentResponse({ enabled: true, segmentKey: 'browser-write-key' }),
    );
    mockInitSegment.mockRejectedValue(new Error('SDK initialization failed'));
    const { result } = renderHook(useTracking, { wrapper: RhaiiAppProvider });
    await waitFor(() => expect(mockInitSegment).toHaveBeenCalledTimes(1));
    expect(result.current.track('Model Deleted', {})).toBeUndefined();
  });

  it('should send sanitized payloads and current traits through the real Segment SDK', async () => {
    const actualAnalytics = jest.requireActual<typeof import('@odh-dashboard/analytics')>(
      '@odh-dashboard/analytics',
    );
    mockInitSegment.mockImplementation(actualAnalytics.initSegment);
    const userID = 'ab'.repeat(32);
    const originalURL = window.location.href;
    const originalTitle = document.title;
    window.history.replaceState(
      null,
      '',
      `${DEPLOYMENTS_PATH}/internal/synthetic-project?ajs_uid=synthetic-user&ajs_event=synthetic-event&utm_source=synthetic-query`,
    );
    document.title = 'Synthetic private title';
    jest.spyOn(document, 'referrer', 'get').mockReturnValue('https://synthetic-referrer.example');

    try {
      for (const clusterID of ['old-cluster', 'new-cluster', undefined]) {
        mockBootstrap({ namespace: 'opendatahub', userID, clusterID }, getKey);
        const bootstrapFetch = globalThis.fetch;
        const events: unknown[] = [];
        globalThis.fetch = jest.fn(async (url, options) => {
          if (
            url ===
            'https://console.redhat.com/connections/cdn/v1/projects/browser-write-key/settings'
          ) {
            return segmentResponse({
              integrations: { 'Segment.io': { apiKey: 'browser-write-key', retryQueue: false } },
            });
          }
          if (/^https:\/\/console\.redhat\.com\/connections\/api\/v1\/[ipt]$/.test(String(url))) {
            events.push(JSON.parse(String(options?.body)));
            return segmentResponse({});
          }
          return bootstrapFetch(url, options);
        });

        const { result, unmount } = renderHook(useTracking, { wrapper: RhaiiAppProvider });
        await waitFor(() => expect(events).toHaveLength(2));
        result.current.track('Model Deleted', { outcome: 'submit' });
        await waitFor(() => expect(events).toHaveLength(3));
        unmount();

        const expectedCluster = clusterID ? { clusterID } : {};
        const [identify, page, track] = events;
        expect(identify).toMatchObject({
          type: 'identify',
          userId: userID,
          context: { page: dashboardPage },
        });
        expect(identify).toHaveProperty('traits', { isAdmin: false, ...expectedCluster });
        expect(page).toMatchObject({
          type: 'page',
          userId: userID,
          properties: { ...deploymentsPage, ...expectedCluster },
          context: { page: deploymentsPage },
        });
        expect(track).toMatchObject({
          type: 'track',
          event: 'Model Deleted',
          userId: userID,
          properties: { outcome: 'submit', ...expectedCluster },
          context: { page: deploymentsPage },
        });
        if (clusterID === undefined) {
          expect(page).not.toHaveProperty('properties.clusterID');
          expect(track).not.toHaveProperty('properties.clusterID');
        }
        const payloads = JSON.stringify(events);
        expect(payloads).not.toMatch(/synthetic-|Synthetic private title/);
        expect(payloads).not.toContain(window.location.hostname);
      }
    } finally {
      window.history.replaceState(null, '', originalURL);
      document.title = originalTitle;
      window.localStorage.clear();
      document.cookie.split(';').forEach((cookie) => {
        document.cookie = `${cookie.split('=')[0].trim()}=; Max-Age=0; path=/`;
      });
    }
  });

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
