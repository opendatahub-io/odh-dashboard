/**
 * @jest-environment node
 */
import { apiClient, expectSuccess } from '../helpers';

type BrandPage = {
  appName?: string;
  aboutText?: string;
  logoLight?: string;
  logoDark?: string;
  favicon?: string;
};

// This run starts core-bff with --branding-ui=portal. The portal's route strips /maas-portal before
// a request reaches core-bff, so the test strips it too.
const portalPrefix = '/maas-portal';

describe('Core BFF Branding - portal brand', () => {
  it('should return the portal values with portal file URLs', async () => {
    const { response } = expectSuccess(await apiClient.get('/api/v1/branding/config'));
    const { page } = response.data as { page: BrandPage };
    expect(page.appName).toBe('Acme Model Portal');
    expect(page.aboutText).toBeUndefined();
    expect(page.logoLight).toMatch(/^\/maas-portal\/branding\/logo-light\.png\?v=[0-9a-f]{16}$/);
    expect(page.favicon).toMatch(/^\/maas-portal\/branding\/favicon\.png\?v=[0-9a-f]{16}$/);
  });

  it('should write the portal name as the page title', async () => {
    const { response } = expectSuccess(
      await apiClient.post('/page-branding', '<head><title>Own title</title></head>', {
        headers: { 'Content-Type': 'text/html' },
      }),
    );
    expect(response.data).toContain(
      '<title>Acme Model Portal</title><script id="branding-json" type="application/json">',
    );
  });

  it('should serve each file at the URL the config names, without the portal prefix', async () => {
    const { response } = expectSuccess(await apiClient.get('/api/v1/branding/config'));
    const { page } = response.data as { page: BrandPage };
    for (const url of [page.logoLight, page.favicon]) {
      expect(url?.startsWith(`${portalPrefix}/`)).toBe(true);
      const file = expectSuccess(await apiClient.get((url ?? '').slice(portalPrefix.length)));
      expect(file.response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    }
  });
});
