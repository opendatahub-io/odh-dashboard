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

// This run starts core-bff with --branding-ui=dashboard. The mock brand has a portal name and no
// product name.
describe('Core BFF Branding - dashboard brand', () => {
  it('should return the dashboard values with dashboard file URLs', async () => {
    const { response } = expectSuccess(await apiClient.get('/api/v1/branding/config'));
    const { page } = response.data as { page: BrandPage };
    expect(page).not.toHaveProperty('appName');
    expect(page.aboutText).toBe('Acme AI Cloud is the AI platform for Acme.');
    expect(page.logoLight).toMatch(/^\/branding\/logo-light\.png\?v=[0-9a-f]{16}$/);
    expect(page.logoDark).toBe(page.logoLight);
    expect(page.favicon).toMatch(/^\/branding\/favicon\.png\?v=[0-9a-f]{16}$/);
  });

  it('should leave the title of the page when the brand has only a portal name', async () => {
    const { response } = expectSuccess(
      await apiClient.post('/page-branding', '<head><title>Own title</title></head>', {
        headers: { 'Content-Type': 'text/html' },
      }),
    );
    expect(response.data).toContain(
      '<title>Own title</title><script id="branding-json" type="application/json">',
    );
  });

  it('should serve each file at the URL the config names', async () => {
    const { response } = expectSuccess(await apiClient.get('/api/v1/branding/config'));
    const { page } = response.data as { page: BrandPage };
    for (const url of [page.logoLight, page.favicon]) {
      const file = expectSuccess(await apiClient.get(url ?? ''));
      expect(file.response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    }
  });
});
