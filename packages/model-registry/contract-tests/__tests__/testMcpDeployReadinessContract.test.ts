/**
 * @jest-environment node
 */
import { ContractApiClient, loadOpenAPISchema } from '@odh-dashboard/contract-tests';

describe('MCP Deploy Readiness BFF Contract', () => {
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
  const readinessRef =
    '#/components/responses/McpServerDeployReadinessResponse/content/application~1json/schema';
  const readinessPath = (image: string) =>
    `/api/v1/mcp_deploy_readiness?namespace=kubeflow&image=${encodeURIComponent(image)}`;

  const getResponseData = (result: Awaited<ReturnType<typeof apiClient.get>>) => {
    expect(result.success).toBe(true);
    if (!result.success) {
      throw new Error(result.error.message);
    }
    return result.response.data;
  };

  it('should list the usable MCP gateways for an image that requires one', async () => {
    const result = await apiClient.get(
      readinessPath('registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.1'),
    );
    expect(result).toMatchContract(apiSchema, { ref: readinessRef, status: 200 });
    expect(getResponseData(result)).toEqual({
      data: {
        gatewayRequired: true,
        deployable: true,
        gateways: [
          {
            name: 'mcp-gateway-extension',
            namespace: 'mcp-system',
            gateway: {
              name: 'mcp-gateway',
              namespace: 'gateway-system',
              listeners: [
                { name: 'mcp', hostname: 'mcp.example.com' },
                { name: 'mcps', hostname: '*.mcp.example.com' },
              ],
            },
          },
        ],
      },
    });
  });

  it('should report other images as deployable without gateways', async () => {
    const result = await apiClient.get(readinessPath('quay.io/example/weather:1.0'));
    expect(result).toMatchContract(apiSchema, { ref: readinessRef, status: 200 });
    expect(getResponseData(result)).toEqual({
      data: { gatewayRequired: false, deployable: true },
    });
  });

  it('should return a documented error when the image is missing', async () => {
    const result = await apiClient.get('/api/v1/mcp_deploy_readiness?namespace=kubeflow');
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.status).toBe(400);
      expect({
        status: result.error.status,
        data: result.error.data,
      }).toMatchContract(apiSchema, {
        ref: '#/components/responses/BadRequest/content/application~1json/schema',
        status: 400,
      });
    }
  });
});
