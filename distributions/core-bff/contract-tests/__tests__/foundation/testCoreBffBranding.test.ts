/**
 * @jest-environment node
 */
import {
  apiClient,
  apiSchema,
  expectError,
  expectSuccess,
  unauthenticatedClient,
} from '../helpers';

type BrandConfig = {
  version: string;
  status: { state: string; message: string };
  page?: { appName?: string; logoLight?: string; logoDark?: string; favicon?: string };
};

// Both mock runs start core-bff with --branding-ui and seed a brand ConfigMap, so a brand is live.
describe('Core BFF Branding', () => {
  it('should return the brand this core-bff serves', async () => {
    const result = await apiClient.get('/api/v1/branding/config');
    expect(result).toMatchContract(apiSchema, {
      ref: '#/components/schemas/BrandConfig',
      status: 200,
    });
    const { response } = expectSuccess(result);
    const body = response.data as BrandConfig;
    expect(body.status.state).toBe('Live');
    expect(body.version).not.toBe('');
    expect(body.page?.logoLight).toMatch(/branding\/logo-light\.png\?v=[0-9a-f]{16}$/);
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.headers.etag).toBeUndefined();
  });

  it('should require a token for the brand config', async () => {
    expectError(await unauthenticatedClient.get('/api/v1/branding/config'), 401);
  });

  it('should return 404 for a path under the brand config', async () => {
    expectError(await apiClient.get('/api/v1/branding/config/x'), 404);
  });

  it('should serve a brand file without a token', async () => {
    const result = await unauthenticatedClient.get('/branding/favicon.png');
    const { response } = expectSuccess(result);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy']).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    );
    expect(response.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(response.headers['cache-control']).toContain('no-store');
  });

  it('should cache a brand file under its hashed URL', async () => {
    const config = expectSuccess(await apiClient.get('/api/v1/branding/config')).response
      .data as BrandConfig;
    const favicon = config.page?.favicon ?? '';
    const v = favicon.slice(favicon.indexOf('?v=') + 3);
    const { response } = expectSuccess(
      await unauthenticatedClient.get('/branding/favicon.png', { params: { v } }),
    );
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('should return 404 for a file the brand does not have', async () => {
    const error = expectError(await unauthenticatedClient.get('/branding/favicon.ico'), 404);
    expect(error.headers?.['cache-control']).toContain('no-store');
  });

  it('should refuse other methods on brand files', async () => {
    const error = expectError(await apiClient.post('/branding/favicon.png', {}), 405);
    expect(error.headers?.allow).toBe('GET, HEAD');
  });
});
