import { getRegistryAccess } from '~/app/api/k8s';

const response = (status: number, body: string): Response =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  }) as Response;

describe('getRegistryAccess', () => {
  const fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>();
  const originalFetch = global.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('returns the typed permission decisions', async () => {
    fetchMock.mockResolvedValue(
      response(200, JSON.stringify({ data: { create: true, patch: false, delete: false } })),
    );

    await expect(getRegistryAccess('')({}, 'project-a')).resolves.toEqual({
      create: true,
      patch: false,
      delete: false,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/data-registry/api/v1/registry-access?namespace=project-a',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('preserves a failed lookup status and rejects an invalid payload', async () => {
    fetchMock.mockResolvedValueOnce(response(500, 'unavailable'));
    await expect(getRegistryAccess('')({}, 'project-a')).rejects.toMatchObject({ status: 500 });

    fetchMock.mockResolvedValueOnce(response(200, '{'));
    await expect(getRegistryAccess('')({}, 'project-a')).rejects.toThrow('Invalid response format');
  });
});
