import { handleRestFailures, isModArchResponse, restGET } from 'mod-arch-core';
import {
  getMcpDeployment,
  getMcpDeploymentProgress,
  McpDeploymentReadError,
} from '~/odh/api/mcpCatalogDeployment/service';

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

describe('getMcpDeployment and getMcpDeploymentProgress', () => {
  const opts = { signal: new AbortController().signal };
  const queryParams = { namespace: 'team-ns' };
  const { handleRestFailures: realHandleRestFailures } =
    jest.requireActual<typeof import('mod-arch-core')>('mod-arch-core');

  beforeEach(() => {
    jest.resetAllMocks();
    handleRestFailuresMock.mockImplementation(realHandleRestFailures);
  });

  it('should read the deployment and its progress from their endpoints', async () => {
    const progress = { hasGateway: true, eventsReadable: true, events: [] };
    restGETMock.mockResolvedValue({ data: progress });
    isModArchResponseMock.mockReturnValue(true);

    await expect(getMcpDeploymentProgress('', queryParams)(opts, 'my-server')).resolves.toEqual(
      progress,
    );
    expect(restGETMock).toHaveBeenLastCalledWith(
      '',
      '/model-registry/api/v1/mcp_deployments/my-server/progress',
      queryParams,
      opts,
    );

    await getMcpDeployment('', queryParams)(opts, 'my-server');
    expect(restGETMock).toHaveBeenLastCalledWith(
      '',
      '/model-registry/api/v1/mcp_deployments/my-server',
      queryParams,
      opts,
    );
  });

  it('should keep the status code of a read the BFF refuses', async () => {
    restGETMock.mockResolvedValue({
      error: { code: '404', message: 'the requested resource could not be found' },
    });

    const failure = await getMcpDeployment('', queryParams)(opts, 'gone').catch((e) => e);
    expect(failure).toBeInstanceOf(McpDeploymentReadError);
    expect(failure).toMatchObject({
      code: '404',
      message: 'the requested resource could not be found',
    });
  });

  it('should pass on a failure that carries no status code', async () => {
    restGETMock.mockResolvedValue({ unexpected: true });
    handleRestFailuresMock.mockRejectedValue(new Error('Error communicating with server'));

    const failure = await getMcpDeploymentProgress('', queryParams)(opts, 'my-server').catch(
      (e) => e,
    );
    expect(failure).not.toBeInstanceOf(McpDeploymentReadError);
    expect(failure).toHaveProperty('message', 'Error communicating with server');
  });

  it('should reject when the response is not a mod-arch response', async () => {
    restGETMock.mockResolvedValue({ unexpected: true });
    isModArchResponseMock.mockReturnValue(false);

    await expect(getMcpDeployment('', queryParams)(opts, 'my-server')).rejects.toThrow(
      'Invalid response format',
    );
  });
});
