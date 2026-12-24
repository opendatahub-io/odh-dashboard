/**
 * @jest-environment node
 */
import { ContractApiClient, loadOpenAPISchema } from '@odh-dashboard/contract-tests';

describe('DCH connection asset lookup contract', () => {
  const apiClient = new ContractApiClient({
    baseUrl: process.env.CONTRACT_MOCK_BFF_URL || 'http://localhost:8080',
    defaultHeaders: { Authorization: 'Bearer FAKE_CLUSTER_ADMIN_TOKEN' },
  });
  const schema = loadOpenAPISchema('api/openapi/data-connect-hub.yaml');
  const connectionId = '550e8400-e29b-41d4-a716-446655440001';

  it('should return registered table and volume summaries through the module route', async () => {
    const result = await apiClient.get(
      `/data-connect-hub/api/v1/connections/${connectionId}/assets?namespace=default`,
    );
    expect(result).toMatchContract(schema, {
      ref: '#/components/responses/ConnectionAssetsResponse/content/application~1json/schema',
      status: 200,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.response.data).toHaveProperty('data.assets.0.asset_type', 'volume');
      expect(result.response.data).toHaveProperty('data.assets.1.asset_type', 'table');
    }
  });

  it('should return an explicit empty array when no registered assets match', async () => {
    const result = await apiClient.get(
      '/api/v1/connections/550e8400-e29b-41d4-a716-446655440099/assets?namespace=default',
    );
    expect(result).toMatchContract(schema, {
      ref: '#/components/responses/ConnectionAssetsResponse/content/application~1json/schema',
      status: 200,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.response.data).toHaveProperty('data.assets', []);
    }
  });

  it.each([
    `/api/v1/connections/${connectionId}/assets`,
    `/api/v1/connections/${connectionId}/assets?namespace=INVALID`,
    '/api/v1/connections/not-a-uuid/assets?namespace=default',
  ])('should reject invalid lookup parameters: %s', async (path) => {
    const result = await apiClient.get(path);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect({ status: result.error.status, data: result.error.data }).toMatchContract(schema, {
        ref: '#/components/responses/BadRequest/content/application~1json/schema',
        status: 400,
      });
    }
  });
});
