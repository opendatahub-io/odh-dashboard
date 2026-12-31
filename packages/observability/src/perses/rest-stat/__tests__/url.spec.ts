import { addTimeRangeQuery, buildRestStatRequestUrl } from '../url';

describe('addTimeRangeQuery', () => {
  const timeRange = {
    start: new Date('2026-01-01T00:00:00.000Z'),
    end: new Date('2026-01-31T00:00:00.000Z'),
  };

  it('should add inclusive UTC dates when range is custom', () => {
    expect(addTimeRangeQuery({ range: 'custom' }, timeRange)).toEqual({
      range: 'custom',
      from: '2026-01-01',
      to: '2026-01-30',
    });
  });

  it('should leave other ranges unchanged', () => {
    expect(addTimeRangeQuery({ range: '30d' }, timeRange)).toEqual({ range: '30d' });
  });

  it('should leave queries without a range unchanged', () => {
    expect(addTimeRangeQuery({ limit: '10' }, timeRange)).toEqual({ limit: '10' });
  });
});

describe('buildRestStatRequestUrl', () => {
  const originalAppConfig = window.PERSES_APP_CONFIG;
  const originalAssetsPath = window.PERSES_PLUGIN_ASSETS_PATH;

  beforeEach(() => {
    window.PERSES_APP_CONFIG = undefined;
    window.PERSES_PLUGIN_ASSETS_PATH = undefined;
  });

  afterAll(() => {
    window.PERSES_APP_CONFIG = originalAppConfig;
    window.PERSES_PLUGIN_ASSETS_PATH = originalAssetsPath;
  });

  it('should build a same-origin URL under the Perses API base path', () => {
    const url = new URL(
      buildRestStatRequestUrl({
        path: '/proxy/projects/default/datasources/metering/api/v1/usage',
        query: { range: 'custom', from: '2026-01-01', to: '2026-01-30' },
      }),
      window.location.origin,
    );

    expect(url.origin).toBe(window.location.origin);
    expect(url.pathname).toBe(
      '/perses/api/proxy/projects/default/datasources/metering/api/v1/usage',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      range: 'custom',
      from: '2026-01-01',
      to: '2026-01-30',
    });
  });

  it('should use the configured Perses API base path', () => {
    window.PERSES_APP_CONFIG = { api_prefix: '/custom/perses/api' };

    const url = new URL(
      buildRestStatRequestUrl({ path: '/proxy/example' }),
      window.location.origin,
    );

    expect(url.pathname).toBe('/custom/perses/api/proxy/example');
  });

  it('should reject absolute URLs', () => {
    expect(() => buildRestStatRequestUrl({ path: 'https://example.com/api' })).toThrow(
      'same-origin Perses proxy path',
    );
  });

  it('should reject protocol-relative URLs', () => {
    expect(() => buildRestStatRequestUrl({ path: '//example.com/api' })).toThrow(
      'same-origin Perses proxy path',
    );
  });

  it.each([
    '/proxy/../v1/projects',
    '/proxy/%2e%2e/v1/projects',
    '/proxy/%2E%2E/v1/projects',
    '/proxy/%2e%2e%2fv1/projects',
    '/proxy/%2e\t%2e%2fv1/projects',
    '/proxy/%2e\n%2e%2fv1/projects',
    '/proxy/%2e\r%2e%2fv1/projects',
    '/proxy/%09/projects',
    '/proxy/projects/../../../v1/projects',
  ])('should reject paths that escape the datasource proxy: %s', (path) => {
    expect(() => buildRestStatRequestUrl({ path })).toThrow('RestStatQuery path');
  });

  it.each([
    '/proxy/projects/default/datasources/metering/api/v1/items/discount%25',
    '/proxy/projects/default/datasources/metering/api/v1/items/literal%252e',
  ])('should preserve correctly encoded percent sequences: %s', (path) => {
    const url = new URL(buildRestStatRequestUrl({ path }), window.location.origin);

    expect(url.pathname).toBe(`/perses/api${path}`);
  });
});
