/**
 * @jest-environment node
 */
import { apiClient, expectError } from '../helpers';

// This run starts core-bff on xKS with --branding-ui=portal, so the settings API does not exist.
describe('Core BFF Branding settings - xKS', () => {
  it('should not offer the settings API', async () => {
    for (const path of ['/api/v1/branding/settings', '/api/v1/branding/settings/files/logoLight']) {
      expectError(await apiClient.get(path), 404);
    }
    const path = '/api/v1/branding/settings';
    expectError(await apiClient.put(path, 'x', { headers: { 'If-Match': '1' } }), 404);
    expectError(await apiClient.delete(path, { headers: { 'If-Match': '1' } }), 404);
  });
});
