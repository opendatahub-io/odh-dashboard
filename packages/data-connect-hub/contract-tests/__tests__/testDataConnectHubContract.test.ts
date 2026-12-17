/**
 * @jest-environment node
 */
import { ContractApiClient, loadOpenAPISchema } from '@odh-dashboard/contract-tests';

const connectionId = '550e8400-e29b-41d4-a716-446655440001';
const unknownResourceId = '550e8400-e29b-41d4-a716-446655440099';
const postgresqlConnectionTypeId = '550e8400-e29b-41d4-a716-446655440003';

describe('Data Connect Hub BFF Contract Tests', () => {
  const baseUrl = process.env.CONTRACT_MOCK_BFF_URL || 'http://localhost:8080';
  const apiClient = new ContractApiClient({
    baseUrl,
    defaultHeaders: {
      Authorization: 'Bearer FAKE_CLUSTER_ADMIN_TOKEN',
    },
  });

  const bffSchema = loadOpenAPISchema('api/openapi/data-connect-hub.yaml');

  describe('Health Check Endpoint', () => {
    it('should return health status', async () => {
      const result = await apiClient.get('/healthcheck');
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/HealthCheckResponse/content/application~1json/schema',
        status: 200,
      });
    });
  });

  describe('Backend Health Endpoint', () => {
    it('should verify that the upstream backend is available', async () => {
      const result = await apiClient.get('/healthcheck/backend');
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/schemas/NoContent',
        status: 204,
      });
    });
  });

  describe('User Endpoint', () => {
    it('should retrieve current user information', async () => {
      const result = await apiClient.get('/api/v1/user');
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/ConfigResponse/content/application~1json/schema',
        status: 200,
      });
    });
  });

  describe('Namespaces Endpoint', () => {
    it('should successfully retrieve namespaces', async () => {
      const result = await apiClient.get('/api/v1/namespaces');
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/NamespacesResponse/content/application~1json/schema',
        status: 200,
      });
    });
  });

  describe('Namespace Access Endpoint', () => {
    it('should return namespaces matching the requested access checks', async () => {
      const result = await apiClient.post('/api/v1/namespaces/access', {
        checks: [
          { verb: 'create', group: 'dataconnecthub.opendatahub.io', resource: 'data-connections' },
          {
            verb: 'get',
            group: 'dataconnecthub.opendatahub.io',
            resource: 'data-connection-types',
          },
        ],
      });
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/NamespacesWithAccessResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        const body = result.response.data as { metadata?: { failedChecks?: unknown } };
        expect(Array.isArray(body.metadata?.failedChecks)).toBe(true);
      }
    });

    it('should accept the empty core API group for checks', async () => {
      const result = await apiClient.post('/api/v1/namespaces/access', {
        checks: [{ verb: 'get', group: '', resource: 'secrets' }],
      });
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/NamespacesWithAccessResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
    });

    it('should reject an empty access check list', async () => {
      const result = await apiClient.post('/api/v1/namespaces/access', { checks: [] });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect({ status: result.error.status, data: result.error.data }).toMatchContract(
          bffSchema,
          {
            ref: '#/components/responses/BadRequest/content/application~1json/schema',
            status: 400,
          },
        );
      }
    });
  });

  describe('Connections Endpoint', () => {
    it('should retrieve connections for a project', async () => {
      const result = await apiClient.get('/api/v1/connections?namespace=default');
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/ConnectionsResponse/content/application~1json/schema',
        status: 200,
      });
    });

    it('should resolve connection types when listing connections', async () => {
      const result = await apiClient.get(
        '/api/v1/connections?namespace=default&resolve_connection_types=true',
      );
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/ConnectionsResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.data).toHaveProperty(
          'data.0.resource.data_connection_type.resource.provider',
          'postgres',
        );
        expect(result.response.data).toHaveProperty(
          'data.1.resource.data_connection_type.resource.provider',
          's3',
        );
      }
    });

    it('should create a connection for a project', async () => {
      const result = await apiClient.post('/api/v1/connections?namespace=default', {
        name: 'warehouse',
        description: 'Sales data warehouse',
        // eslint-disable-next-line camelcase
        data_connection_type_id: postgresqlConnectionTypeId,
        format: 'tabular',
        credentials: {
          secret: 'warehouse',
          properties: { URI: 'postgres://example' },
        },
        properties: {},
      });
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/ConnectionResponse/content/application~1json/schema',
        status: 201,
      });
    });

    it('should accept a null description when creating a connection', async () => {
      const result = await apiClient.post('/api/v1/connections?namespace=default', {
        name: 'warehouse-null-description',
        description: null,
        // eslint-disable-next-line camelcase
        data_connection_type_id: postgresqlConnectionTypeId,
        format: 'tabular',
        credentials: {
          secret: 'warehouse-null-description',
          properties: { URI: 'postgres://example' },
        },
        properties: {},
      });
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/ConnectionResponse/content/application~1json/schema',
        status: 201,
      });
    });

    it('should check connection name availability for a project', async () => {
      const result = await apiClient.get(
        '/api/v1/connection-name-availability?namespace=default&name=warehouse',
      );
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/ConnectionNameAvailabilityResponse/content/application~1json/schema',
        status: 200,
      });
    });
  });

  describe('Connection Endpoint', () => {
    it('should retrieve a connection for a project', async () => {
      const result = await apiClient.get(`/api/v1/connections/${connectionId}?namespace=default`);
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/ConnectionResponse/content/application~1json/schema',
        status: 200,
      });
    });

    it('should resolve the type when retrieving a connection', async () => {
      const result = await apiClient.get(
        `/api/v1/connections/${connectionId}?namespace=default&resolve_connection_types=true`,
      );
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/ConnectionResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.data).toHaveProperty(
          'data.resource.data_connection_type.resource.provider',
          'postgres',
        );
      }
    });

    it('should update a connection for a project', async () => {
      const result = await apiClient.patch(
        `/api/v1/connections/${connectionId}?namespace=default`,
        {
          name: 'warehouse-renamed',
          description: 'Updated description',
          properties: { region: 'us-east-2' },
          credentials: { URI: 'postgres://example-updated' },
        },
      );
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/ConnectionResponse/content/application~1json/schema',
        status: 200,
      });
    });

    it('should return bad request for an empty connection update', async () => {
      const result = await apiClient.patch(
        `/api/v1/connections/${connectionId}?namespace=default`,
        {},
      );
      expect(result.success).toBe(false);
      if (!result.success) {
        expect({ status: result.error.status, data: result.error.data }).toMatchContract(
          bffSchema,
          {
            ref: '#/components/responses/BadRequest/content/application~1json/schema',
            status: 400,
          },
        );
      }
    });

    it('should reject an update that only sets an immutable field', async () => {
      const result = await apiClient.patch(
        `/api/v1/connections/${connectionId}?namespace=default`,
        // eslint-disable-next-line camelcase
        { data_connection_type_id: '550e8400-e29b-41d4-a716-446655440003' },
      );
      expect(result.success).toBe(false);
      if (!result.success) {
        expect({ status: result.error.status, data: result.error.data }).toMatchContract(
          bffSchema,
          {
            ref: '#/components/responses/BadRequest/content/application~1json/schema',
            status: 400,
          },
        );
      }
    });

    it('should reject an update that includes an unknown field with a valid one', async () => {
      const result = await apiClient.patch(
        `/api/v1/connections/${connectionId}?namespace=default`,
        { name: 'warehouse-renamed', unknownField: 'value' },
      );
      expect(result.success).toBe(false);
      if (!result.success) {
        expect({ status: result.error.status, data: result.error.data }).toMatchContract(
          bffSchema,
          {
            ref: '#/components/responses/BadRequest/content/application~1json/schema',
            status: 400,
          },
        );
      }
    });

    it('should return not found for an unknown connection', async () => {
      const result = await apiClient.get(
        `/api/v1/connections/${unknownResourceId}?namespace=default`,
      );
      expect(result.success).toBe(false);
      if (!result.success) {
        expect({ status: result.error.status, data: result.error.data }).toMatchContract(
          bffSchema,
          {
            ref: '#/components/responses/NotFound/content/application~1json/schema',
            status: 404,
          },
        );
      }
    });
  });

  describe('Connection Assets Endpoint', () => {
    it('should return an empty asset list when Data Registry is not configured', async () => {
      const result = await apiClient.get(`/api/v1/connections/${connectionId}/assets`, {
        params: { namespace: 'test-project' },
      });
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/ConnectedAssetsResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect((result.response.data as { data: unknown[] }).data).toEqual([]);
      }
    });

    it('should require a namespace', async () => {
      const result = await apiClient.get(`/api/v1/connections/${connectionId}/assets`);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.status).toBe(400);
      }
    });
  });

  describe('Connection Credentials Endpoint', () => {
    it('should retrieve credentials for a connection', async () => {
      const result = await apiClient.get(
        `/api/v1/connections/${connectionId}/credentials?namespace=default`,
      );
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/ConnectionCredentialsResponse/content/application~1json/schema',
        status: 200,
      });
    });

    it('should return not found for an unknown connection', async () => {
      const result = await apiClient.get(
        `/api/v1/connections/${unknownResourceId}/credentials?namespace=default`,
      );
      expect(result.success).toBe(false);
      if (!result.success) {
        expect({ status: result.error.status, data: result.error.data }).toMatchContract(
          bffSchema,
          {
            ref: '#/components/responses/NotFound/content/application~1json/schema',
            status: 404,
          },
        );
      }
    });
  });

  describe('Test Credentials Endpoint', () => {
    it('should verify credentials for a connection type', async () => {
      const result = await apiClient.post('/api/v1/test/credentials?namespace=default', {
        // eslint-disable-next-line camelcase
        data_connection_type_id: postgresqlConnectionTypeId,
        credentials: { URI: 'postgres://example' },
      });
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/schemas/NoContent',
        status: 204,
      });
    });
  });

  describe('Connection Types Endpoint', () => {
    it('should retrieve connection types for a project', async () => {
      const result = await apiClient.get('/api/v1/connection-types?namespace=default');
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/ConnectionTypesResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.data).toHaveProperty('data.0.resource.tags', [
          'domain: database',
          'engine: postgresql',
          'access: sql',
        ]);
        expect(result.response.data).toHaveProperty('data.2.resource.provider', 'oci');
        expect(result.response.data).toHaveProperty(
          'data.2.resource.credentials_fields.0.multiple',
          true,
        );
      }
    });
  });

  describe('Connection Type Endpoint', () => {
    it('should retrieve a connection type for a project', async () => {
      const result = await apiClient.get(
        `/api/v1/connection-types/${postgresqlConnectionTypeId}?namespace=default`,
      );
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/responses/ConnectionTypeResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.data).toHaveProperty('data.resource.tags', [
          'domain: database',
          'engine: postgresql',
          'access: sql',
        ]);
        expect(result.response.data).toHaveProperty(
          'data.resource.credentials_fields.0.sensitive',
          true,
        );
      }
    });

    it('should return not found for an unknown connection type', async () => {
      const result = await apiClient.get(
        `/api/v1/connection-types/${unknownResourceId}?namespace=default`,
      );
      expect(result.success).toBe(false);
      if (!result.success) {
        expect({ status: result.error.status, data: result.error.data }).toMatchContract(
          bffSchema,
          {
            ref: '#/components/responses/NotFound/content/application~1json/schema',
            status: 404,
          },
        );
      }
    });

    it('should return bad request when namespace is missing', async () => {
      const result = await apiClient.get(`/api/v1/connection-types/${postgresqlConnectionTypeId}`);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect({ status: result.error.status, data: result.error.data }).toMatchContract(
          bffSchema,
          {
            ref: '#/components/responses/BadRequest/content/application~1json/schema',
            status: 400,
          },
        );
      }
    });
  });

  describe('Connection Readiness Endpoint', () => {
    it('should verify a connection', async () => {
      const result = await apiClient.post(
        `/api/v1/connections/${connectionId}/readiness?namespace=default`,
        {},
      );
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/schemas/NoContent',
        status: 204,
      });
    });
  });

  describe('Delete Connection Endpoint', () => {
    it('should delete a connection', async () => {
      const result = await apiClient.delete(
        `/api/v1/connections/${connectionId}?namespace=default`,
      );
      expect(result).toMatchContract(bffSchema, {
        ref: '#/components/schemas/NoContent',
        status: 204,
      });
    });
  });
});
