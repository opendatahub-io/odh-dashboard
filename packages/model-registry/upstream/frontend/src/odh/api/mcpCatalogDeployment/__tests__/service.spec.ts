import {
  assembleModArchBody,
  handleRestFailures,
  isModArchResponse,
  restCREATE,
  restGET,
} from 'mod-arch-core';
import { createMcpDeployment, getMcpDeployReadiness } from '~/odh/api/mcpCatalogDeployment/service';
import { McpDeployReadinessReason } from '~/odh/types/mcpDeploymentTypes';

jest.mock('~/app/utilities/const', () => ({
  BFF_API_VERSION: 'v1',
  URL_PREFIX: '/model-registry',
}));

jest.mock('mod-arch-core', () => ({
  restGET: jest.fn(),
  restCREATE: jest.fn(),
  assembleModArchBody: jest.fn((data: unknown) => ({ data })),
  handleRestFailures: jest.fn(),
  isModArchResponse: jest.fn(),
}));

const restGETMock = jest.mocked(restGET);
const restCREATEMock = jest.mocked(restCREATE);
const assembleModArchBodyMock = jest.mocked(assembleModArchBody);
const handleRestFailuresMock = jest.mocked(handleRestFailures);
const isModArchResponseMock = jest.mocked(isModArchResponse);

describe('createMcpDeployment', () => {
  const opts = { signal: new AbortController().signal };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should send the gateway selection in the request body, not in the YAML', async () => {
    const created = { name: 'ocp-mcp-server', namespace: 'team-ns' };
    handleRestFailuresMock.mockResolvedValue({ data: created });
    isModArchResponseMock.mockReturnValue(true);
    const request = {
      name: 'ocp-mcp-server',
      image: 'registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.1',
      yaml: 'config:\n  port: 8080\n',
      gatewayRef: {
        extensionName: 'mcp-gateway-extension',
        extensionNamespace: 'gateway-system',
        listener: 'mcps',
      },
    };

    await expect(createMcpDeployment('', { namespace: 'team-ns' })(opts, request)).resolves.toEqual(
      created,
    );
    expect(assembleModArchBodyMock).toHaveBeenCalledWith(request);
    expect(restCREATEMock).toHaveBeenCalledWith(
      '',
      '/model-registry/api/v1/mcp_deployments',
      { data: request },
      { namespace: 'team-ns' },
      opts,
    );
  });
});

describe('getMcpDeployReadiness', () => {
  const opts = { signal: new AbortController().signal };
  const readiness = {
    gatewayRequired: true,
    deployable: false,
    reason: McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    handleRestFailuresMock.mockResolvedValue({ data: readiness });
    isModArchResponseMock.mockReturnValue(true);
  });

  it('should send the namespace and image as query parameters', async () => {
    await expect(
      getMcpDeployReadiness('', { namespace: 'team-ns' })(
        opts,
        'registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.0',
      ),
    ).resolves.toEqual(readiness);
    expect(restGETMock).toHaveBeenCalledWith(
      '',
      '/model-registry/api/v1/mcp_deploy_readiness',
      {
        namespace: 'team-ns',
        image: 'registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.0',
      },
      opts,
    );
  });

  it('should reject when the response is not a mod-arch response', async () => {
    isModArchResponseMock.mockReturnValue(false);
    await expect(
      getMcpDeployReadiness('', { namespace: 'team-ns' })(opts, 'quay.io/x/y:1'),
    ).rejects.toThrow('Invalid response format');
  });
});
