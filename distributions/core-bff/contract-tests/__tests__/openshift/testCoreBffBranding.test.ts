/**
 * @jest-environment node
 */
import { apiClient, expectSuccess } from '../helpers';

type BrandPage = {
  appName: string;
  aboutText?: string;
  logoLight?: string;
  logoDark?: string;
  favicon?: string;
};

// This run starts core-bff with --branding-ui=dashboard.
describe('Core BFF Branding - dashboard brand', () => {
  it('should return the dashboard values with dashboard file URLs', async () => {
    const { response } = expectSuccess(await apiClient.get('/api/v1/branding/config'));
    const { page } = response.data as { page: BrandPage };
    expect(page.appName).toBe('Acme AI Cloud');
    expect(page.aboutText).toBe('Acme AI Cloud is the AI platform for Acme.');
    expect(page.logoLight).toMatch(/^\/branding\/logo-light\.png\?v=[0-9a-f]{16}$/);
    expect(page.logoDark).toBe(page.logoLight);
    expect(page.favicon).toMatch(/^\/branding\/favicon\.png\?v=[0-9a-f]{16}$/);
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
