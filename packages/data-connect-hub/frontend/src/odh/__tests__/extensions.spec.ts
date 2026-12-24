import { isRouteExtension } from '@odh-dashboard/plugin-core/extension-points';

const TEST_PAGE_PATH = '/data-connect-hub/embedded-test-page';

describe('DCH embedded test page registration', () => {
  const originalEnvironment = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalEnvironment;
  });

  const loadExtensions = (environment: string) => {
    process.env.NODE_ENV = environment;
    let extensions: typeof import('~/odh/extensions').default = [];
    jest.isolateModules(() => {
      extensions =
        jest.requireActual<typeof import('~/odh/extensions')>('~/odh/extensions').default;
    });
    return extensions;
  };

  it('should register the local test page in development', () => {
    expect(window.location.hostname).toBe('localhost');
    const route = loadExtensions('development')
      .filter(isRouteExtension)
      .find((extension) => extension.properties.path === TEST_PAGE_PATH);

    expect(route).toEqual(
      expect.objectContaining({
        flags: { required: ['plugin-data-connect-hub'] },
        properties: expect.objectContaining({ component: expect.any(Function) }),
      }),
    );
  });

  it.each(['production', 'test'])('should omit the test page in %s builds', (environment) => {
    const routes = loadExtensions(environment).filter(isRouteExtension);

    expect(routes.some((extension) => extension.properties.path === TEST_PAGE_PATH)).toBe(false);
    expect(routes.some((extension) => extension.properties.path === '/ai-hub/connections/*')).toBe(
      true,
    );
  });
});
