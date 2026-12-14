import {
  assembleModArchBody,
  handleRestFailures,
  isModArchResponse,
  restCREATE,
  restGET,
} from 'mod-arch-core';
import {
  createMcpDeployment,
  getMcpDeployPrerequisites,
  getMcpDeployReadiness,
  getMcpServerConverter,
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
        extensionNamespace: 'mcp-system',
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

describe('createMcpDeployment when the deploy fails', () => {
  const opts = { signal: new AbortController().signal };

  beforeEach(() => {
    jest.clearAllMocks();
    handleRestFailuresMock.mockImplementation(
      jest.requireActual<typeof import('mod-arch-core')>('mod-arch-core').handleRestFailures,
    );
  });

  it('should reject with the message of the error', async () => {
    const message =
      'The gateway configuration of the MCP server could not be created. The MCP server was created without its gateway configuration, so delete it from the MCP deployments page before you deploy again.';
    restCREATEMock.mockResolvedValue({ error: { code: '500', message } });

    await expect(
      createMcpDeployment('', { namespace: 'team-ns' })(opts, {
        name: 'x',
        image: 'quay.io/x/y:1',
      }),
    ).rejects.toThrow(message);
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
    restGETMock.mockResolvedValue({ data: readiness });
    handleRestFailuresMock.mockImplementation((promise) => promise);
    isModArchResponseMock.mockReturnValue(true);
  });

  describe('when the BFF answers 403', () => {
    const forbiddenBody = { error: { code: '403', message: 'Access forbidden' } };
    const check = () => getMcpDeployReadiness('', { namespace: 'team-ns' })(opts, 'quay.io/x/y:1');

    it('should resolve with that as the answer, not reject', async () => {
      restGETMock.mockResolvedValue(forbiddenBody);
      await expect(check()).resolves.toStrictEqual({
        forbidden: true,
        message: 'Access forbidden',
        missingPermission: undefined,
      });
      expect(handleRestFailuresMock).not.toHaveBeenCalled();
    });

    it('should carry the permission the BFF says is missing and its message', async () => {
      const missingPermission = { verb: 'create', resource: 'configmaps' };
      const message = "You don't have permission to create ConfigMaps in this project.";
      restGETMock.mockResolvedValue({ error: { code: '403', message, missingPermission } });
      await expect(check()).resolves.toStrictEqual({ forbidden: true, message, missingPermission });
    });

    it.each([
      ['absent', undefined],
      ['not in the expected shape', { verb: 'create' }],
    ])('should carry no missing permission when it is %s', async (_name, missingPermission) => {
      restGETMock.mockResolvedValue({ error: { ...forbiddenBody.error, missingPermission } });
      await expect(check()).resolves.toMatchObject({
        forbidden: true,
        missingPermission: undefined,
      });
    });
  });

  describe('when the check fails for another reason', () => {
    const check = () => getMcpDeployReadiness('', { namespace: 'team-ns' })(opts, 'quay.io/x/y:1');

    it('should leave an error the BFF answers with to the shared error handling', async () => {
      handleRestFailuresMock.mockImplementation(
        jest.requireActual<typeof import('mod-arch-core')>('mod-arch-core').handleRestFailures,
      );
      restGETMock.mockResolvedValue({ error: { code: '500', message: 'boom' } });
      await expect(check()).rejects.toThrow('boom');
    });

    it('should leave a request that did not complete to the shared error handling', async () => {
      const networkError = new TypeError('Failed to fetch');
      restGETMock.mockRejectedValue(networkError);
      await expect(check()).rejects.toBe(networkError);
      expect(handleRestFailuresMock).toHaveBeenCalledTimes(1);
    });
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
