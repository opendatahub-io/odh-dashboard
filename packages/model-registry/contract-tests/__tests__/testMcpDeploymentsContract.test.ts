/**
 * @jest-environment node
 */
import { ContractApiClient, loadOpenAPISchema } from '@odh-dashboard/contract-tests';

// Fixtures come from the BFF's NewMockMcpDeploymentRepository, in namespace kubeflow.
describe('MCP Deployments BFF Contract', () => {
  const baseUrl = process.env.CONTRACT_MOCK_BFF_URL || 'http://localhost:8080';
  const apiClient = new ContractApiClient({
    baseUrl,
    defaultHeaders: {
      'kubeflow-userid': 'dev-user@example.com',
      'kubeflow-groups': 'system:masters',
    },
  });
  const openApiPath = process.env.CONTRACT_OPENAPI_PATH || 'upstream/api/openapi/mod-arch.yaml';
  const apiSchema = loadOpenAPISchema(openApiPath, 'components');

  type ApiResult = Awaited<ReturnType<typeof apiClient.get>>;

  const responseRef = (name: string) =>
    `#/components/responses/${name}/content/application~1json/schema`;
  const deploymentsPath = '/api/v1/mcp_deployments';

  const getResponseData = (result: ApiResult) => {
    expect(result.success).toBe(true);
    if (!result.success) {
      throw new Error(result.error.message);
    }
    return result.response.data;
  };

  const expectDocumentedError = (result: ApiResult, status: number, ref: string) => {
    expect(result.success).toBe(false);
    if (result.success) {
      throw new Error(`Expected status ${status} but received ${result.response.status}`);
    }
    expect({ status: result.error.status, data: result.error.data }).toMatchContract(apiSchema, {
      ref,
      status,
    });
  };

  const mockServer = {
    name: 'mock-mcp-server',
    displayName: 'Mock MCP server',
    serverName: 'mock-catalog-server',
    namespace: 'kubeflow',
    uid: '00000000-0000-0000-0000-000000000001',
    creationTimestamp: '2026-01-01T00:00:00Z',
    image: 'quay.io/example/openshift-mcp-server:mock',
    port: 8080,
    path: '/mcp',
    yaml: expect.stringContaining('port: 8080'),
    conditions: [
      {
        type: 'Accepted',
        status: 'True',
        reason: 'Valid',
        lastTransitionTime: '2026-01-01T00:00:00Z',
      },
      {
        type: 'Available',
        status: 'True',
        reason: 'Available',
        lastTransitionTime: '2026-01-01T00:00:05Z',
      },
      {
        type: 'Verified',
        status: 'True',
        reason: 'Verified',
        lastTransitionTime: '2026-01-01T00:00:05Z',
      },
    ],
    address: { url: 'http://mock-mcp-server.kubeflow.svc.cluster.local:8080/mcp' },
  };

  describe('GET /api/v1/mcp_deploy_prerequisites', () => {
    const prerequisitesRef = responseRef('McpDeployPrerequisitesStatusResponse');
    const prerequisitesPath = (query: string) =>
      `/api/v1/mcp_deploy_prerequisites?namespace=kubeflow${query}`;

    it('should say which of the named objects exist', async () => {
      const result = await apiClient.get(
        prerequisitesPath(
          '&serviceAccount=mock-service-account,other-service-account' +
            '&configMap=mock-config,mock-unreadable&secret=mock-secret',
        ),
      );
      expect(result).toMatchContract(apiSchema, { ref: prerequisitesRef, status: 200 });
      expect(getResponseData(result)).toEqual({
        data: {
          serviceAccounts: [
            { name: 'mock-service-account', state: 'found' },
            { name: 'other-service-account', state: 'missing' },
          ],
          configMaps: [
            { name: 'mock-config', state: 'found' },
            { name: 'mock-unreadable', state: 'unknown' },
          ],
          secrets: [{ name: 'mock-secret', state: 'found' }],
          configMapCreateAccess: 'allowed',
        },
      });
    });

    it('should return empty lists, and no answer about creating ConfigMaps, when no names are given', async () => {
      const result = await apiClient.get(prerequisitesPath(''));
      expect(result).toMatchContract(apiSchema, { ref: prerequisitesRef, status: 200 });
      expect(getResponseData(result)).toEqual({
        data: {
          serviceAccounts: [],
          configMaps: [],
          secrets: [],
          configMapCreateAccess: 'unknown',
        },
      });
    });

    it('should return a documented error for more than ten names in one parameter', async () => {
      const result = await apiClient.get(prerequisitesPath('&secret=a,b,c,d,e,f,g,h,i,j,k'));
      expectDocumentedError(result, 400, responseRef('BadRequest'));
    });
  });

  describe('GET /api/v1/mcp_deployments', () => {
    it('should list the deployed MCP servers', async () => {
      const result = await apiClient.get(`${deploymentsPath}?namespace=kubeflow`);
      expect(result).toMatchContract(apiSchema, {
        ref: responseRef('McpDeploymentListResponse'),
        status: 200,
      });
      // Other tests deploy servers, so only the one the mock starts with is certain.
      expect(getResponseData(result)).toEqual({
        data: { items: expect.arrayContaining([mockServer]), size: expect.any(Number) },
      });
    });

    it('should return a documented error when the namespace is missing', async () => {
      const result = await apiClient.get(deploymentsPath);
      expectDocumentedError(result, 400, responseRef('BadRequest'));
    });
  });

  describe('GET /api/v1/mcp_deployments/{mcpDeploymentName}', () => {
    it('should return a deployed MCP server', async () => {
      const result = await apiClient.get(`${deploymentsPath}/mock-mcp-server?namespace=kubeflow`);
      expect(result).toMatchContract(apiSchema, {
        ref: responseRef('McpDeploymentResponse'),
        status: 200,
      });
      expect(getResponseData(result)).toEqual({ data: mockServer });
    });

    it('should return a documented error for an unknown deployment', async () => {
      const result = await apiClient.get(`${deploymentsPath}/no-such-server?namespace=kubeflow`);
      expectDocumentedError(result, 404, responseRef('NotFound'));
    });
  });

  describe('POST /api/v1/mcp_deployments', () => {
    const createPath = `${deploymentsPath}?namespace=kubeflow`;

    it('should deploy an MCP server and create the ConfigMaps the namespace does not have', async () => {
      // No server name and a new ConfigMap name, so the test can run again on the same BFF.
      const newConfigMap = `mock-created-${Date.now().toString(36)}`;
      const data = { 'config.toml': 'port = "9090"\n' };
      const request = {
        displayName: 'Mock created server',
        image: 'quay.io/example/weather:1.0',
        yaml:
          'config:\n  port: 9090\n' +
          'runtime:\n  resources:\n    requests:\n      cpu: 250m\n    limits:\n      memory: 1Gi\n',
        configMaps: [
          { name: 'mock-config', data },
          { name: newConfigMap, data },
        ],
      };
      // toMatchContract reads `data`, so the request body is wrapped.
      expect({ data: request }).toMatchContract(apiSchema, {
        ref: '#/components/schemas/McpDeploymentCreateRequest',
      });

      const result = await apiClient.post(createPath, { data: request });
      expect(result).toMatchContract(apiSchema, {
        ref: responseRef('McpDeploymentResponse'),
        status: 201,
      });
      expect(getResponseData(result)).toEqual({
        data: {
          name: expect.stringMatching(/^mcp-[0-9a-f]{8}$/),
          displayName: 'Mock created server',
          namespace: 'kubeflow',
          uid: expect.any(String),
          creationTimestamp: expect.any(String),
          image: 'quay.io/example/weather:1.0',
          port: 9090,
          yaml: expect.stringMatching(/port: 9090[\s\S]*memory: 1Gi[\s\S]*cpu: 250m/),
          conditions: [],
        },
      });
    });

    it('should return a documented error when the image is missing', async () => {
      const result = await apiClient.post(createPath, { data: { displayName: 'No image' } });
      expectDocumentedError(result, 400, responseRef('McpDeployBadRequest'));
    });

    it('should return a documented error when the name is taken', async () => {
      const result = await apiClient.post(createPath, {
        data: { name: 'mock-mcp-server', image: 'quay.io/example/weather:1.0' },
      });
      expectDocumentedError(result, 409, responseRef('McpDeployConflict'));
    });
  });
});
