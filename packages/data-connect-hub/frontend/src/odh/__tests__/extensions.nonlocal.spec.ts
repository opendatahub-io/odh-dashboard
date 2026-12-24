/** @jest-environment-options {"url": "https://dashboard.example.com"} */
import { isRouteExtension } from '@odh-dashboard/plugin-core/extension-points';

describe('DCH embedded test page on a non-local hostname', () => {
  it('should omit the test page even in a development build', () => {
    const originalEnvironment = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';

    try {
      jest.isolateModules(() => {
        const extensions =
          jest.requireActual<typeof import('~/odh/extensions')>('~/odh/extensions').default;

        expect(window.location.hostname).toBe('dashboard.example.com');
        expect(
          extensions
            .filter(isRouteExtension)
            .some(
              (extension) => extension.properties.path === '/data-connect-hub/embedded-test-page',
            ),
        ).toBe(false);
      });
    } finally {
      process.env.NODE_ENV = originalEnvironment;
    }
  });
});
