import { handleRestFailures, isModArchResponse, restGET } from 'mod-arch-core';
import {
  getMcpDeployPrerequisites,
  getMcpDeployReadiness,
  getMcpServerConverter,
  getMcpServerDeployReadiness,
} from '~/odh/api/mcpCatalogDeployment/service';
import {
  McpAccessState,
  McpDeployPrerequisitesStatus,
  McpDeployReadinessReason,
  McpPrerequisiteState,
} from '~/odh/types/mcpDeploymentTypes';
import { mockMcpServerCR } from '~/__mocks__/mockMcpDeployment';

jest.mock('~/app/utilities/const', () => ({
  BFF_API_VERSION: 'v1',
  URL_PREFIX: '/model-registry',
}));

jest.mock('mod-arch-core', () => ({
  restGET: jest.fn(),
  handleRestFailures: jest.fn(),
  isModArchResponse: jest.fn(),
}));

const restGETMock = jest.mocked(restGET);
const handleRestFailuresMock = jest.mocked(handleRestFailures);
const isModArchResponseMock = jest.mocked(isModArchResponse);

describe('getMcpServerDeployReadiness', () => {
  const opts = { signal: new AbortController().signal };
  const queryParams = { namespace: 'catalog-ns' };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should call the deploy readiness endpoint and return the data', async () => {
    const readiness = {
      gatewayRequired: true,
      deployable: false,
      reason: McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
      message: 'No MCP gateway is available on this cluster.',
    };
    handleRestFailuresMock.mockResolvedValue({ data: readiness });
    isModArchResponseMock.mockReturnValue(true);

    await expect(getMcpServerDeployReadiness('', queryParams)(opts, '4')).resolves.toEqual(
      readiness,
    );
    expect(restGETMock).toHaveBeenCalledWith(
      '',
      '/model-registry/api/v1/mcp_catalog/mcp_servers/4/deploy_readiness',
      queryParams,
      opts,
    );
  });

  it('should reject when the response is not a mod-arch response', async () => {
    handleRestFailuresMock.mockResolvedValue({ unexpected: true });
    isModArchResponseMock.mockReturnValue(false);

    await expect(getMcpServerDeployReadiness('', queryParams)(opts, '4')).rejects.toThrow(
      'Invalid response format',
    );
  });

  it('should propagate request failures', async () => {
    handleRestFailuresMock.mockRejectedValue(new Error('Not Found'));

    await expect(getMcpServerDeployReadiness('', queryParams)(opts, 'missing')).rejects.toThrow(
      'Not Found',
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

describe('getMcpDeployPrerequisites', () => {
  const opts = { signal: new AbortController().signal };
  const status: McpDeployPrerequisitesStatus = {
    serviceAccounts: [{ name: 'mcp-viewer', state: McpPrerequisiteState.FOUND }],
    configMaps: [
      { name: 'server-config', state: McpPrerequisiteState.MISSING },
      { name: 'tools-config', state: McpPrerequisiteState.UNKNOWN },
    ],
    secrets: [],
    configMapCreateAccess: McpAccessState.DENIED,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    handleRestFailuresMock.mockResolvedValue({ data: status });
    isModArchResponseMock.mockReturnValue(true);
  });

  it('should send the names of each kind as one comma-separated parameter and return the data', async () => {
    await expect(
      getMcpDeployPrerequisites('', { namespace: 'team-ns' })(opts, {
        serviceAccounts: ['mcp-viewer'],
        configMaps: ['server-config', 'tools-config'],
        secrets: ['db-credentials', 'api-token', 'tls'],
      }),
    ).resolves.toEqual(status);
    expect(restGETMock).toHaveBeenCalledWith(
      '',
      '/model-registry/api/v1/mcp_deploy_prerequisites',
      {
        namespace: 'team-ns',
        serviceAccount: 'mcp-viewer',
        configMap: 'server-config,tools-config',
        secret: 'db-credentials,api-token,tls',
      },
      opts,
    );
  });

  it('should leave a kind without names out of the query', async () => {
    await getMcpDeployPrerequisites('', { namespace: 'team-ns' })(opts, {
      serviceAccounts: [],
      configMaps: ['server-config'],
      secrets: [],
    });
    expect(restGETMock).toHaveBeenCalledWith(
      '',
      '/model-registry/api/v1/mcp_deploy_prerequisites',
      { namespace: 'team-ns', configMap: 'server-config' },
      opts,
    );
  });

  it('should send only the given query parameters when there are no names', async () => {
    await getMcpDeployPrerequisites('', { namespace: 'team-ns' })(opts, {
      serviceAccounts: [],
      configMaps: [],
      secrets: [],
    });
    expect(restGETMock).toHaveBeenCalledWith(
      '',
      '/model-registry/api/v1/mcp_deploy_prerequisites',
      { namespace: 'team-ns' },
      opts,
    );
  });

  it('should reject when the response is not a mod-arch response', async () => {
    isModArchResponseMock.mockReturnValue(false);
    await expect(
      getMcpDeployPrerequisites('', { namespace: 'team-ns' })(opts, {
        serviceAccounts: ['mcp-viewer'],
        configMaps: [],
        secrets: [],
      }),
    ).rejects.toThrow('Invalid response format');
  });

  it('should propagate request failures', async () => {
    handleRestFailuresMock.mockRejectedValue(new Error('at most 10 secret names are allowed'));
    await expect(
      getMcpDeployPrerequisites('', { namespace: 'team-ns' })(opts, {
        serviceAccounts: [],
        configMaps: [],
        secrets: ['db-credentials'],
      }),
    ).rejects.toThrow('at most 10 secret names are allowed');
  });
});

describe('getMcpServerConverter', () => {
  const opts = { signal: new AbortController().signal };
  const queryParams = { namespace: 'catalog-ns' };
  const mcpServer = mockMcpServerCR();
  const environmentVariables = [
    { name: 'API_KEY', description: 'The key of the weather service', required: true },
    { name: 'UNITS', description: '', defaultValue: 'metric' },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    isModArchResponseMock.mockReturnValue(true);
  });

  it('should call the converter endpoint and return the MCPServer with its variables', async () => {
    handleRestFailuresMock.mockResolvedValue({
      data: mcpServer,
      metadata: { environmentVariables },
    });

    await expect(getMcpServerConverter('', queryParams)(opts, '4')).resolves.toEqual({
      mcpServer,
      environmentVariables,
    });
    expect(restGETMock).toHaveBeenCalledWith(
      '',
      '/model-registry/api/v1/mcp_catalog/mcp_servers/4/mcpserver',
      queryParams,
      opts,
    );
  });

  it('should return an empty list of variables as it is', async () => {
    handleRestFailuresMock.mockResolvedValue({
      data: mcpServer,
      metadata: { environmentVariables: [] },
    });

    await expect(getMcpServerConverter('', queryParams)(opts, '4')).resolves.toEqual({
      mcpServer,
      environmentVariables: [],
    });
  });

  it.each([
    ['there is no metadata', { data: mcpServer }],
    ['the list is null', { data: mcpServer, metadata: { environmentVariables: null } }],
    [
      'the list is not an array',
      { data: mcpServer, metadata: { environmentVariables: { name: 'API_KEY', description: '' } } },
    ],
    ['an item is null', { data: mcpServer, metadata: { environmentVariables: [null] } }],
    [
      'an item is not an object',
      { data: mcpServer, metadata: { environmentVariables: ['API_KEY'] } },
    ],
    [
      'an item has no name',
      { data: mcpServer, metadata: { environmentVariables: [{ description: 'The key' }] } },
    ],
    [
      'an item has no description',
      { data: mcpServer, metadata: { environmentVariables: [{ name: 'API_KEY' }] } },
    ],
    [
      'a name is not a string',
      { data: mcpServer, metadata: { environmentVariables: [{ name: 1, description: '' }] } },
    ],
    [
      'a description is not a string',
      {
        data: mcpServer,
        metadata: { environmentVariables: [{ name: 'API_KEY', description: 1 }] },
      },
    ],
    [
      'one item of several is malformed',
      {
        data: mcpServer,
        metadata: { environmentVariables: [...environmentVariables, { name: 'HOST' }] },
      },
    ],
  ])('should return no list of variables when %s', async (_name, response) => {
    handleRestFailuresMock.mockResolvedValue(response);

    await expect(getMcpServerConverter('', queryParams)(opts, '4')).resolves.toEqual({
      mcpServer,
      environmentVariables: undefined,
    });
  });

  it('should reject when the response is not a mod-arch response', async () => {
    handleRestFailuresMock.mockResolvedValue({ unexpected: true });
    isModArchResponseMock.mockReturnValue(false);

    await expect(getMcpServerConverter('', queryParams)(opts, '4')).rejects.toThrow(
      'Invalid response format',
    );
  });
});
