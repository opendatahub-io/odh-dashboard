import { mockLlmdResourceList, mockServingResourceList } from './mockServingResourceList';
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
  const runtimeUrl = '/api/k8s/apis/serving.kserve.io/v1alpha1';
  const runtimeResources = mockServingResourceList('v1alpha1', 'servingruntimes');
  const llmdResources = mockLlmdResourceList();
  const kserveResources = mockServingResourceList('v1beta1', 'inferenceservices');
  const apiGroupsUrl = '/api/k8s/apis';
  const groupList = (...versions: string[]) => ({
    kind: 'APIGroupList',
    apiVersion: 'v1',
    groups: [
      {
        name: 'serving.kserve.io',
        versions: versions.map((version) => ({
          version,
          groupVersion: `serving.kserve.io/${version}`,
        })),
      },
    ],
  });

  beforeEach(() => {
    fetchMock.mockImplementation((url) =>
      url === runtimeUrl
        ? Promise.resolve(response(runtimeResources))
        : Promise.reject(new Error(`Unexpected request: ${url}`)),
    );
  });

  it('should discover both capabilities at their pinned versions', async () => {
    fetchMock.mockResolvedValueOnce(response(llmdResources));
    fetchMock.mockResolvedValueOnce(response(kserveResources));

    await expect(fetchServingCapabilities()).resolves.toEqual({
      capabilities: { llmdServing: true, kServe: true },
      unverifiedPlatforms: [],
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0][0]).toBe(llmdUrl);
    expect(fetchMock.mock.calls[1][0]).toBe(kserveUrl);
    expect(fetchMock.mock.calls[2][0]).toBe(runtimeUrl);
  });

  it('should gate a capability whose pinned version is not served', async () => {
    fetchMock.mockResolvedValueOnce(response({}, 404));
    fetchMock.mockResolvedValueOnce(response(kserveResources));
    fetchMock.mockResolvedValueOnce(response(groupList('v1beta1')));

    await expect(fetchServingCapabilities()).resolves.toEqual({
      capabilities: { llmdServing: false, kServe: true },
      unverifiedPlatforms: [],
    });
    expect(fetchMock.mock.calls[2][0]).toBe(apiGroupsUrl);
  });

  it('should gate a capability whose resource is absent at its pinned version', async () => {
    fetchMock.mockResolvedValueOnce(response(llmdResources));
    fetchMock.mockResolvedValueOnce(response(mockServingResourceList('v1beta1', 'workloads')));

    await expect(fetchServingCapabilities()).resolves.toEqual({
      capabilities: { llmdServing: true, kServe: false },
      unverifiedPlatforms: [],
    });
  });

  it.each(['llminferenceservices', 'llminferenceserviceconfigs'])(
    'should gate LLM-d when v1alpha2 serves only %s',
    async (resource) => {
      fetchMock.mockResolvedValueOnce(response(mockServingResourceList('v1alpha2', resource)));
      fetchMock.mockResolvedValueOnce(response(kserveResources));

      await expect(fetchServingCapabilities()).resolves.toEqual({
        capabilities: { llmdServing: false, kServe: true },
        unverifiedPlatforms: [],
      });
      expect(fetchMock.mock.calls.filter(([url]) => url === llmdUrl)).toHaveLength(1);
    },
  );

  it('should gate KServe when InferenceService is present but ServingRuntime is absent', async () => {
    fetchMock.mockResolvedValueOnce(response(llmdResources));
    fetchMock.mockResolvedValueOnce(response(kserveResources));
    fetchMock.mockResolvedValueOnce(response(mockServingResourceList('v1alpha1')));

    await expect(fetchServingCapabilities()).resolves.toEqual({
      capabilities: { llmdServing: true, kServe: false },
      unverifiedPlatforms: [],
    });
  });

  it('should retry KServe when the ServingRuntime discovery request fails', async () => {
    fetchMock.mockResolvedValueOnce(response(llmdResources));
    fetchMock.mockResolvedValueOnce(response(kserveResources));
    fetchMock.mockResolvedValueOnce(response({}, 503));

    const initial = await fetchServingCapabilities();
    expect(initial).toEqual({
      capabilities: { llmdServing: true, kServe: false },
      unverifiedPlatforms: ['kServe'],
    });

    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(response(kserveResources));
    await expect(fetchServingCapabilities(undefined, initial)).resolves.toEqual({
      capabilities: { llmdServing: true, kServe: true },
      unverifiedPlatforms: [],
    });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([kserveUrl, runtimeUrl]);
  });

  it('should gate a capability whose resource is served only at a different version', async () => {
    // v1alpha1 serves the runtime and an older version of the LLM API.
    fetchMock.mockResolvedValueOnce(
      response(mockServingResourceList('v1alpha2', 'something-else')),
    );
    fetchMock.mockResolvedValueOnce(response(kserveResources));
    fetchMock.mockResolvedValueOnce(
      response(mockServingResourceList('v1alpha1', 'llminferenceservices', 'servingruntimes')),
    );

    await expect(fetchServingCapabilities()).resolves.toEqual({
      capabilities: { llmdServing: false, kServe: true },
      unverifiedPlatforms: [],
    });
  });

  it('should gate both capabilities when neither pinned version is served', async () => {
    fetchMock.mockResolvedValueOnce(response({}, 404));
    fetchMock.mockResolvedValueOnce(response({}, 404));
    fetchMock.mockResolvedValueOnce(response(groupList('v1alpha1')));

    await expect(fetchServingCapabilities()).resolves.toEqual({
      capabilities: { llmdServing: false, kServe: false },
      unverifiedPlatforms: [],
    });
    expect(fetchMock.mock.calls.filter(([url]) => url === apiGroupsUrl)).toHaveLength(1);
  });

  it.each([
    response(groupList('v1alpha2', 'v1beta1')),
    response({}, 403),
    response({ kind: 'APIGroupList', apiVersion: 'v1', groups: [{ name: 'serving.kserve.io' }] }),
  ])('should mark a 404 as unverified when absence cannot be confirmed', async (groupsResponse) => {
    fetchMock.mockResolvedValueOnce(response({}, 404));
    fetchMock.mockResolvedValueOnce(response(kserveResources));
    fetchMock.mockResolvedValueOnce(groupsResponse);
    const { signal } = new AbortController();

    await expect(fetchServingCapabilities(signal)).resolves.toEqual({
      capabilities: { llmdServing: false, kServe: true },
      unverifiedPlatforms: ['llmdServing'],
    });
    expect(fetchMock).toHaveBeenCalledWith(apiGroupsUrl, { signal });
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

  it.each([
    {},
    null,
    { ...llmdResources, kind: 'List' },
    { ...llmdResources, apiVersion: 'v2' },
    { ...llmdResources, resources: 'nope' },
    { ...llmdResources, resources: [{}] },
    { ...llmdResources, resources: [{ name: ' ' }] },
    mockServingResourceList('v1alpha1', 'llminferenceservices'),
  ])('should preserve the healthy platform when discovery is malformed: %j', async (body) => {
    fetchMock.mockResolvedValueOnce(response(body));
    fetchMock.mockResolvedValueOnce(response(kserveResources));

    await expect(fetchServingCapabilities()).resolves.toEqual({
      capabilities: { llmdServing: false, kServe: true },
      unverifiedPlatforms: ['llmdServing'],
    });
  });
});
