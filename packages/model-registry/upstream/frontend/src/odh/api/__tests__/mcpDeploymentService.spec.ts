import { restDELETE } from 'mod-arch-core';
import { deleteMcpDeployment } from '~/odh/api/mcpDeploymentService';

jest.mock('mod-arch-core', () => ({
  ...jest.requireActual<typeof import('mod-arch-core')>('mod-arch-core'),
  restDELETE: jest.fn(),
}));

const restDELETEMock = jest.mocked(restDELETE);

describe('deleteMcpDeployment', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each(['', ' \n '])('should resolve to undefined for an empty body (%j)', async (body) => {
    restDELETEMock.mockResolvedValue(body);

    await expect(deleteMcpDeployment('')({}, 'kubernetes-mcp')).resolves.toBeUndefined();
  });

  it.each([
    ['400', 'ValidatingAdmissionPolicy deny-mcp-delete denied request'],
    ['403', 'Access forbidden'],
    ['409', 'Deployment is in use'],
    ['500', 'Internal server error'],
  ])('should reject with the server message for a %s error envelope', async (code, message) => {
    restDELETEMock.mockResolvedValue(JSON.stringify({ error: { code, message } }));

    await expect(deleteMcpDeployment('')({}, 'kubernetes-mcp')).rejects.toThrow(message);
  });

  it('should forward the host, namespace and options without parsing an empty response', async () => {
    const opts = { signal: new AbortController().signal, parseJSON: true };
    const queryParams = { namespace: 'mcp-servers' };
    restDELETEMock.mockResolvedValue('');

    await deleteMcpDeployment('/model-registry/api/v1', queryParams)(opts, 'kubernetes-mcp');

    expect(restDELETEMock).toHaveBeenCalledWith(
      '/model-registry/api/v1',
      '/mcp_deployments/kubernetes-mcp',
      {},
      queryParams,
      { ...opts, parseJSON: false },
    );
  });

  it('should preserve handling of non-JSON response text', async () => {
    restDELETEMock.mockResolvedValue('not JSON');

    await expect(deleteMcpDeployment('')({}, 'kubernetes-mcp')).resolves.toBeUndefined();
  });

  it('should preserve handling of an already parsed error envelope', async () => {
    restDELETEMock.mockResolvedValue({ error: { code: '400', message: 'Denied by policy' } });

    await expect(deleteMcpDeployment('')({}, 'kubernetes-mcp')).rejects.toThrow('Denied by policy');
  });

  it('should still reject when the network request fails', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    restDELETEMock.mockRejectedValue(new TypeError('Failed to fetch'));

    try {
      await expect(deleteMcpDeployment('')({}, 'kubernetes-mcp')).rejects.toThrow(
        'Error communicating with server',
      );
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});
