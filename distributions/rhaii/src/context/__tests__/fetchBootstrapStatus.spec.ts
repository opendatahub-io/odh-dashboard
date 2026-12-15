import { fetchBootstrapStatus } from '../fetchBootstrapStatus';

const response = (body: unknown, status = 200): Response =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body } as Response);

const fetchMock = jest.fn<Promise<Response>, [string, (RequestInit | undefined)?]>();

beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  delete (globalThis as { fetch?: typeof fetch }).fetch;
});

describe('fetchBootstrapStatus', () => {
  it('should resolve the namespace from the status contract', async () => {
    fetchMock.mockResolvedValueOnce(response({ kube: { namespace: 'redhat-ods-applications' } }));

    await expect(fetchBootstrapStatus()).resolves.toEqual({
      namespace: 'redhat-ods-applications',
      userName: undefined,
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/status', { signal: undefined });
  });

  it('should resolve the user name from the status contract', async () => {
    fetchMock.mockResolvedValueOnce(
      response({ kube: { namespace: 'ns', userName: 'dev@redhat.com' } }),
    );

    await expect(fetchBootstrapStatus()).resolves.toEqual({
      namespace: 'ns',
      userName: 'dev@redhat.com',
    });
  });

  it('should fall back to the kubeconfig user entry name', async () => {
    fetchMock.mockResolvedValueOnce(
      response({ kube: { namespace: 'ns', currentUser: { name: 'kube-user' } } }),
    );

    await expect(fetchBootstrapStatus()).resolves.toEqual({
      namespace: 'ns',
      userName: 'kube-user',
    });
  });

  it('should treat a non-string user name as absent, not a failure', async () => {
    fetchMock.mockResolvedValueOnce(
      response({ kube: { namespace: 'ns', userName: 7, currentUser: { name: false } } }),
    );

    await expect(fetchBootstrapStatus()).resolves.toEqual({
      namespace: 'ns',
      userName: undefined,
    });
  });

  it('should pass the abort signal through', async () => {
    const controller = new AbortController();
    fetchMock.mockResolvedValueOnce(response({ kube: { namespace: 'ns' } }));

    await fetchBootstrapStatus(controller.signal);

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/status',
      expect.objectContaining({ signal: controller.signal }),
    );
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
