/**
 * @jest-environment node
 */
import { ContractApiClient, loadOpenAPISchema } from '@odh-dashboard/contract-tests';

describe('AI Safety API Contract Tests', () => {
  const baseUrl = process.env.CONTRACT_MOCK_BFF_URL || 'http://localhost:8080';
  const apiClient = new ContractApiClient({
    baseUrl,
    defaultHeaders: {
      'kubeflow-userid': 'user@example.com',
    },
  });

  const apiSchema = loadOpenAPISchema('api/openapi/ai-safety.yaml');

  describe('Health Check Endpoint', () => {
    it('should return health status', async () => {
      const result = await apiClient.get('/healthcheck');
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.status).toBe(200);
      }
    });
  });

  describe('User Endpoint', () => {
    it('should return the requester identity', async () => {
      const result = await apiClient.get('/api/v1/user');
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/ConfigResponse/content/application~1json/schema',
        status: 200,
      });
    });
  });

  describe('Namespaces Endpoint', () => {
    it('should list available namespaces', async () => {
      const result = await apiClient.get('/api/v1/namespaces');
      expect(result).toMatchContract(apiSchema, {
        ref: '#/paths/~1api~1v1~1namespaces/get/responses/200/content/application~1json/schema',
        status: 200,
      });
    });
  });

  describe('Access Review Endpoint', () => {
    it('should perform an access review for the requester', async () => {
      const result = await apiClient.post('/api/v1/access-review', {
        verb: 'get',
        resource: 'configmaps',
        namespace: 'kubeflow',
      });
      expect(result).toMatchContract(apiSchema, {
        ref: '#/paths/~1api~1v1~1access-review/post/responses/200/content/application~1json/schema',
        status: 200,
      });
    });

    it('should return 400 when required fields are missing', async () => {
      const result = await apiClient.post('/api/v1/access-review', {});
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.status).toBe(400);
      }
    });
  });

  describe('Guardrails Templates Endpoint', () => {
    it('should list guardrail templates', async () => {
      const result = await apiClient.get('/api/v1/guardrails/templates');
      expect(result).toMatchContract(apiSchema, {
        ref: '#/paths/~1api~1v1~1guardrails~1templates/get/responses/200/content/application~1json/schema',
        status: 200,
      });
    });

    it('should return 404 for a missing template', async () => {
      const result = await apiClient.get('/api/v1/guardrails/templates/missing-template');
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.status).toBe(404);
      }
    });
  });

  describe('Guardrails Configurations Endpoint', () => {
    it('should list guardrail configurations', async () => {
      const result = await apiClient.get('/api/v1/guardrails/configurations?namespace=kubeflow');
      expect(result).toMatchContract(apiSchema, {
        ref: '#/paths/~1api~1v1~1guardrails~1configurations/get/responses/200/content/application~1json/schema',
        status: 200,
      });
    });

    it('should return 404 for a missing configuration', async () => {
      const result = await apiClient.get(
        '/api/v1/guardrails/configurations/missing-configuration?namespace=kubeflow',
      );
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.status).toBe(404);
      }
    });
  });

  describe('Guardrails Servers Endpoint', () => {
    it('should list guardrail servers', async () => {
      const result = await apiClient.get('/api/v1/guardrails/servers?namespace=kubeflow');
      expect(result).toMatchContract(apiSchema, {
        ref: '#/paths/~1api~1v1~1guardrails~1servers/get/responses/200/content/application~1json/schema',
        status: 200,
      });
    });

    it('should return 404 for a missing server', async () => {
      const result = await apiClient.get(
        '/api/v1/guardrails/servers/missing-server?namespace=kubeflow',
      );
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.status).toBe(404);
      }
    });

    it('should return 400 when the namespace parameter is missing', async () => {
      const result = await apiClient.get('/api/v1/guardrails/servers');
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.status).toBe(400);
      }
    });
  });

  describe('Serving Models Endpoint', () => {
    it('should list serving models', async () => {
      const result = await apiClient.get('/api/v1/models?namespace=kubeflow');
      expect(result).toMatchContract(apiSchema, {
        ref: '#/paths/~1api~1v1~1models/get/responses/200/content/application~1json/schema',
        status: 200,
      });
    });
  });
});
