import {
  connectionDetailsRoute,
  connectionTypesListingRoute,
  connectionsListingRoute,
  dataRegistryAssetDetailsRoute,
  getListingRouteForParams,
  projectHomeRoute,
} from '~/app/routes';

describe('Data Connect Hub routes', () => {
  describe('getListingRouteForParams', () => {
    it.each([
      {
        name: 'connection details',
        params: { connectionId: 'connection-id' },
        expected: 'connections',
      },
      {
        name: 'connection type details',
        params: { connectionTypeId: 'connection-type-id' },
        expected: 'connection-types',
      },
    ])('should resolve the $name parent listing route', ({ params, expected }) => {
      const listingRoute = getListingRouteForParams(params);

      expect(listingRoute).toBeDefined();
      expect(listingRoute).toBe(`/ai-hub/connections/${expected}`);
    });

    it.each([
      {},
      { connectionId: undefined },
      { connectionTypeId: undefined },
      { tab: 'connections' },
      { connectionId: undefined, connectionTypeId: undefined },
    ])('should return no listing route for non-detail params: %o', (params) => {
      expect(getListingRouteForParams(params)).toBeUndefined();
    });

    it('should resolve the first supported detail parameter without depending on parameter order', () => {
      const listingRoute = getListingRouteForParams({
        unrelated: 'value',
        connectionTypeId: 'type-id',
      });

      expect(listingRoute).toBe('/ai-hub/connections/connection-types');
    });

    it('should ignore an unsupported parameter even when it has a value', () => {
      const listingRoute = getListingRouteForParams({
        runId: 'run-id',
        collectionId: 'collection-id',
      });

      expect(listingRoute).toBeUndefined();
    });
  });

  it('should build encoded Data Registry asset detail routes', () => {
    expect(
      dataRegistryAssetDetailsRoute('my project', {
        asset_type: 'volume',
        collection: 'archive data',
        name: 'source/documents',
      }),
    ).toBe('/ai-hub/data/browse/assets/volume/my%20project/archive%20data/source%2Fdocuments');
  });

  it('should use federated route bases', () => {
    expect(projectHomeRoute('my-namespace')).toBe('/projects/my-namespace');
    expect(connectionDetailsRoute('connection-id', 'my-namespace')).toBe(
      '/ai-hub/connections/connections/connection-id?project=my-namespace',
    );
    expect(connectionsListingRoute()).toBe('/ai-hub/connections/connections');
    expect(connectionTypesListingRoute()).toBe('/ai-hub/connections/connection-types');
    expect(getListingRouteForParams({ connectionId: 'id' })).toBe(connectionsListingRoute());
    expect(getListingRouteForParams({ connectionTypeId: 'id' })).toBe(
      connectionTypesListingRoute(),
    );
  });

  it('should use the standalone route base and omit the project link', () => {
    jest.isolateModules(() => {
      jest.doMock('~/app/utilities/const', () => ({ DEPLOYMENT_MODE: 'standalone' }));
      try {
        const standaloneRoutes = jest.requireActual(
          '~/app/routes',
        ) as typeof import('~/app/routes');
        expect(standaloneRoutes.projectHomeRoute('my-namespace')).toBeUndefined();
        expect(standaloneRoutes.connectionDetailsRoute('connection-id', 'my-namespace')).toBe(
          '/main-view/connections/connection-id?project=my-namespace',
        );
        expect(standaloneRoutes.connectionsListingRoute()).toBe('/main-view/connections');
        expect(standaloneRoutes.connectionTypesListingRoute()).toBe('/main-view/connection-types');
        expect(standaloneRoutes.getListingRouteForParams({ connectionId: 'connection-id' })).toBe(
          '/main-view/connections',
        );
        expect(
          standaloneRoutes.getListingRouteForParams({ connectionTypeId: 'connection-type-id' }),
        ).toBe('/main-view/connection-types');
      } finally {
        jest.dontMock('~/app/utilities/const');
      }
    });
  });
});
