import {
  assembleModArchBody,
  handleRestFailures,
  isModArchResponse,
  restCREATE,
  restGET,
} from 'mod-arch-core';
import { createMcpDeployment, getMcpDeployReadiness } from '~/odh/api/mcpCatalogDeployment/service';
import { McpDeployReadinessReason } from '~/odh/types/mcpDeploymentTypes';
import { McpDeployForbiddenError } from '~/odh/utils/mcpDeployErrors';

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

describe('createMcpDeployment when the deploy fails', () => {
  const opts = { signal: new AbortController().signal };

  beforeEach(() => {
    jest.clearAllMocks();
    handleRestFailuresMock.mockImplementation(
      jest.requireActual<typeof import('mod-arch-core')>('mod-arch-core').handleRestFailures,
    );
  });

  it('should reject with the message that says what was left behind', async () => {
    const message =
      'The MCP server was not deployed. ConfigMap "x-gateway-1a2b" was left in project "team-ns".';
    restCREATEMock.mockRejectedValue({
      error: {
        code: '500',
        message,
        leftovers: [{ kind: 'ConfigMap', name: 'x-gateway-1a2b', namespace: 'team-ns' }],
      },
    });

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

    it('should reject with a forbidden error when the body is returned', async () => {
      restGETMock.mockResolvedValue(forbiddenBody);
      await expect(check()).rejects.toBeInstanceOf(McpDeployForbiddenError);
      await expect(check()).rejects.toThrow('Access forbidden');
    });

    it('should reject with a forbidden error when the body is thrown', async () => {
      restGETMock.mockRejectedValue(forbiddenBody);
      await expect(check()).rejects.toBeInstanceOf(McpDeployForbiddenError);
      expect(handleRestFailuresMock).not.toHaveBeenCalled();
    });

    it('should carry the permission the BFF says is missing', async () => {
      const missingPermission = { verb: 'create', resource: 'configmaps' };
      restGETMock.mockRejectedValue({ error: { ...forbiddenBody.error, missingPermission } });
      await expect(check()).rejects.toMatchObject({ missingPermission });
    });

    it.each([
      ['absent', undefined],
      ['not in the expected shape', { verb: 'create' }],
    ])('should carry no missing permission when it is %s', async (_name, missingPermission) => {
      restGETMock.mockRejectedValue({ error: { ...forbiddenBody.error, missingPermission } });
      await expect(check()).rejects.toMatchObject({ missingPermission: undefined });
    });

    it('should leave other failures to the shared error handling', async () => {
      const serverError = { error: { code: '500', message: 'boom' } };
      restGETMock.mockRejectedValue(serverError);
      await expect(check()).rejects.toBe(serverError);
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
