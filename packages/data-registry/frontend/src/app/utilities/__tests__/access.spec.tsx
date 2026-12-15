import { renderHook, waitFor } from '@testing-library/react';
import { useDataRegistryAccess } from '~/app/utilities/access';

const permissionsResponse = (permissions: {
  create: boolean;
  patch: boolean;
  delete: boolean;
}): Response =>
  ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ data: permissions }),
  }) as Response;

describe('useDataRegistryAccess', () => {
  const fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>();
  const originalFetch = global.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('loads one lookup per project and discards the previous result immediately', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const namespace = new URL(url, 'http://localhost').searchParams.get('namespace');
      return permissionsResponse({
        create: namespace === 'project-a',
        patch: false,
        delete: namespace === 'project-b',
      });
    });

    const { result, rerender } = renderHook(({ project }) => useDataRegistryAccess(project), {
      initialProps: { project: 'project-a' },
    });

    expect(result.current.loaded).toBe(false);
    expect(result.current.create).toBe(false);

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current).toMatchObject({ create: true, patch: false, delete: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    rerender({ project: 'project-b' });

    expect(result.current.loaded).toBe(false);
    expect(result.current).toMatchObject({ create: false, patch: false, delete: false });

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current).toMatchObject({ create: false, patch: false, delete: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const requested = fetchMock.mock.calls[1][0];
    const requestedUrl =
      typeof requested === 'string'
        ? requested
        : requested instanceof URL
          ? requested.href
          : requested.url;
    expect(requestedUrl).toContain('namespace=project-b');
  });

  it('keeps the lookup failure available for retry', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'unavailable',
    } as Response);

    const { result } = renderHook(() => useDataRegistryAccess('project-a'));

    await waitFor(() => expect(result.current.error).toBeDefined());
    expect(result.current.loaded).toBe(false);
    expect(result.current.error).toMatchObject({ status: 500 });
  });
});
