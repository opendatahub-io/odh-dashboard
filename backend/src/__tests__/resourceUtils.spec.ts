import {
  getAIHub,
  isRHOAI,
  clusterExtensionToSubscriptionStatus,
  getCSVForApp,
  selectOperatorSubscriptionStatus,
  fetchApplications,
  initializeWatchedResources,
} from '../utils/resourceUtils';
import * as resourceUtils from '../utils/resourceUtils';
import { ResourceWatcher } from '../utils/resourceWatcher';
import {
  OdhPlatformType,
  DataScienceClusterKindStatus,
  ClusterExtensionKind,
  OdhApplication,
  SubscriptionStatusData,
  KubeFastifyInstance,
} from '../types';

describe('resourceUtils', () => {
  describe('isRHOAI', () => {
    const mockFastify = { log: { error: jest.fn() } } as any;
    const mockStatus = (name: string): DataScienceClusterKindStatus => ({
      conditions: [
        {
          type: 'Ready',
          status: 'True',
        },
      ],
      components: {},
      phase: 'Running',
      release: {
        name,
      },
    });

    it('returns true for Self-managed RHOAI', () => {
      jest
        .spyOn(resourceUtils, 'getClusterStatus')
        .mockReturnValue(mockStatus(OdhPlatformType.SELF_MANAGED_RHOAI));
      expect(isRHOAI(mockFastify)).toBe(true);
    });

    it('returns true for Managed RHOAI', () => {
      jest
        .spyOn(resourceUtils, 'getClusterStatus')
        .mockReturnValue(mockStatus(OdhPlatformType.MANAGED_RHOAI));
      expect(isRHOAI(mockFastify)).toBe(true);
    });

    it('returns false for Opendatahub', () => {
      jest
        .spyOn(resourceUtils, 'getClusterStatus')
        .mockReturnValue(mockStatus(OdhPlatformType.OPEN_DATA_HUB));
      expect(isRHOAI(mockFastify)).toBe(false);
    });

    it('returns false when error', () => {
      const errorMessage = 'Tried to use DSC before ResourceWatcher could successfully fetch it';
      jest.spyOn(resourceUtils, 'getClusterStatus').mockImplementation((fastify) => {
        fastify.log.error(errorMessage);
        return undefined;
      });
      expect(isRHOAI(mockFastify)).toBe(false);
      expect(mockFastify.log.error).toHaveBeenCalledWith(errorMessage);
    });
  });

  describe('clusterExtensionToSubscriptionStatus', () => {
    const makeClusterExtension = (
      overrides: Partial<ClusterExtensionKind> = {},
    ): ClusterExtensionKind =>
      ({
        apiVersion: 'olm.operatorframework.io/v1',
        kind: 'ClusterExtension',
        metadata: { name: 'rhods' },
        spec: {
          namespace: 'redhat-ods-operator',
          source: {
            sourceType: 'Catalog',
            catalog: { packageName: 'rhods-operator', channels: ['stable', 'alpha'] },
          },
        },
        status: {
          install: { bundle: { name: 'rhods-operator.v2.19.0', version: '2.19.0' } },
          conditions: [
            {
              type: 'Installed',
              status: 'True',
              reason: 'Succeeded',
              lastTransitionTime: '2026-10-06T00:00:00Z',
            },
          ],
        },
        ...overrides,
      } as ClusterExtensionKind);

    it('should map a successfully installed ClusterExtension to subscription status data', () => {
      expect(clusterExtensionToSubscriptionStatus(makeClusterExtension())).toEqual({
        channel: 'stable',
        installedCSV: 'rhods-operator.v2.19.0',
        packageName: 'rhods-operator',
        installPlanRefNamespace: 'redhat-ods-operator',
        lastUpdated: '2026-10-06T00:00:00Z',
        source: 'OLMv1',
        installed: true,
      });
    });

    it('should mark installed false when the Installed condition is not Succeeded', () => {
      const ce = makeClusterExtension({
        status: {
          conditions: [{ type: 'Installed', status: 'False', reason: 'Failed' }],
        },
      });
      expect(clusterExtensionToSubscriptionStatus(ce)).toEqual(
        expect.objectContaining({ source: 'OLMv1', installed: false, installedCSV: undefined }),
      );
    });

    it('should handle a ClusterExtension with no status yet', () => {
      const ce = makeClusterExtension({ status: undefined });
      expect(clusterExtensionToSubscriptionStatus(ce)).toEqual({
        channel: 'stable',
        installedCSV: undefined,
        packageName: 'rhods-operator',
        installPlanRefNamespace: 'redhat-ods-operator',
        lastUpdated: undefined,
        source: 'OLMv1',
        installed: false,
      });
    });
  });

  describe('selectOperatorSubscriptionStatus', () => {
    it('should match an installed OLM v1 operator by package name when the bundle name differs', () => {
      const v1: SubscriptionStatusData = {
        installedCSV: 'some-renamed-bundle.v3.6.0',
        packageName: 'rhods-operator',
        installPlanRefNamespace: 'redhat-ods-operator',
        source: 'OLMv1',
        installed: true,
      };
      expect(selectOperatorSubscriptionStatus([v1], 'rhods-operator')).toBe(v1);
    });

    it('should fall back to the OLM v0 bundle-name match', () => {
      const v0: SubscriptionStatusData = {
        installedCSV: 'rhods-operator.3.6.0',
        installPlanRefNamespace: 'redhat-ods-operator',
        source: 'OLMv0',
      };
      expect(selectOperatorSubscriptionStatus([v0], 'rhods-operator')).toBe(v0);
    });

    it('should prefer an installed OLM v1 operator over a stale OLM v0 entry', () => {
      const v0: SubscriptionStatusData = {
        installedCSV: 'rhods-operator.3.5.0',
        installPlanRefNamespace: 'redhat-ods-operator',
        source: 'OLMv0',
      };
      const v1: SubscriptionStatusData = {
        installedCSV: 'some-renamed-bundle.v3.6.0',
        packageName: 'rhods-operator',
        installPlanRefNamespace: 'redhat-ods-operator',
        source: 'OLMv1',
        installed: true,
      };
      expect(selectOperatorSubscriptionStatus([v0, v1], 'rhods-operator')).toBe(v1);
    });

    it('should return undefined when no entry matches', () => {
      const other: SubscriptionStatusData = {
        installedCSV: 'some-other-operator.v1',
        source: 'OLMv0',
      };
      expect(selectOperatorSubscriptionStatus([other], 'rhods-operator')).toBeUndefined();
    });
  });

  describe('getCSVForApp', () => {
    const appDef = { spec: { csvName: 'rhods-operator' } } as OdhApplication;
    const getNamespacedCustomObject = jest.fn();
    const mockFastify = {
      kube: { customObjectsApi: { getNamespacedCustomObject } },
    } as any;

    const mockSubscriptions = (subs: SubscriptionStatusData[]) =>
      jest.spyOn(resourceUtils, 'getSubscriptions').mockReturnValue(subs);

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('should resolve undefined when the app has no csvName', async () => {
      mockSubscriptions([]);
      await expect(
        getCSVForApp(mockFastify, { spec: {} } as OdhApplication),
      ).resolves.toBeUndefined();
      expect(getNamespacedCustomObject).not.toHaveBeenCalled();
    });

    it('should return a synthesized CSV for an installed OLM v1 ClusterExtension without reading a CSV', async () => {
      mockSubscriptions([
        {
          installedCSV: 'rhods-operator.v2.19.0',
          installPlanRefNamespace: 'redhat-ods-operator',
          source: 'OLMv1',
          installed: true,
        },
      ]);
      await expect(getCSVForApp(mockFastify, appDef)).resolves.toEqual({
        metadata: { name: 'rhods-operator.v2.19.0', namespace: 'redhat-ods-operator' },
      });
      expect(getNamespacedCustomObject).not.toHaveBeenCalled();
    });

    it('should match an installed OLM v1 extension by package name when the bundle name differs', async () => {
      mockSubscriptions([
        {
          installedCSV: 'some-unrelated-bundle.v1.0.0',
          packageName: 'rhods-operator',
          installPlanRefNamespace: 'redhat-ods-operator',
          source: 'OLMv1',
          installed: true,
        },
      ]);
      await expect(getCSVForApp(mockFastify, appDef)).resolves.toEqual({
        metadata: { name: 'some-unrelated-bundle.v1.0.0', namespace: 'redhat-ods-operator' },
      });
      expect(getNamespacedCustomObject).not.toHaveBeenCalled();
    });

    it('should prefer an installed OLM v1 extension over a stale OLM v0 entry', async () => {
      mockSubscriptions([
        // Stale OLM v0 entry first in the merged list (no backing CSV).
        {
          installedCSV: 'rhods-operator.v2.18.0',
          installPlanRefNamespace: 'redhat-ods-operator',
          source: 'OLMv0',
        },
        {
          installedCSV: 'rhods-operator.v2.19.0',
          packageName: 'rhods-operator',
          installPlanRefNamespace: 'redhat-ods-operator',
          source: 'OLMv1',
          installed: true,
        },
      ]);
      await expect(getCSVForApp(mockFastify, appDef)).resolves.toEqual({
        metadata: { name: 'rhods-operator.v2.19.0', namespace: 'redhat-ods-operator' },
      });
      expect(getNamespacedCustomObject).not.toHaveBeenCalled();
    });

    it('should resolve undefined for an OLM v1 ClusterExtension that is not installed', async () => {
      mockSubscriptions([
        {
          installedCSV: 'rhods-operator.v2.19.0',
          installPlanRefNamespace: 'redhat-ods-operator',
          source: 'OLMv1',
          installed: false,
        },
      ]);
      await expect(getCSVForApp(mockFastify, appDef)).resolves.toBeUndefined();
      expect(getNamespacedCustomObject).not.toHaveBeenCalled();
    });

    it('should read the ClusterServiceVersion for an OLM v0 subscription', async () => {
      mockSubscriptions([
        {
          installedCSV: 'rhods-operator.v2.19.0',
          installPlanRefNamespace: 'redhat-ods-operator',
          source: 'OLMv0',
        },
      ]);
      getNamespacedCustomObject.mockResolvedValue({
        body: { metadata: { name: 'rhods-operator.v2.19.0' }, status: { phase: 'Succeeded' } },
      });
      await expect(getCSVForApp(mockFastify, appDef)).resolves.toEqual(
        expect.objectContaining({ status: { phase: 'Succeeded' } }),
      );
      expect(getNamespacedCustomObject).toHaveBeenCalledWith(
        'operators.coreos.com',
        'v1alpha1',
        'redhat-ods-operator',
        'clusterserviceversions',
        'rhods-operator.v2.19.0',
      );
    });
  });

  describe('getAIHub', () => {
    const mockFastify = { log: { debug: jest.fn() } } as unknown as KubeFastifyInstance;

    it('returns undefined and logs at debug level when no AIHub CR is available', () => {
      expect(getAIHub(mockFastify)).toBeUndefined();
      expect(mockFastify.log.debug).toHaveBeenCalledWith(
        'Tried to use AIHub before ResourceWatcher could successfully fetch it',
      );
    });
  });

  /**
   * @kubernetes/client-node 0.22 inserted `allowWatchBookmarks` between `pretty` and `_continue`
   * in the list signatures. These cases pin the continue token and page limit to their positional
   * slots so a future signature shift cannot silently send them as the wrong parameter.
   *
   * listNamespacedCustomObject(group, version, namespace, plural, pretty, allowWatchBookmarks,
   *   _continue, fieldSelector, labelSelector, limit, ...)
   * listClusterCustomObject(group, version, plural, pretty, allowWatchBookmarks,
   *   _continue, fieldSelector, labelSelector, limit, ...)
   */
  describe('list pagination arguments', () => {
    const listNamespacedCustomObject = jest.fn();
    const listClusterCustomObject = jest.fn();
    const mockFastify = {
      kube: {
        namespace: 'opendatahub',
        customObjectsApi: { listNamespacedCustomObject, listClusterCustomObject },
        coreV1Api: { readNamespacedConfigMap: jest.fn().mockResolvedValue({ body: { data: {} } }) },
      },
      log: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
    } as unknown as KubeFastifyInstance;

    const subscription = (name: string) => ({
      spec: { channel: 'stable' },
      status: { installedCSV: name },
    });
    const clusterExtension = (name: string) => ({
      metadata: { name },
      spec: { namespace: 'ns', source: { catalog: { packageName: name } } },
      status: { install: { bundle: { name } } },
    });

    /** The fetchers are private; capture them as ResourceWatcher getters without timers. */
    const getWatcherGetter = <T>(name: string) => {
      const getters: ((fastify: KubeFastifyInstance) => Promise<T[]>)[] = [];
      const watcherSpy = jest
        .spyOn(ResourceWatcher.prototype, 'startWatching')
        .mockImplementation(function captureGetter(this: { getter: never }) {
          getters.push(this.getter);
        });
      try {
        initializeWatchedResources(mockFastify);
      } finally {
        watcherSpy.mockRestore();
      }
      const getter = getters.find((g) => g.name === name);
      if (!getter) {
        throw new Error(`${name} getter was not registered`);
      }
      return getter;
    };
    const getFetchSubscriptions = () =>
      getWatcherGetter<SubscriptionStatusData>('fetchSubscriptions');

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('should pass the continue token and limit in their slots across two pages', async () => {
      listNamespacedCustomObject
        .mockResolvedValueOnce({
          body: {
            items: [subscription('op-a.v1')],
            metadata: { continue: 'v0-page-2', remainingItemCount: 1 },
          },
        })
        .mockResolvedValueOnce({
          body: { items: [subscription('op-b.v1')], metadata: {} },
        });
      listClusterCustomObject
        .mockResolvedValueOnce({
          body: {
            items: [clusterExtension('op-c.v1')],
            metadata: { continue: 'v1-page-2', remainingItemCount: 1 },
          },
        })
        .mockResolvedValueOnce({
          body: { items: [clusterExtension('op-d.v1')], metadata: {} },
        });

      const result = await getFetchSubscriptions()(mockFastify);

      expect(result.map((s) => s.installedCSV)).toEqual([
        'op-a.v1',
        'op-b.v1',
        'op-c.v1',
        'op-d.v1',
      ]);

      const namespacedArgs = (token: string | undefined) => [
        'operators.coreos.com',
        'v1alpha1',
        '',
        'subscriptions',
        undefined, // pretty
        undefined, // allowWatchBookmarks
        token, // _continue
        undefined, // fieldSelector
        undefined, // labelSelector
        250, // limit
      ];
      expect(listNamespacedCustomObject).toHaveBeenCalledTimes(2);
      expect(listNamespacedCustomObject).toHaveBeenNthCalledWith(1, ...namespacedArgs(undefined));
      expect(listNamespacedCustomObject).toHaveBeenNthCalledWith(2, ...namespacedArgs('v0-page-2'));

      const clusterArgs = (token: string | undefined) => [
        'olm.operatorframework.io',
        'v1',
        'clusterextensions',
        undefined, // pretty
        undefined, // allowWatchBookmarks
        token, // _continue
        undefined, // fieldSelector
        undefined, // labelSelector
        250, // limit
      ];
      expect(listClusterCustomObject).toHaveBeenCalledTimes(2);
      expect(listClusterCustomObject).toHaveBeenNthCalledWith(1, ...clusterArgs(undefined));
      expect(listClusterCustomObject).toHaveBeenNthCalledWith(2, ...clusterArgs('v1-page-2'));
    });

    /**
     * These fetchers read the next-page token from `metadata._continue`; the mocked pages mirror
     * that so the second request carries the token from the first.
     */
    it.each([
      {
        kind: 'OdhApplications',
        group: 'dashboard.opendatahub.io',
        plural: 'odhapplications',
        fetch: () => fetchApplications(mockFastify),
      },
      {
        kind: 'OdhQuickStarts',
        group: 'console.openshift.io',
        plural: 'odhquickstarts',
        fetch: () => getWatcherGetter('fetchQuickStarts')(mockFastify),
      },
      {
        kind: 'OdhDocuments',
        group: 'dashboard.opendatahub.io',
        plural: 'odhdocuments',
        fetch: () => getWatcherGetter('fetchDocs')(mockFastify),
      },
    ])(
      'should pass the continue token and limit in their slots across two pages when listing $kind',
      async ({ group, plural, fetch }) => {
        const nextToken = `${plural}-page-2`;
        // Only the first request for this plural returns a next page, so a misplaced token fails
        // the argument assertion below instead of looping forever.
        let pagesServed = 0;
        listNamespacedCustomObject.mockImplementation((...args: unknown[]) => {
          const isFirstPage = args[3] === plural && pagesServed++ === 0;
          return Promise.resolve({
            body: isFirstPage
              ? { items: [], metadata: { _continue: nextToken, remainingItemCount: 1 } }
              : { items: [], metadata: {} },
          });
        });

        await expect(fetch()).resolves.toEqual([]);

        const pageArgs = (token: string | undefined) => [
          group,
          'v1',
          'opendatahub',
          plural,
          undefined, // pretty
          undefined, // allowWatchBookmarks
          token, // _continue
          undefined, // fieldSelector
          undefined, // labelSelector
          250, // limit
        ];
        const calls = listNamespacedCustomObject.mock.calls.filter((call) => call[3] === plural);
        expect(calls).toEqual([pageArgs(undefined), pageArgs(nextToken)]);
      },
    );
  });
});
