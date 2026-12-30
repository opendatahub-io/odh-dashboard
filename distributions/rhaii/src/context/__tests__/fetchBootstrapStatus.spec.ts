import { fetchBootstrapStatus } from '../fetchBootstrapStatus';

const response = (body: unknown, status = 200): Response =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body } as Response);

const fetchMock = jest.fn<Promise<Response>, [string, (RequestInit | undefined)?]>();

beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  jest.spyOn(console, 'debug').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  delete (globalThis as { fetch?: typeof fetch }).fetch;
});

describe('fetchBootstrapStatus', () => {
  it('should resolve the namespace from the status contract', async () => {
    fetchMock.mockResolvedValueOnce(response({ kube: { namespace: 'redhat-ods-applications' } }));

    await expect(fetchBootstrapStatus()).resolves.toStrictEqual({
      namespace: 'redhat-ods-applications',
      userName: undefined,
      userID: undefined,
      clusterID: undefined,
      isAdmin: false,
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/status', { signal: undefined });
    expect(jest.mocked(console.debug).mock.calls).toEqual([
      ['Missing or invalid kube.userID in /api/status'],
      ['Missing or invalid kube.clusterID in /api/status'],
      ['Missing or invalid kube.isAdmin in /api/status'],
    ]);
  });

  it('should resolve the user name from the status contract', async () => {
    fetchMock.mockResolvedValueOnce(
      response({ kube: { namespace: 'ns', userName: 'dev@redhat.com' } }),
    );

    await expect(fetchBootstrapStatus()).resolves.toStrictEqual({
      namespace: 'ns',
      userName: 'dev@redhat.com',
      userID: undefined,
      clusterID: undefined,
      isAdmin: false,
    });
  });

  it('should fall back to the kubeconfig user entry name', async () => {
    fetchMock.mockResolvedValueOnce(
      response({ kube: { namespace: 'ns', currentUser: { name: 'kube-user' } } }),
    );

    await expect(fetchBootstrapStatus()).resolves.toStrictEqual({
      namespace: 'ns',
      userName: 'kube-user',
      userID: undefined,
      clusterID: undefined,
      isAdmin: false,
    });
  });

  it('should treat a non-string user name as absent, not a failure', async () => {
    fetchMock.mockResolvedValueOnce(
      response({ kube: { namespace: 'ns', userName: 7, currentUser: { name: false } } }),
    );

    await expect(fetchBootstrapStatus()).resolves.toStrictEqual({
      namespace: 'ns',
      userName: undefined,
      userID: undefined,
      clusterID: undefined,
      isAdmin: false,
    });
  });

  it.each([true, false])(
    'should keep the analytics ID separate from the login name (isAdmin: %s)',
    async (isAdmin) => {
      const userID = 'ab'.repeat(32);
      fetchMock.mockResolvedValueOnce(
        response({ kube: { namespace: 'ns', userName: 'dev@redhat.com', userID, isAdmin } }),
      );

      await expect(fetchBootstrapStatus()).resolves.toStrictEqual({
        namespace: 'ns',
        userName: 'dev@redhat.com',
        userID,
        clusterID: undefined,
        isAdmin,
      });
      expect(jest.mocked(console.debug).mock.calls).toEqual([
        ['Missing or invalid kube.clusterID in /api/status'],
      ]);
    },
  );

  it('should pass the abort signal through', async () => {
    const controller = new AbortController();
    fetchMock.mockResolvedValueOnce(response({ kube: { namespace: 'ns' } }));

    await fetchBootstrapStatus(controller.signal);

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/status',
      expect.objectContaining({ signal: controller.signal }),
    );
  });

  it('should omit an analytics ID that is a raw username', async () => {
    const userName = 'dev@example.test';
    fetchMock.mockResolvedValueOnce(
      response({ kube: { namespace: 'ns', userName, userID: userName } }),
    );

    await expect(fetchBootstrapStatus()).resolves.toMatchObject({ userName, userID: undefined });
    expect(console.debug).toHaveBeenCalledWith('Missing or invalid kube.userID in /api/status');
  });

  it.each([500, 401])('should reject an HTTP %s status', async (status) => {
    fetchMock.mockResolvedValueOnce(response({}, status));

    await expect(fetchBootstrapStatus()).rejects.toThrow(`HTTP ${status}`);
  });

  it.each([{}, { kube: {} }, { kube: { namespace: '' } }, { kube: { namespace: 7 } }, null])(
    'should reject a status without a usable namespace: %j',
    async (body) => {
      fetchMock.mockResolvedValueOnce(response(body));

      await expect(fetchBootstrapStatus()).rejects.toThrow(
        'did not include the application namespace',
      );
    },
  );

  it('should reject invalid JSON instead of resolving a fallback', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('Unexpected token < in JSON');
      },
    } as unknown as Response);

    await expect(fetchBootstrapStatus()).rejects.toThrow(
      'did not include the application namespace',
    );
  });
});
