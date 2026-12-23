import { fetchDefaultMaaSTenant, MAAS_TENANT_HEADER } from '../maasTenants';

const mockResponse = (body: unknown, status = 200): Response =>
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  ({ ok: status < 400, status, json: () => Promise.resolve(body) } as Response);

const mockTenants = (...tenants: unknown[]) => {
  global.fetch = jest.fn().mockResolvedValue(mockResponse({ data: { tenants } }));
};

describe('fetchDefaultMaaSTenant', () => {
  let originalFetch: typeof global.fetch;

  beforeEach(() => {
    originalFetch = global.fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('should name the header the BFFs read', () => {
    expect(MAAS_TENANT_HEADER).toBe('x-maas-tenant');
  });

  it('should call the MaaS tenants endpoint once with the given options', async () => {
    mockTenants({ name: 'T2' });
    const { signal } = new AbortController();

    await fetchDefaultMaaSTenant({ signal });

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith('/maas/api/v1/tenants', { signal });
  });

  it('should return the only tenant', async () => {
    mockTenants({ name: 'T2' });
    await expect(fetchDefaultMaaSTenant()).resolves.toBe('T2');
  });

  it('should return the tenant flagged as default', async () => {
    mockTenants({ name: 'T1' }, { name: 'T2', default: true });
    await expect(fetchDefaultMaaSTenant()).resolves.toBe('T2');
  });

  it.each([
    ['no tenant has the flag', [{ name: 'T1' }, { name: 'T2' }]],
    ['the flag is false', [{ name: 'T1', default: false }, { name: 'T2' }]],
    ['the flag is not a boolean', [{ name: 'T1' }, { name: 'T2', default: 'true' }]],
  ])('should return the first tenant when %s', async (_, tenants) => {
    mockTenants(...tenants);
    await expect(fetchDefaultMaaSTenant()).resolves.toBe('T1');
  });

  it.each([
    ['is missing', {}],
    ['is empty', { name: '' }],
    ['is blank', { name: '  ' }],
    ['is not a string', { name: 7 }],
    ['cannot be sent as a header', { name: 'T1\nT2' }],
    ['would be trimmed as a header', { name: ' T1 ' }],
  ])('should return null when the name %s', async (_, tenant) => {
    mockTenants(tenant);
    await expect(fetchDefaultMaaSTenant()).resolves.toBeNull();
  });

  it('should not fall back to another tenant when the default one has no name', async () => {
    mockTenants({ name: 'T1' }, { default: true });
    await expect(fetchDefaultMaaSTenant()).resolves.toBeNull();
  });

  it.each([
    ['an empty list', { data: { tenants: [] } }],
    ['no list', { data: {} }],
    ['no data', {}],
    ['a null body', null],
    ['entries that are not objects', { data: { tenants: [null, 'T1'] } }],
  ])('should return null for %s', async (_, body) => {
    global.fetch = jest.fn().mockResolvedValue(mockResponse(body));
    await expect(fetchDefaultMaaSTenant()).resolves.toBeNull();
  });

  it.each([401, 403, 404, 502, 503])('should return null for status %s', async (status) => {
    // The body names a tenant to prove that it is ignored.
    global.fetch = jest
      .fn()
      .mockResolvedValue(mockResponse({ data: { tenants: [{ name: 'T1' }] } }, status));
    await expect(fetchDefaultMaaSTenant()).resolves.toBeNull();
  });

  it('should return null when the body is not JSON', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.reject(new SyntaxError('Unexpected token <')),
    });
    await expect(fetchDefaultMaaSTenant()).resolves.toBeNull();
  });

  it('should return null when the request fails', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(fetchDefaultMaaSTenant()).resolves.toBeNull();
  });

  it('should reject when the request is aborted', async () => {
    const controller = new AbortController();
    const abortError = new DOMException('Aborted', 'AbortError');
    global.fetch = jest.fn().mockImplementation(() => {
      controller.abort();
      return Promise.reject(abortError);
    });
    await expect(fetchDefaultMaaSTenant({ signal: controller.signal })).rejects.toBe(abortError);
  });
});
