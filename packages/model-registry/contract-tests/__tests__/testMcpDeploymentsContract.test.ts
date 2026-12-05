/**
 * @jest-environment node
 */
import { ContractApiClient, loadOpenAPISchema } from '@odh-dashboard/contract-tests';

// The mock BFF answers these endpoints from a fake cluster that holds one deployed MCP
// server and one ServiceAccount, ConfigMap and Secret, all in the kubeflow namespace
// (see NewMockMcpDeploymentRepository in the BFF).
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

  // The contract check has already found the body to be the documented list.
  const getDeploymentList = (result: ApiResult): { items: unknown[]; size: unknown } => {
    const body = getResponseData(result);
    if (typeof body === 'object' && body !== null && 'data' in body) {
      const { data } = body;
      if (typeof data === 'object' && data !== null && 'items' in data && 'size' in data) {
        return { items: Array.isArray(data.items) ? data.items : [], size: data.size };
      }
    }
    throw new Error('The response body is not a list of deployments');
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
    ],
    address: { url: 'http://mock-mcp-server.kubeflow.svc.cluster.local:8080/mcp' },
    gateway: { provider: 'kuadrant', configRef: 'mock-mcp-server-gateway-0000' },
  };

  describe('GET /api/v1/mcp_deploy_prerequisites', () => {
    const prerequisitesRef = responseRef('McpDeployPrerequisitesStatusResponse');
    const prerequisitesPath = (query: string) =>
      `/api/v1/mcp_deploy_prerequisites?namespace=kubeflow${query}`;

    it('should say which of the named objects exist', async () => {
      // Names are sent both repeated and comma-separated, as the spec allows.
      const result = await apiClient.get(
        prerequisitesPath(
          '&serviceAccount=mock-service-account&serviceAccount=other-service-account' +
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
        },
      });
    });

    it('should return empty lists when no names are given', async () => {
      const result = await apiClient.get(prerequisitesPath(''));
      expect(result).toMatchContract(apiSchema, { ref: prerequisitesRef, status: 200 });
      expect(getResponseData(result)).toEqual({
        data: { serviceAccounts: [], configMaps: [], secrets: [] },
      });
    });

    it('should return a documented error for an invalid name', async () => {
      const result = await apiClient.get(prerequisitesPath('&secret=Not_Valid'));
      expectDocumentedError(result, 400, responseRef('BadRequest'));
    });

    it('should return a documented error when the namespace is missing', async () => {
      const result = await apiClient.get('/api/v1/mcp_deploy_prerequisites?secret=mock-secret');
      expectDocumentedError(result, 400, responseRef('BadRequest'));
    });
  });

  describe('GET /api/v1/mcp_deployments/{mcpDeploymentName}/progress', () => {
    it('should report the gateway objects and the workload events', async () => {
      const result = await apiClient.get(
        `${deploymentsPath}/mock-mcp-server/progress?namespace=kubeflow`,
      );
      expect(result).toMatchContract(apiSchema, {
        ref: responseRef('McpDeploymentProgressResponse'),
        status: 200,
      });
      expect(getResponseData(result)).toEqual({
        data: {
          gateway: {
            route: { state: 'done' },
            registration: { state: 'pending', message: 'NotReady: mock registration is pending' },
          },
          eventsReadable: true,
          events: [
            {
              type: 'Normal',
              reason: 'ScalingReplicaSet',
              message: 'Scaled up replica set mock-mcp-server-0000 from 0 to 1',
              timestamp: '2026-01-01T00:00:05Z',
              firstTimestamp: '2026-01-01T00:00:05Z',
              kind: 'Deployment',
              name: 'mock-mcp-server',
            },
          ],
          checkedAt: expect.any(String),
        },
      });
    });

    it('should return a documented error for an unknown deployment', async () => {
      const result = await apiClient.get(
        `${deploymentsPath}/no-such-server/progress?namespace=kubeflow`,
      );
      expectDocumentedError(result, 404, responseRef('NotFound'));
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
      const list = getDeploymentList(result);
      expect(list.items).toContainEqual(mockServer);
      expect(list.size).toBe(list.items.length);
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
    const postErrorRef = (status: number) =>
      `#/paths/~1api~1v1~1mcp_deployments/post/responses/${status}/content/application~1json/schema`;

    it('should deploy an MCP server and say what became of its ConfigMaps', async () => {
      // No name, so the BFF generates one and the test can run again on the same BFF.
      const request = {
        displayName: 'Mock created server',
        image: 'quay.io/example/weather:1.0',
        yaml: 'config:\n  port: 9090\n',
        configMaps: [{ name: 'mock-created-config', data: { 'config.toml': 'port = "9090"\n' } }],
      };
      // The matcher validates `data`, here the request body against its documented schema.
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
          yaml: expect.stringContaining('port: 9090'),
          conditions: [],
          // False when an earlier run on the same BFF already created it.
          configMaps: [{ name: 'mock-created-config', created: expect.any(Boolean) }],
        },
      });
    });

    it('should return a documented error when the image is missing', async () => {
      const result = await apiClient.post(createPath, { data: { displayName: 'No image' } });
      expectDocumentedError(result, 400, responseRef('BadRequest'));
    });

    it('should return a documented error when the name is taken', async () => {
      const result = await apiClient.post(createPath, {
        data: { name: 'mock-mcp-server', image: 'quay.io/example/weather:1.0' },
      });
      expectDocumentedError(result, 409, postErrorRef(409));
    });
  });
});
