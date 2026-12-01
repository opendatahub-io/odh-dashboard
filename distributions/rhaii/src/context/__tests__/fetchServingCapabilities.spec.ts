import { fetchBootstrapStatus } from '../DashboardNamespaceContext';
import { fetchServingCapabilities } from '../fetchServingCapabilities';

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

describe('fetchServingCapabilities', () => {
  const llmdUrl = '/api/k8s/apis/serving.kserve.io/v1alpha2';
  const kserveUrl = '/api/k8s/apis/serving.kserve.io/v1beta1';
  const llmdResources = { resources: [{ name: 'llminferenceservices' }] };
  const kserveResources = { resources: [{ name: 'inferenceservices' }] };

  it('should discover both capabilities at their pinned versions', async () => {
    fetchMock.mockResolvedValueOnce(response(llmdResources));
    fetchMock.mockResolvedValueOnce(response(kserveResources));

    await expect(fetchServingCapabilities()).resolves.toEqual({
      capabilities: { llmdServing: true, kServe: true },
      unverifiedPlatforms: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe(llmdUrl);
    expect(fetchMock.mock.calls[1][0]).toBe(kserveUrl);
  });

  it('should gate a capability whose pinned version is not served', async () => {
    fetchMock.mockResolvedValueOnce(response({}, 404));
    fetchMock.mockResolvedValueOnce(response(kserveResources));

    await expect(fetchServingCapabilities()).resolves.toEqual({
      capabilities: { llmdServing: false, kServe: true },
      unverifiedPlatforms: [],
    });
  });

  it('should gate a capability whose resource is absent at its pinned version', async () => {
    fetchMock.mockResolvedValueOnce(response({ resources: [{ name: 'llminferenceservices' }] }));
    fetchMock.mockResolvedValueOnce(response({ resources: [{ name: 'workloads' }] }));

    await expect(fetchServingCapabilities()).resolves.toEqual({
      capabilities: { llmdServing: true, kServe: false },
      unverifiedPlatforms: [],
    });
  });

  it('should gate a capability whose resource is served only at a different version', async () => {
    // llminferenceservices exists on the cluster, but only at v1alpha1 — the pinned
    // v1alpha2 clients would 404, so the capability must stay off.
    fetchMock.mockResolvedValueOnce(response({ resources: [{ name: 'something-else' }] }));
    fetchMock.mockResolvedValueOnce(response(kserveResources));

    await expect(fetchServingCapabilities()).resolves.toEqual({
      capabilities: { llmdServing: false, kServe: true },
      unverifiedPlatforms: [],
    });
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain(
      '/api/k8s/apis/serving.kserve.io/v1alpha1',
    );
  });

  it('should gate both capabilities when neither pinned version is served', async () => {
    fetchMock.mockResolvedValueOnce(response({}, 404));
    fetchMock.mockResolvedValueOnce(response({}, 404));

    await expect(fetchServingCapabilities()).resolves.toEqual({
      capabilities: { llmdServing: false, kServe: false },
      unverifiedPlatforms: [],
    });
  });

  it.each([500, 403])(
    'should mark only the failed discovery as unverified (HTTP %s)',
    async (status) => {
      fetchMock.mockResolvedValueOnce(response({}, status));
      fetchMock.mockResolvedValueOnce(response(kserveResources));

      await expect(fetchServingCapabilities()).resolves.toEqual({
        capabilities: { llmdServing: false, kServe: true },
        unverifiedPlatforms: ['llmdServing'],
      });
    },
  );

  it.each([{}, { resources: 'nope' }, null])(
    'should preserve the healthy platform when discovery is malformed: %j',
    async (body) => {
      fetchMock.mockResolvedValueOnce(response(body));
      fetchMock.mockResolvedValueOnce(response(kserveResources));

      await expect(fetchServingCapabilities()).resolves.toEqual({
        capabilities: { llmdServing: false, kServe: true },
        unverifiedPlatforms: ['llmdServing'],
      });
    },
  );
});
