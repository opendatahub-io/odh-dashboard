/* eslint-disable camelcase -- test data matches API response field names */
import { act, renderHook, waitFor } from '@testing-library/react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { AutoXApiProvider } from '@odh-dashboard/autox-core/ui/context';
import { BFF_API_VERSION, URL_PREFIX } from '~/app/utilities/const';
import { useS3GetFileSchemaQuery } from '~/app/hooks/useS3GetFileSchemaQuery';
import { useS3GetFileRowCountQuery } from '~/app/hooks/useS3GetFileRowCountQuery';
import { useModelEvaluationArtifactsQuery } from '~/app/hooks/useModelEvaluationArtifactsQuery';

const getS3JsonQueryKey = (
  namespace: string,
  key: string,
  options: { secretName?: string; bucket?: string; view?: string; maxBytes?: number },
) =>
  [
    's3Json',
    namespace,
    key,
    options.secretName,
    options.bucket,
    options.view,
    options.maxBytes ?? 50 * 1024 * 1024,
  ] as const;
import type {
  AutomlRawTabularModelV34,
  AutomlRawTimeseriesModelV34,
  AutomlRawModelV35,
  AutomlRawModel,
} from '~/app/hooks/modelSchema';
import { AutomlModelSchema, isRawTimeseriesModelV34, isRawModelV35 } from '~/app/hooks/modelSchema';

// Mock fetch globally
global.fetch = jest.fn();

const queryClients = new Set<QueryClient>();

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
  queryClients.add(queryClient);
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <AutoXApiProvider apiPrefix={URL_PREFIX} bffApiVersion={BFF_API_VERSION}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </AutoXApiProvider>
  );
  Wrapper.displayName = 'TestQueryClientProvider';
  return { Wrapper, queryClient };
};

afterEach(async () => {
  onlineManager.setOnline(true);
  await Promise.all([...queryClients].map((queryClient) => queryClient.cancelQueries()));
  queryClients.forEach((queryClient) => queryClient.clear());
  queryClients.clear();
  (global.fetch as jest.Mock).mockReset();
});

describe('useS3GetFileRowCountQuery', () => {
  it('should distinguish schema revisions with the same update timestamp', async () => {
    const { Wrapper, queryClient } = createWrapper();
    const key = ['files', 'ns', 'secret', 'bucket', 'data.csv'];
    const original = {
      columns: [{ name: 'original', type: 'string', task_type: 'binary' }],
      sampleRows: [],
      sampleSize: 0,
      parseWarnings: 0,
    };
    queryClient.setQueryData(key, original, { updatedAt: 100 });
    jest.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      headers: { get: () => null },
      blob: async () => new Blob([JSON.stringify({ data: { row_count: 144 } })]),
    } as unknown as Response);
    const { result } = renderHook(
      () => ({
        schema: useS3GetFileSchemaQuery('ns', 'secret', 'bucket', 'data.csv'),
        count: useS3GetFileRowCountQuery('ns', 'secret', 'bucket', 'data.csv'),
      }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(result.current.count.data?.rowCount).toBe(144));
    const countedRevision = result.current.count.data?.schemaRevision;
    expect(countedRevision).toBe(result.current.schema.schemaRevision);
    act(() => {
      queryClient.setQueryData(
        key,
        {
          ...original,
          columns: [{ name: 'replacement', type: 'string', task_type: 'binary' }],
        },
        { updatedAt: 100 },
      );
    });
    await waitFor(() => expect(result.current.schema.data[0]?.name).toBe('replacement'));
    expect(result.current.schema.dataUpdatedAt).toBe(100);
    expect(result.current.schema.schemaRevision).toBeGreaterThan(countedRevision ?? 0);
    expect(result.current.count.data?.schemaRevision).toBe(countedRevision);
  });
  it.each([false, true])(
    'should refresh a fresh standalone count and schema on reactivation (offline: %s)',
    async (offline) => {
      let version = 'original';
      let rowCount = 144;
      jest.mocked(global.fetch).mockImplementation(async (url) => {
        const counting = typeof url === 'string' && url.includes('view=row-count');
        const data = counting
          ? { row_count: rowCount, etag: version }
          : { columns: [{ name: version, type: 'string', task_type: 'binary' }], etag: version };
        return {
          ok: true,
          headers: { get: () => null },
          blob: async () => new Blob([JSON.stringify({ data })]),
        } as unknown as Response;
      });
      const { Wrapper, queryClient } = createWrapper();
      queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 30000 } });
      const { result, rerender } = renderHook(
        ({ automatic }) => ({
          schema: useS3GetFileSchemaQuery('ns', 'secret', 'bucket', 'data.csv'),
          count: useS3GetFileRowCountQuery('ns', 'secret', 'bucket', 'data.csv', automatic),
        }),
        { initialProps: { automatic: true }, wrapper: Wrapper },
      );
      await waitFor(() => expect(result.current.count.data?.rowCount).toBe(144));
      expect(result.current.schema.sample?.etag).toBe('original');
      expect(result.current.count.data?.etag).toBe('original');
      expect(global.fetch).toHaveBeenCalledTimes(2);
      rerender({ automatic: false });
      version = 'replacement';
      rowCount = 250;
      if (offline) {
        onlineManager.setOnline(false);
      }
      rerender({ automatic: true });
      // Cached matching ETags must not be presented as a completed verification.
      expect(result.current.count.isFetching || result.current.count.isPaused).toBe(true);
      if (offline) {
        expect(result.current.count.isPaused).toBe(true);
        expect(global.fetch).toHaveBeenCalledTimes(2);
        await act(async () => onlineManager.setOnline(true));
      }
      await waitFor(() => expect(result.current.count.data?.rowCount).toBe(250));
      expect(result.current.schema.data[0]?.name).toBe('replacement');
      expect(result.current.schema.sample?.etag).toBe('replacement');
      expect(result.current.count.data?.etag).toBe('replacement');
      expect(result.current.count.data?.schemaRevision).toBe(result.current.schema.schemaRevision);
      expect(global.fetch).toHaveBeenCalledTimes(4);
    },
  );

  it('should await a required schema refresh that pauses after counting is activated', async () => {
    jest.mocked(global.fetch).mockImplementation(
      async (url) =>
        ({
          ok: true,
          headers: { get: () => null },
          blob: async () =>
            new Blob([
              JSON.stringify({
                data:
                  typeof url === 'string' && url.includes('view=row-count')
                    ? { row_count: 144 }
                    : { columns: [{ name: 'value', type: 'string', task_type: 'binary' }] },
              }),
            ]),
        }) as unknown as Response,
    );
    const { Wrapper, queryClient } = createWrapper();
    const { result, rerender } = renderHook(
      ({ automatic }) => ({
        schema: useS3GetFileSchemaQuery('ns', 'secret', 'bucket', 'data.csv'),
        count: useS3GetFileRowCountQuery('ns', 'secret', 'bucket', 'data.csv', automatic),
      }),
      { initialProps: { automatic: false }, wrapper: Wrapper },
    );
    await waitFor(() => expect(result.current.schema.data[0]?.name).toBe('value'));
    const schemaQuery = queryClient
      .getQueryCache()
      .find({ queryKey: ['files', 'ns', 'secret', 'bucket', 'data.csv'], exact: true });
    if (!schemaQuery) {
      throw new Error('Expected the selected schema query');
    }
    const fetchSchema = schemaQuery.fetch.bind(schemaQuery);
    jest.spyOn(schemaQuery, 'fetch').mockImplementationOnce((options, fetchOptions) => {
      onlineManager.setOnline(false);
      return fetchSchema(options, fetchOptions);
    });
    rerender({ automatic: true });
    await waitFor(() => expect(result.current.schema.isPaused).toBe(true));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(result.current.count.data).toBeUndefined();
    await act(async () => {
      onlineManager.setOnline(true);
    });
    await waitFor(() => expect(result.current.count.data?.rowCount).toBe(144));
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });
  it('should not count after a required schema refresh fails and should retry the schema', async () => {
    let schemaFails = false;
    jest.mocked(global.fetch).mockImplementation(async (url) => {
      if (typeof url === 'string' && url.includes('view=schema') && schemaFails) {
        throw new Error('Schema offline');
      }
      return {
        ok: true,
        headers: { get: () => null },
        blob: async () =>
          new Blob([
            JSON.stringify({
              data:
                typeof url === 'string' && url.includes('view=row-count')
                  ? { row_count: 144 }
                  : { columns: [{ name: 'value', type: 'string', task_type: 'binary' }] },
            }),
          ]),
      } as unknown as Response;
    });
    const { result, rerender } = renderHook(
      ({ automatic }) => ({
        schema: useS3GetFileSchemaQuery('ns', 'secret', 'bucket', 'data.csv'),
        count: useS3GetFileRowCountQuery('ns', 'secret', 'bucket', 'data.csv', automatic),
      }),
      { initialProps: { automatic: false }, wrapper: createWrapper().Wrapper },
    );
    await waitFor(() => expect(result.current.schema.data[0]?.name).toBe('value'));
    schemaFails = true;
    rerender({ automatic: true });
    await waitFor(() => expect(result.current.count.isError).toBe(true));
    expect(global.fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('view=row-count'),
      expect.anything(),
    );
    schemaFails = false;
    await act(async () => {
      await result.current.count.refetch();
    });
    expect(result.current.count.data?.rowCount).toBe(144);
    expect(result.current.schema.isSuccess).toBe(true);
  });

  it('should wait for connectivity before refreshing the schema and counting', async () => {
    jest.mocked(global.fetch).mockImplementation(
      async (url) =>
        ({
          ok: true,
          headers: { get: () => null },
          blob: async () =>
            new Blob([
              JSON.stringify({
                data:
                  typeof url === 'string' && url.includes('view=row-count')
                    ? { row_count: 144 }
                    : { columns: [{ name: 'value', type: 'string', task_type: 'binary' }] },
              }),
            ]),
        }) as unknown as Response,
    );
    const { result, rerender } = renderHook(
      ({ automatic }) => ({
        schema: useS3GetFileSchemaQuery('ns', 'secret', 'bucket', 'data.csv'),
        count: useS3GetFileRowCountQuery('ns', 'secret', 'bucket', 'data.csv', automatic),
      }),
      { initialProps: { automatic: false }, wrapper: createWrapper().Wrapper },
    );
    await waitFor(() => expect(result.current.schema.data[0]?.name).toBe('value'));
    onlineManager.setOnline(false);
    rerender({ automatic: true });
    await waitFor(() => expect(result.current.count.isPaused).toBe(true));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await act(async () => {
      onlineManager.setOnline(true);
    });
    await waitFor(() => expect(result.current.count.data?.rowCount).toBe(144));
    expect(result.current.schema.isSuccess).toBe(true);
  });

  it.each([false, true])(
    'should recover an object-version mismatch once (keeps changing: %s)',
    async (keepsChanging) => {
      let version = 1;
      let countReads = 0;
      jest.mocked(global.fetch).mockImplementation(async (url) => {
        const counting = typeof url === 'string' && url.includes('view=row-count');
        if (counting && (version === 1 || keepsChanging)) {
          version += 1;
        }
        if (counting) {
          countReads += 1;
        }
        return {
          ok: true,
          headers: { get: () => null },
          blob: async () =>
            new Blob([
              JSON.stringify({
                data: counting
                  ? { row_count: countReads * 250, etag: `v${version}` }
                  : {
                      columns: [
                        { name: `column-v${version}`, type: 'string', task_type: 'binary' },
                      ],
                      etag: `v${version}`,
                    },
              }),
            ]),
        } as unknown as Response;
      });
      const { result } = renderHook(
        () => ({
          schema: useS3GetFileSchemaQuery('ns', 'secret', 'bucket', 'data.csv'),
          count: useS3GetFileRowCountQuery('ns', 'secret', 'bucket', 'data.csv'),
        }),
        { wrapper: createWrapper().Wrapper },
      );
      if (keepsChanging) {
        await waitFor(() => expect(result.current.count.isError).toBe(true));
        expect(result.current.count.data).toBeUndefined();
      } else {
        await waitFor(() =>
          expect(result.current.count.data).toMatchObject({ rowCount: 500, etag: 'v2' }),
        );
        expect(result.current.schema.sample?.etag).toBe('v2');
        expect(result.current.count.data?.verification).toBe('verified');
      }
      expect(global.fetch).toHaveBeenCalledTimes(4);
    },
  );
  it.each([
    { sampleEtag: undefined, countEtag: undefined },
    { sampleEtag: 'v1', countEtag: undefined },
    { sampleEtag: undefined, countEtag: 'v1' },
    { sampleEtag: 'v1', countEtag: 'v1' },
  ])(
    'should verify a count only when both object versions match: %j',
    async ({ sampleEtag, countEtag }) => {
      const { Wrapper, queryClient } = createWrapper();
      queryClient.setQueryData(['files', 'ns', 'secret', 'bucket', 'data.csv'], {
        columns: [],
        sampleRows: [],
        sampleSize: 0,
        parseWarnings: 0,
        etag: sampleEtag,
      });
      jest.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        headers: { get: () => null },
        blob: async () => new Blob([JSON.stringify({ data: { row_count: 144, etag: countEtag } })]),
      } as unknown as Response);
      const { result } = renderHook(
        () => useS3GetFileRowCountQuery('ns', 'secret', 'bucket', 'data.csv'),
        { wrapper: Wrapper },
      );
      await waitFor(() => expect(result.current.data?.rowCount).toBe(144));
      expect(result.current.data?.verification).toBe(
        sampleEtag && countEtag ? 'verified' : 'unverified',
      );
    },
  );
  it('should load the total row count independently of the schema sample', async () => {
    jest.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      headers: { get: () => null },
      blob: async () => new Blob([JSON.stringify({ data: { row_count: 144 } })]),
    } as unknown as Response);
    const { result, rerender } = renderHook(
      () => useS3GetFileRowCountQuery('test-namespace', 'test-secret', 'test-bucket', 'data.csv'),
      { wrapper: createWrapper().Wrapper },
    );

    expect(result.current.data).toBeUndefined();
    await waitFor(() => expect(result.current.data?.rowCount).toBe(144));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('view=row-count'),
      expect.anything(),
    );
    rerender();
    expect(result.current.data?.rowCount).toBe(144);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('should reuse both the schema and row count when returning to the selected file', async () => {
    const columns = [{ name: 'value', type: 'string', task_type: 'binary' }];
    jest.mocked(global.fetch).mockImplementation(
      async (url) =>
        ({
          ok: true,
          headers: { get: () => null },
          blob: async () =>
            new Blob([
              JSON.stringify({
                data:
                  typeof url === 'string' && url.includes('view=row-count')
                    ? { row_count: 144 }
                    : { columns },
              }),
            ]),
        }) as unknown as Response,
    );
    const { Wrapper } = createWrapper();
    const useDataset = () => ({
      schema: useS3GetFileSchemaQuery('ns', 'secret', 'bucket', 'data.csv'),
      count: useS3GetFileRowCountQuery('ns', 'secret', 'bucket', 'data.csv'),
    });
    const first = renderHook(useDataset, { wrapper: Wrapper });
    await waitFor(() => {
      expect(first.result.current.schema.data).toEqual(columns);
      expect(first.result.current.count.data?.rowCount).toBe(144);
    });
    expect(global.fetch).toHaveBeenCalledTimes(2);
    first.unmount();

    const second = renderHook(useDataset, { wrapper: Wrapper });
    // Flush effects and queued query notifications so background requests are observable.
    await act(() => Promise.resolve());
    expect(second.result.current.schema.data).toEqual(columns);
    expect(second.result.current.count.data?.rowCount).toBe(144);
    expect(second.result.current.schema.isFetching).toBe(false);
    expect(second.result.current.count.isFetching).toBe(false);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    await act(async () => {
      await second.result.current.count.refetch();
    });
    expect(global.fetch).toHaveBeenCalledTimes(3);
    expect(global.fetch).toHaveBeenLastCalledWith(
      expect.stringContaining('view=row-count'),
      expect.anything(),
    );
  });

  it('should keep the counted schema snapshot distinct from a later schema-only refresh', async () => {
    let name = 'original';
    let rowCount = 144;
    jest.mocked(global.fetch).mockImplementation(
      async (url) =>
        ({
          ok: true,
          headers: { get: () => null },
          blob: async () =>
            new Blob([
              JSON.stringify({
                data:
                  typeof url === 'string' && url.includes('view=row-count')
                    ? { row_count: rowCount }
                    : { columns: [{ name, type: 'string', task_type: 'binary' }] },
              }),
            ]),
        }) as unknown as Response,
    );
    const { result } = renderHook(
      () => ({
        schema: useS3GetFileSchemaQuery('ns', 'secret', 'bucket', 'data.csv'),
        count: useS3GetFileRowCountQuery('ns', 'secret', 'bucket', 'data.csv'),
      }),
      { wrapper: createWrapper().Wrapper },
    );
    await waitFor(() => expect(result.current.count.data?.rowCount).toBe(144));
    const originalSnapshot = result.current.count.data;
    expect(originalSnapshot?.schemaRevision).toBe(result.current.schema.schemaRevision);
    name = 'replacement';
    rowCount = 250;
    await act(async () => {
      await result.current.schema.refetch();
    });
    await waitFor(() => expect(result.current.schema.data[0]?.name).toBe('replacement'));
    expect(result.current.count.data).toBe(originalSnapshot);
    expect(result.current.count.data?.schemaRevision).not.toBe(
      result.current.schema.schemaRevision,
    );
    // A schema-only refresh makes no count request, so it cannot form a refetch cycle.
    expect(
      jest
        .mocked(global.fetch)
        .mock.calls.filter(([url]) => typeof url === 'string' && url.includes('view=row-count')),
    ).toHaveLength(1);
    await act(async () => {
      await result.current.count.refetch();
    });
    await waitFor(() => expect(result.current.count.data?.rowCount).toBe(250));
    expect(result.current.count.data?.schemaRevision).toBe(result.current.schema.schemaRevision);
  });

  it('should refresh a cached separate-mode schema before counting the file in automatic mode', async () => {
    let name = 'original';
    let releaseRefresh: () => void = () => {
      throw new Error('Refresh has not started');
    };
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const columns = () => [{ name, type: 'string', task_type: 'binary' }];
    jest.mocked(global.fetch).mockImplementation(async (url) => {
      if (typeof url === 'string' && !url.includes('view=row-count') && name === 'replacement') {
        await refreshGate;
      }
      return {
        ok: true,
        headers: { get: () => null },
        blob: async () =>
          new Blob([
            JSON.stringify({
              data:
                typeof url === 'string' && url.includes('view=row-count')
                  ? { row_count: 250 }
                  : { columns: columns() },
            }),
          ]),
      } as unknown as Response;
    });
    const { result, rerender } = renderHook(
      ({ automatic }) => ({
        schema: useS3GetFileSchemaQuery('ns', 'secret', 'bucket', 'data.csv'),
        count: useS3GetFileRowCountQuery('ns', 'secret', 'bucket', 'data.csv', automatic),
      }),
      { initialProps: { automatic: false }, wrapper: createWrapper().Wrapper },
    );
    await waitFor(() => expect(result.current.schema.data[0]?.name).toBe('original'));
    expect(result.current.count.data).toBeUndefined();

    name = 'replacement';
    rerender({ automatic: true });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
    expect(result.current.schema.isFetching).toBe(true);
    expect(global.fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('view=row-count'),
      expect.anything(),
    );
    expect(result.current.count.data).toBeUndefined();
    await act(async () => releaseRefresh());
    await waitFor(() => expect(result.current.count.data?.rowCount).toBe(250));
    expect(result.current.schema.data[0]?.name).toBe('replacement');
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  it('should supersede a pending activation when switching back to automatic mode', async () => {
    let name = 'original';
    let rowCount = 200;
    let releaseRefresh!: () => void;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    let supersededBodyRead: Promise<string> | undefined;
    jest.mocked(global.fetch).mockImplementation(async (url) => {
      const isCount = typeof url === 'string' && url.includes('view=row-count');
      const requestedName = name;
      if (!isCount && requestedName === 'first-refresh') {
        await refreshGate;
      }
      return {
        ok: true,
        headers: { get: () => null },
        blob: async () => {
          const blob = new Blob([
            JSON.stringify({
              data: isCount
                ? { row_count: rowCount }
                : { columns: [{ name: requestedName, type: 'string', task_type: 'binary' }] },
            }),
          ]);
          if (!isCount && requestedName === 'first-refresh') {
            const readText = blob.text.bind(blob);
            blob.text = () => {
              supersededBodyRead = readText();
              return supersededBodyRead;
            };
          }
          return blob;
        },
      } as unknown as Response;
    });
    const { result, rerender } = renderHook(
      ({ automatic }) => ({
        schema: useS3GetFileSchemaQuery('ns', 'secret', 'bucket', 'data.csv'),
        count: useS3GetFileRowCountQuery('ns', 'secret', 'bucket', 'data.csv', automatic),
      }),
      { initialProps: { automatic: false }, wrapper: createWrapper().Wrapper },
    );
    await waitFor(() => expect(result.current.schema.data[0]?.name).toBe('original'));

    name = 'first-refresh';
    rerender({ automatic: true });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
    rerender({ automatic: false });
    expect(result.current.count.data).toBeUndefined();

    name = 'replacement';
    rowCount = 300;
    rerender({ automatic: true });
    await waitFor(() => expect(result.current.count.data?.rowCount).toBe(300));
    expect(result.current.schema.data[0]?.name).toBe('replacement');
    await act(async () => {
      releaseRefresh();
      // Cancellation settles the query early; wait for the ignored transport's body too.
      await waitFor(() => expect(supersededBodyRead).toBeDefined());
      await supersededBodyRead;
    });
    await waitFor(() => {
      expect(result.current.schema.data[0]?.name).toBe('replacement');
      expect(result.current.count.data?.schemaRevision).toBe(result.current.schema.schemaRevision);
    });
    expect(global.fetch).toHaveBeenCalledTimes(4);
  });

  it.each([undefined, -1, 1.5, '144'])(
    'should reject an invalid row count (%s)',
    async (rowCount) => {
      jest.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        headers: { get: () => null },
        blob: async () => new Blob([JSON.stringify({ data: { row_count: rowCount } })]),
      } as unknown as Response);
      const { result } = renderHook(
        () => useS3GetFileRowCountQuery('test-namespace', 'test-secret', 'test-bucket', 'data.csv'),
        { wrapper: createWrapper().Wrapper },
      );
      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.data).toBeUndefined();
      expect(result.current.error?.message).toBe(
        'Unexpected API response: CSV row count is missing or invalid',
      );
    },
  );

  it('should clear the previous count while loading a replacement file', async () => {
    jest
      .mocked(global.fetch)
      .mockResolvedValueOnce({
        ok: true,
        headers: { get: () => null },
        blob: async () => new Blob([JSON.stringify({ data: { row_count: 144 } })]),
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        headers: { get: () => null },
        blob: async () => new Blob([JSON.stringify({ data: { row_count: 250 } })]),
      } as unknown as Response);
    const { result, rerender } = renderHook(
      ({ file }) => useS3GetFileRowCountQuery('test-namespace', 'test-secret', 'test-bucket', file),
      { initialProps: { file: 'first.csv' }, wrapper: createWrapper().Wrapper },
    );
    await waitFor(() => expect(result.current.data?.rowCount).toBe(144));
    rerender({ file: 'second.csv' });
    expect(result.current.data).toBeUndefined();
    await waitFor(() => expect(result.current.data?.rowCount).toBe(250));
  });

  it('should remain disabled for separate datasets', () => {
    const { result } = renderHook(
      () =>
        useS3GetFileRowCountQuery(
          'test-namespace',
          'test-secret',
          'test-bucket',
          'data.csv',
          false,
        ),
      { wrapper: createWrapper().Wrapper },
    );
    expect(result.current.fetchStatus).toBe('idle');
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('useS3GetFileSchemaQuery', () => {
  it.each([
    { sample_rows: null, sample_size: null, parse_warnings: null },
    { sample_rows: [], sample_size: 0, parse_warnings: 0 },
    { sample_rows: Array.from({ length: 100 }, () => ['value']) },
    { sample_size: 100 },
    { parse_warnings: null },
    { parse_warnings: -1 },
  ])('should reject null, short, or partial sample metadata: %j', async (metadata) => {
    jest.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      headers: { get: () => null },
      blob: async () =>
        new Blob([
          JSON.stringify({
            data: {
              columns: [{ name: 'value', type: 'string', task_type: 'binary' }],
              ...metadata,
            },
          }),
        ]),
    } as unknown as Response);
    const { result } = renderHook(
      () => useS3GetFileSchemaQuery('ns', 'secret', 'bucket', 'data.csv'),
      { wrapper: createWrapper().Wrapper },
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.sample?.sampleRows ?? []).toEqual([]);
  });
  it.each([undefined, 0, 2])(
    'should preserve columns from a legacy schema response with parse_warnings %s',
    async (parseWarnings) => {
      const columns = [{ name: 'value', type: 'string', task_type: 'binary' }];
      jest.mocked(global.fetch).mockResolvedValueOnce({
        ok: true,
        headers: { get: () => null },
        blob: async () =>
          new Blob([JSON.stringify({ data: { columns, parse_warnings: parseWarnings } })]),
      } as unknown as Response);
      const { result } = renderHook(
        () => useS3GetFileSchemaQuery('ns', 'secret', 'bucket', 'data.csv'),
        { wrapper: createWrapper().Wrapper },
      );
      await waitFor(() => expect(result.current.data).toEqual(columns));
      expect(result.current.sample).toEqual({
        columns,
        sampleRows: [],
        sampleSize: 0,
        parseWarnings: parseWarnings ?? 0,
      });
    },
  );
  it('should refresh a preview reopened for a file replaced under the same key', async () => {
    let name = 'original';
    jest.mocked(global.fetch).mockImplementation(
      async () =>
        ({
          ok: true,
          headers: { get: () => null },
          blob: async () =>
            new Blob([
              JSON.stringify({
                data: {
                  columns: [{ name, type: 'string', task_type: 'binary' }],
                  sample_rows: Array.from({ length: 100 }, () => [name]),
                  sample_size: 100,
                  parse_warnings: 0,
                },
              }),
            ]),
        }) as unknown as Response,
    );
    const { Wrapper } = createWrapper();
    const usePreview = () => useS3GetFileSchemaQuery('ns', 'secret', 'bucket', 'data.csv', true);
    const first = renderHook(usePreview, { wrapper: Wrapper });
    await waitFor(() =>
      expect(first.result.current.sample?.sampleRows).toEqual(
        Array.from({ length: 100 }, () => ['original']),
      ),
    );
    first.unmount();
    name = 'replacement';
    const second = renderHook(usePreview, { wrapper: Wrapper });
    await waitFor(() =>
      expect(second.result.current.sample?.sampleRows).toEqual(
        Array.from({ length: 100 }, () => ['replacement']),
      ),
    );
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
  beforeEach(() => {
    jest.clearAllMocks();
    (global.fetch as jest.Mock).mockReset();
  });

  it('should be disabled when namespace is missing', () => {
    const { result } = renderHook(
      () => useS3GetFileSchemaQuery(undefined, 'test-secret', 'test-bucket', 'data.csv'),
      { wrapper: createWrapper().Wrapper },
    );

    expect(result.current.data).toEqual([]);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.fetchStatus).toBe('idle');
  });

  it('should be disabled when secretName is missing', () => {
    const { result } = renderHook(
      () => useS3GetFileSchemaQuery('test-namespace', undefined, 'test-bucket', 'data.csv'),
      { wrapper: createWrapper().Wrapper },
    );

    expect(result.current.data).toEqual([]);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.fetchStatus).toBe('idle');
  });

  it('should be disabled when key is missing', () => {
    const { result } = renderHook(
      () => useS3GetFileSchemaQuery('test-namespace', 'test-secret', 'test-bucket', undefined),
      { wrapper: createWrapper().Wrapper },
    );

    expect(result.current.data).toEqual([]);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.fetchStatus).toBe('idle');
  });

  it('should return bounded raw sample rows and clear them when the file changes', async () => {
    const response = {
      data: {
        columns: [{ name: 'value', type: 'string', task_type: 'binary' }],
        sample_rows: Array.from({ length: 100 }, () => ['001']),
        sample_size: 100,
        parse_warnings: 2,
      },
    };
    jest.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      headers: { get: () => null },
      blob: async () => new Blob([JSON.stringify(response)]),
    } as unknown as Response);
    const { result, rerender } = renderHook(
      ({ file }) => useS3GetFileSchemaQuery('ns', 'secret', 'bucket', file),
      {
        initialProps: { file: 'first.csv' },
        wrapper: createWrapper().Wrapper,
      },
    );
    await waitFor(() =>
      expect(result.current.sample?.sampleRows).toEqual(Array.from({ length: 100 }, () => ['001'])),
    );
    expect(result.current.sample?.sampleSize).toBe(100);
    expect(result.current.sample?.parseWarnings).toBe(2);
    rerender({ file: 'second.csv' });
    expect(result.current.sample?.sampleRows).toEqual([]);
    expect(result.current.data).toEqual([]);
  });

  it('should reject preview rows that do not match the schema width', async () => {
    const response = {
      data: {
        columns: [{ name: 'value', type: 'string', task_type: 'binary' }],
        sample_rows: Array.from({ length: 100 }, () => ['one', 'two']),
        sample_size: 100,
        parse_warnings: 0,
      },
    };
    jest.mocked(global.fetch).mockResolvedValueOnce({
      ok: true,
      headers: { get: () => null },
      blob: async () => new Blob([JSON.stringify(response)]),
    } as unknown as Response);
    const { result } = renderHook(
      () => useS3GetFileSchemaQuery('ns', 'secret', 'bucket', 'file.csv'),
      { wrapper: createWrapper().Wrapper },
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toContain('row and column counts do not match');
  });

  it('should construct URL with all parameters including bucket', async () => {
    const mockResponse = {
      data: {
        columns: [
          { name: 'id', type: 'integer' },
          { name: 'name', type: 'string' },
        ],
      },
    };

    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      headers: { get: () => null },
      blob: async () => new Blob([JSON.stringify(mockResponse)]),
    });

    renderHook(
      () => useS3GetFileSchemaQuery('test-namespace', 'test-secret', 'test-bucket', 'data.csv'),
      {
        wrapper: createWrapper().Wrapper,
      },
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/s3/files/data.csv?'),
        expect.anything(),
      );
    });

    const callUrl = (global.fetch as jest.Mock).mock.calls[0][0];
    expect(callUrl).toContain('namespace=test-namespace');
    expect(callUrl).toContain('secretName=test-secret');
    expect(callUrl).toContain('bucket=test-bucket');
    expect(callUrl).toContain('view=schema');
  });

  it('should omit bucket parameter when not provided', async () => {
    const mockResponse = {
      data: {
        columns: [{ name: 'id', type: 'integer' }],
      },
    };

    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      headers: { get: () => null },
      blob: async () => new Blob([JSON.stringify(mockResponse)]),
    });

    renderHook(
      () => useS3GetFileSchemaQuery('test-namespace', 'test-secret', undefined, 'data.csv'),
      {
        wrapper: createWrapper().Wrapper,
      },
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalled();
    });

    const callUrl = (global.fetch as jest.Mock).mock.calls[0][0];
    expect(callUrl).toContain('namespace=test-namespace');
    expect(callUrl).toContain('secretName=test-secret');
    expect(callUrl).not.toContain('bucket=');
    expect(callUrl).toContain('/s3/files/data.csv?');
    expect(callUrl).toContain('view=schema');
  });

  it('should parse response data correctly', async () => {
    /* eslint-disable camelcase -- matches API response field name */
    const mockColumns = [
      { name: 'id', type: 'integer', task_type: 'binary' },
      { name: 'name', type: 'string', task_type: 'multiclass' },
      { name: 'age', type: 'double', task_type: 'regression' },
      { name: 'status', type: 'string', task_type: 'binary', values: ['active', 'inactive'] },
    ];
    /* eslint-enable camelcase */

    const mockResponse = {
      data: {
        columns: mockColumns,
      },
    };

    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      headers: { get: () => null },
      blob: async () => new Blob([JSON.stringify(mockResponse)]),
    });

    const { result } = renderHook(
      () => useS3GetFileSchemaQuery('test-namespace', 'test-secret', 'test-bucket', 'data.csv'),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => {
      expect(result.current.data).toEqual(mockColumns);
    });
  });

  it('should refetch changed schema content for the same file key', async () => {
    /* eslint-disable camelcase -- matches API response field name */
    const firstColumns = [{ name: 'old_id', type: 'integer', task_type: 'binary' as const }];
    const secondColumns = [{ name: 'new_id', type: 'string', task_type: 'multiclass' as const }];
    /* eslint-enable camelcase */
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        headers: { get: () => null },
        blob: async () => new Blob([JSON.stringify({ data: { columns: firstColumns } })]),
      })
      .mockResolvedValueOnce({
        ok: true,
        headers: { get: () => null },
        blob: async () => new Blob([JSON.stringify({ data: { columns: secondColumns } })]),
      });

    const { result } = renderHook(
      () => useS3GetFileSchemaQuery('test-namespace', 'test-secret', 'test-bucket', 'data.csv'),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => expect(result.current.data).toEqual(firstColumns));
    await act(async () => {
      await result.current.refetch();
    });

    await waitFor(() => expect(result.current.data).toEqual(secondColumns));
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('should return empty array when response data is missing', async () => {
    const mockResponse = {
      data: {},
    };

    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      headers: { get: () => null },
      blob: async () => new Blob([JSON.stringify(mockResponse)]),
    });

    const { result } = renderHook(
      () => useS3GetFileSchemaQuery('test-namespace', 'test-secret', 'test-bucket', 'data.csv'),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => {
      expect(result.current.data).toEqual([]);
    });
  });

  it('should handle fetch errors properly', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      statusText: 'Not Found',
    });

    const { result } = renderHook(
      () => useS3GetFileSchemaQuery('test-namespace', 'test-secret', 'test-bucket', 'data.csv'),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => {
      expect(result.current.error).toBeTruthy();
    });

    expect(result.current.error?.message).toContain('Failed to fetch file');
  });

  it('should extract error message from API response', async () => {
    const mockErrorResponse = {
      error: {
        code: '400',
        message: 'only CSV files are supported (must have .csv extension)',
      },
    };

    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      statusText: 'Bad Request',
      json: async () => mockErrorResponse,
    });

    const { result } = renderHook(
      () => useS3GetFileSchemaQuery('test-namespace', 'test-secret', 'test-bucket', 'data.txt'),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => {
      expect(result.current.error).toBeTruthy();
    });

    expect(result.current.error?.message).toBe(
      'Failed to fetch file: only CSV files are supported (must have .csv extension)',
    );
  });

  it('should fall back to statusText when error response cannot be parsed', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      statusText: 'Internal Server Error',
      json: async () => {
        throw new Error('Invalid JSON');
      },
    });

    const { result } = renderHook(
      () => useS3GetFileSchemaQuery('test-namespace', 'test-secret', 'test-bucket', 'data.csv'),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => {
      expect(result.current.error).toBeTruthy();
    });

    expect(result.current.error?.message).toBe('Failed to fetch file: Internal Server Error');
  });

  it('should handle network errors', async () => {
    (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('Network error'));

    const { result } = renderHook(
      () => useS3GetFileSchemaQuery('test-namespace', 'test-secret', 'test-bucket', 'data.csv'),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => {
      expect(result.current.error).toBeTruthy();
    });

    expect(result.current.error?.message).toContain('Network error');
  });

  it('should not retry on error', async () => {
    (global.fetch as jest.Mock).mockRejectedValue(new Error('Fetch failed'));

    renderHook(
      () => useS3GetFileSchemaQuery('test-namespace', 'test-secret', 'test-bucket', 'data.csv'),
      {
        wrapper: createWrapper().Wrapper,
      },
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
  });

  it('should use correct query key', () => {
    const { Wrapper, queryClient } = createWrapper();
    const queryKey = ['files', 'test-namespace', 'test-secret', 'test-bucket', 'data.csv'];
    const s3JsonQueryKey = getS3JsonQueryKey('test-namespace', 'data.csv', {
      secretName: 'test-secret',
      bucket: 'test-bucket',
      view: 'schema',
    });
    queryClient.setQueryData(queryKey, {
      columns: [{ name: 'stale-column' }],
      sampleRows: [],
      sampleSize: 0,
      parseWarnings: 0,
    });
    queryClient.setQueryData(s3JsonQueryKey, { data: { columns: [] } });
    queryClient.setQueryData(
      ['files', 'test-namespace', 'test-secret', 'other-bucket', 'data.csv'],
      [{ name: 'unrelated-column' }],
    );

    const { result } = renderHook(
      () => useS3GetFileSchemaQuery('test-namespace', 'test-secret', 'test-bucket', 'data.csv'),
      { wrapper: Wrapper },
    );

    act(() => result.current.resetSchemaCache());

    expect(queryClient.getQueryData(queryKey)).toEqual({
      columns: [],
      sampleRows: [],
      sampleSize: 0,
      parseWarnings: 0,
    });
    expect(queryClient.getQueryState(s3JsonQueryKey)?.isInvalidated).toBe(true);
    expect(
      queryClient.getQueryData([
        'files',
        'test-namespace',
        'test-secret',
        'other-bucket',
        'data.csv',
      ]),
    ).toEqual([{ name: 'unrelated-column' }]);
  });

  it('should handle URL encoding for special characters in parameters', async () => {
    const mockResponse = {
      data: {
        columns: [{ name: 'id', type: 'integer' }],
      },
    };

    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      headers: { get: () => null },
      blob: async () => new Blob([JSON.stringify(mockResponse)]),
    });

    renderHook(
      () =>
        useS3GetFileSchemaQuery('test-namespace', 'test-secret', 'my-bucket', 'folder/my file.csv'),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalled();
    });

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/s3/files/folder%2Fmy%20file.csv?'),
      expect.objectContaining({ signal: expect.anything() }),
    );
    const callUrl = (global.fetch as jest.Mock).mock.calls[0][0];
    expect(callUrl).toContain('namespace=test-namespace');
    expect(callUrl).toContain('secretName=test-secret');
    expect(callUrl).toContain('bucket=my-bucket');
    expect(callUrl).toContain('view=schema');
  });
});

/* eslint-disable camelcase */
describe('AutomlModelSchema', () => {
  const validUnifiedModel: AutomlRawModelV35 = {
    name: 'WeightedEnsemble_L5_FULL',
    location: {
      predictor: 'WeightedEnsemble_L5_FULL/predictor.pkl',
      notebook: 'WeightedEnsemble_L5_FULL/notebooks/automl_predictor_notebook.ipynb',
      metrics: 'WeightedEnsemble_L5_FULL/metrics',
    },
    metrics: {
      test_data: { accuracy: 0.95, f1: 0.93 },
    },
  };

  const validTabularModelV34: AutomlRawTabularModelV34 = {
    name: 'WeightedEnsemble_L5_FULL',
    location: {
      predictor: 'WeightedEnsemble_L5_FULL/predictor.pkl',
      notebook: 'WeightedEnsemble_L5_FULL/automl_predictor_notebook.ipynb',
    },
    metrics: {
      test_data: { accuracy: 0.95, f1: 0.93 },
    },
  };

  const validTimeseriesModelV34: AutomlRawTimeseriesModelV34 = {
    name: 'TemporalFusionTransformer_FULL',
    base_model: 'TemporalFusionTransformer',
    location: {
      predictor: 'TemporalFusionTransformer_FULL/predictor.pkl',
      notebooks: 'TemporalFusionTransformer_FULL/notebooks',
      metrics: 'TemporalFusionTransformer_FULL/metrics',
    },
    metrics: {
      test_data: { mase: 1.2, rmse: 0.05 },
    },
  };

  it('should validate a unified 3.5 model', () => {
    const result = AutomlModelSchema.safeParse(validUnifiedModel);
    expect(result.success).toBe(true);
  });

  it('should validate a legacy tabular 3.4 model', () => {
    const result = AutomlModelSchema.safeParse(validTabularModelV34);
    expect(result.success).toBe(true);
  });

  it('should validate a legacy timeseries 3.4 model', () => {
    const result = AutomlModelSchema.safeParse(validTimeseriesModelV34);
    expect(result.success).toBe(true);
  });

  it('should accept optional model_directory', () => {
    const unifiedWithDir = {
      ...validUnifiedModel,
      location: { ...validUnifiedModel.location, model_directory: 'some/dir/' },
    };
    const tabularWithDir = {
      ...validTabularModelV34,
      location: { ...validTabularModelV34.location, model_directory: 'some/dir/' },
    };
    const timeseriesWithDir = {
      ...validTimeseriesModelV34,
      location: { ...validTimeseriesModelV34.location, model_directory: 'some/dir/' },
    };

    expect(AutomlModelSchema.safeParse(unifiedWithDir).success).toBe(true);
    expect(AutomlModelSchema.safeParse(tabularWithDir).success).toBe(true);
    expect(AutomlModelSchema.safeParse(timeseriesWithDir).success).toBe(true);
  });

  it('should reject a model missing required fields', () => {
    const invalid = { name: 'bad-model' };
    const result = AutomlModelSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });

  it('should accept a unified 3.5 model with extra fields like base_model', () => {
    const extended = {
      ...validUnifiedModel,
      base_model: 'gpt-4',
    };
    const result = AutomlModelSchema.safeParse(extended);
    expect(result.success).toBe(true);
  });

  it('should parse a v3.4 tabular model with extra metrics in location as v3.5', () => {
    const ambiguous = {
      ...validTabularModelV34,
      location: { ...validTabularModelV34.location, metrics: 'metrics' },
    };
    const result = AutomlModelSchema.safeParse(ambiguous);
    expect(result.success).toBe(true);
  });

  it('should reject non-numeric metric values', () => {
    const invalid = {
      ...validUnifiedModel,
      metrics: { test_data: { accuracy: 'high' } },
    };
    const result = AutomlModelSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });
});

describe('isRawTimeseriesModelV34', () => {
  it('should return true for a legacy timeseries model with notebooks plural', () => {
    const model: AutomlRawTimeseriesModelV34 = {
      name: 'TemporalFusionTransformer_FULL',
      base_model: 'TemporalFusionTransformer',
      location: {
        predictor: 'predictor.pkl',
        notebooks: 'notebooks',
        metrics: 'metrics',
      },
      metrics: { test_data: { mase: 1.2 } },
    };
    expect(isRawTimeseriesModelV34(model)).toBe(true);
  });

  it('should return false for a unified 3.5 model', () => {
    const model: AutomlRawModelV35 = {
      name: 'WeightedEnsemble_L5_FULL',
      location: {
        predictor: 'predictor.pkl',
        notebook: 'notebook.ipynb',
        metrics: 'metrics',
      },
      metrics: { test_data: { accuracy: 0.95 } },
    };
    expect(isRawTimeseriesModelV34(model)).toBe(false);
  });

  it('should return false for a legacy tabular model', () => {
    const model: AutomlRawTabularModelV34 = {
      name: 'WeightedEnsemble_L5_FULL',
      location: {
        predictor: 'predictor.pkl',
        notebook: 'notebook.ipynb',
      },
      metrics: { test_data: { accuracy: 0.95 } },
    };
    expect(isRawTimeseriesModelV34(model)).toBe(false);
  });
});

describe('isRawModelV35', () => {
  it('should return true for a unified 3.5 model', () => {
    const model: AutomlRawModelV35 = {
      name: 'WeightedEnsemble_L5_FULL',
      location: {
        predictor: 'predictor.pkl',
        notebook: 'notebook.ipynb',
        metrics: 'metrics',
      },
      metrics: { test_data: { accuracy: 0.95 } },
    };
    expect(isRawModelV35(model)).toBe(true);
  });

  it('should return false for a legacy timeseries model', () => {
    const model: AutomlRawTimeseriesModelV34 = {
      name: 'TemporalFusionTransformer_FULL',
      base_model: 'TemporalFusionTransformer',
      location: {
        predictor: 'predictor.pkl',
        notebooks: 'notebooks',
        metrics: 'metrics',
      },
      metrics: { test_data: { mase: 1.2 } },
    };
    expect(isRawModelV35(model)).toBe(false);
  });

  it('should return false when notebook + metrics present but base_model also exists', () => {
    const model = {
      name: 'WeightedEnsemble_L5_FULL',
      base_model: 'some-base',
      location: {
        predictor: 'predictor.pkl',
        notebook: 'notebook.ipynb',
        metrics: 'metrics',
      },
      metrics: { test_data: { accuracy: 0.95 } },
    };
    expect(isRawModelV35(model as AutomlRawModel)).toBe(false);
  });

  it('should return false for a legacy tabular model without metrics in location', () => {
    const model: AutomlRawTabularModelV34 = {
      name: 'WeightedEnsemble_L5_FULL',
      location: {
        predictor: 'predictor.pkl',
        notebook: 'notebook.ipynb',
      },
      metrics: { test_data: { accuracy: 0.95 } },
    };
    expect(isRawModelV35(model)).toBe(false);
  });
});
/* eslint-enable camelcase */

// jsdom's Blob lacks .text() — polyfill so fetchS3Json can decode streamed Blobs
Blob.prototype.text = function blobText() {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(this);
  });
};

/* eslint-disable camelcase */
describe('useModelEvaluationArtifactsQuery', () => {
  const mockFeatureImportance = {
    importance: { feature_a: 0.8, feature_b: 0.2 },
  };

  const mockFeatureImportanceWithUnavailableStatistics = {
    importance: { feature_a: 0.8, feature_b: null },
    stddev: { feature_a: null, feature_b: 0.1 },
    p_value: { feature_a: 0.2, feature_b: null },
    n: { feature_a: null, feature_b: 10 },
    p99_high: { feature_a: null, feature_b: 0.9 },
    p99_low: { feature_a: 0.1, feature_b: null },
  };

  const mockConfusionMatrix = {
    cat: { cat: 10, dog: 2 },
    dog: { cat: 1, dog: 15 },
  };

  const mockCurves = {
    task_type: 'multiclass',
    strategy: 'ovr',
    num_classes: 2,
    classes: ['cat', 'dog'],
    num_samples: 28,
    roc_curve: {
      auc_macro: 0.95,
      auc_weighted: 0.94,
      per_class: {
        cat: { auc: 0.96, fpr: [0, 1], tpr: [0, 1], thresholds: ['inf', 0.5], support: 14 },
        dog: { auc: 0.94, fpr: [0, 1], tpr: [0, 1], thresholds: ['inf', 0.5], support: 14 },
      },
    },
    precision_recall_curve: {
      average_precision_macro: 0.93,
      average_precision_weighted: 0.92,
      per_class: {
        cat: {
          average_precision: 0.94,
          precision: [1, 0.5],
          recall: [0, 1],
          thresholds: [0.5],
          baseline_precision: 0.5,
        },
        dog: {
          average_precision: 0.92,
          precision: [1, 0.5],
          recall: [0, 1],
          thresholds: [0.5],
          baseline_precision: 0.5,
        },
      },
    },
  };

  /**
   * Creates a mock fetch response that returns JSON parsed from a Blob,
   * matching the fetchS3Json → fetchS3File → fetch call chain.
   */
  const mockBlobJsonResponse = (data: unknown) => {
    const json = JSON.stringify(data);
    const encoded = new TextEncoder().encode(json);
    let done = false;
    return {
      ok: true,
      headers: new Headers({ 'Content-Length': String(encoded.byteLength) }),
      body: {
        getReader: () => ({
          read: async () => {
            if (done) {
              return { done: true, value: undefined };
            }
            done = true;
            return { done: false, value: encoded };
          },
        }),
      },
      blob: async () => ({ size: encoded.byteLength, text: async () => json }),
    };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (global.fetch as jest.Mock).mockReset();
  });

  it('should not get stuck loading for regression runs (isClassification=false)', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(mockBlobJsonResponse(mockFeatureImportance));

    const { result } = renderHook(
      () => useModelEvaluationArtifactsQuery('test-ns', 'models/best/', false),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.featureImportance).toEqual(mockFeatureImportance);
    expect(result.current.confusionMatrix).toBeUndefined();
    expect(result.current.curves).toBeUndefined();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('should preserve null values for unavailable feature importance statistics', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(
      mockBlobJsonResponse(mockFeatureImportanceWithUnavailableStatistics),
    );

    const { result } = renderHook(
      () => useModelEvaluationArtifactsQuery('test-ns', 'models/best/', false),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.featureImportance).toEqual(
      mockFeatureImportanceWithUnavailableStatistics,
    );
  });

  it('should load all artifacts for classification runs (isClassification=true)', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(mockBlobJsonResponse(mockFeatureImportance))
      .mockResolvedValueOnce(mockBlobJsonResponse(mockConfusionMatrix))
      .mockResolvedValueOnce(mockBlobJsonResponse(mockCurves));

    const { result } = renderHook(
      () => useModelEvaluationArtifactsQuery('test-ns', 'models/best/', true),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.featureImportance).toEqual(mockFeatureImportance);
    expect(result.current.confusionMatrix).toEqual(mockConfusionMatrix);
    expect(result.current.curves).toEqual(mockCurves);
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  it('should load binary curves data for binary classification runs', async () => {
    const mockBinaryCurves = {
      task_type: 'binary',
      positive_class: 1,
      num_samples: 100,
      num_positive: 50,
      num_negative: 50,
      roc_curve: { auc: 0.95, fpr: [0, 1], tpr: [0, 1], thresholds: ['inf', 0.5] },
      precision_recall_curve: {
        average_precision: 0.93,
        precision: [1, 0.5],
        recall: [0, 1],
        thresholds: [0.5],
        baseline_precision: 0.5,
      },
    };

    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(mockBlobJsonResponse(mockFeatureImportance))
      .mockResolvedValueOnce(mockBlobJsonResponse(mockConfusionMatrix))
      .mockResolvedValueOnce(mockBlobJsonResponse(mockBinaryCurves));

    const { result } = renderHook(
      () => useModelEvaluationArtifactsQuery('test-ns', 'models/best/', true),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.curves).toEqual(mockBinaryCurves);
    expect(result.current.curves?.task_type).toBe('binary');
  });

  it('should be disabled when namespace is missing', () => {
    const { result } = renderHook(
      () => useModelEvaluationArtifactsQuery(undefined, 'models/best/', true),
      { wrapper: createWrapper().Wrapper },
    );

    expect(result.current.isLoading).toBe(false);
    expect(result.current.featureImportance).toBeUndefined();
    expect(result.current.confusionMatrix).toBeUndefined();
    expect(result.current.curves).toBeUndefined();
  });

  it('should be disabled when modelDirectory is missing', () => {
    const { result } = renderHook(
      () => useModelEvaluationArtifactsQuery('test-ns', undefined, true),
      { wrapper: createWrapper().Wrapper },
    );

    expect(result.current.isLoading).toBe(false);
    expect(result.current.featureImportance).toBeUndefined();
    expect(result.current.confusionMatrix).toBeUndefined();
    expect(result.current.curves).toBeUndefined();
  });

  it('should reject curves with mismatched fpr/tpr array lengths', async () => {
    const invalidCurves = {
      task_type: 'binary',
      positive_class: 1,
      num_samples: 100,
      num_positive: 50,
      num_negative: 50,
      roc_curve: {
        auc: 0.95,
        fpr: [0, 0.5, 1],
        tpr: [0, 1],
        thresholds: ['inf', 0.5, 0.1],
      },
      precision_recall_curve: {
        average_precision: 0.93,
        precision: [1, 0.5],
        recall: [0, 1],
        thresholds: [0.5],
        baseline_precision: 0.5,
      },
    };

    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(mockBlobJsonResponse(mockFeatureImportance))
      .mockResolvedValueOnce(mockBlobJsonResponse(mockConfusionMatrix))
      .mockResolvedValueOnce(mockBlobJsonResponse(invalidCurves));

    const { result } = renderHook(
      () => useModelEvaluationArtifactsQuery('test-ns', 'models/best/', true),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.curves).toBeUndefined();
  });

  it('should reject curves with mismatched precision/recall array lengths', async () => {
    const invalidCurves = {
      task_type: 'binary',
      positive_class: 1,
      num_samples: 100,
      num_positive: 50,
      num_negative: 50,
      roc_curve: {
        auc: 0.95,
        fpr: [0, 1],
        tpr: [0, 1],
        thresholds: ['inf', 0.5],
      },
      precision_recall_curve: {
        average_precision: 0.93,
        precision: [1, 0.8, 0.5],
        recall: [0, 1],
        thresholds: [0.5],
        baseline_precision: 0.5,
      },
    };

    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(mockBlobJsonResponse(mockFeatureImportance))
      .mockResolvedValueOnce(mockBlobJsonResponse(mockConfusionMatrix))
      .mockResolvedValueOnce(mockBlobJsonResponse(invalidCurves));

    const { result } = renderHook(
      () => useModelEvaluationArtifactsQuery('test-ns', 'models/best/', true),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.curves).toBeUndefined();
  });

  it.each([
    {
      artifact: 'featureImportance',
      namespace: 'test-ns',
      modelDirectory: 'models/best/',
      isClassification: false,
      isTimeseries: false,
      responses: [{ importance: { feature_a: 'invalid' } }],
    },
    {
      artifact: 'confusionMatrix',
      namespace: 'test-ns',
      modelDirectory: 'models/best/',
      isClassification: true,
      isTimeseries: false,
      responses: [mockFeatureImportance, { cat: { cat: 'invalid' } }, mockCurves],
    },
    {
      artifact: 'backTesting',
      namespace: 'test-ns',
      modelDirectory: 'models/best/',
      isClassification: false,
      isTimeseries: true,
      responses: [{ model_name: 'invalid' }],
    },
  ])(
    'should reject malformed $artifact data without retrying',
    async ({ artifact, namespace, modelDirectory, isClassification, isTimeseries, responses }) => {
      responses.forEach((response) => {
        (global.fetch as jest.Mock).mockResolvedValueOnce(mockBlobJsonResponse(response));
      });

      const { result } = renderHook(
        () =>
          useModelEvaluationArtifactsQuery(
            namespace,
            modelDirectory,
            isClassification,
            isTimeseries,
          ),
        { wrapper: createWrapper().Wrapper },
      );

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(
        result.current[artifact as 'featureImportance' | 'confusionMatrix' | 'backTesting'],
      ).toBeUndefined();
      expect(global.fetch).toHaveBeenCalledTimes(responses.length);
    },
  );

  it.each(['importance', 'stddev', 'p_value', 'n', 'p99_high', 'p99_low'])(
    'should reject non-numeric values in %s',
    async (name) => {
      const invalidFeatureImportance = {
        importance: { feature_a: 0.8 },
        [name]: { feature_a: 'invalid' },
      };
      (global.fetch as jest.Mock).mockResolvedValueOnce(
        mockBlobJsonResponse(invalidFeatureImportance),
      );

      const { result } = renderHook(
        () => useModelEvaluationArtifactsQuery('test-ns', 'models/best/', false),
        { wrapper: createWrapper().Wrapper },
      );

      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      expect(result.current.featureImportance).toBeUndefined();
    },
  );

  it('should load back_testing.json for timeseries runs (isTimeseries=true)', async () => {
    const mockBackTesting = {
      schema_version: 1,
      model_name: 'Theta_FULL',
      prediction_length: 1,
      num_val_windows: 2,
      eval_metric: 'MASE',
      target: 'target',
      id_column: 'item_id',
      timestamp_column: 'timestamp',
      per_window_metrics: [
        {
          window_id: 0,
          test_start: '2025-12-08',
          test_end: '2025-12-14',
          metrics: { MASE: 0.39 },
        },
      ],
      series_analysis: {
        num_series_evaluated: 10,
        best_performer: {
          item_id: 'H1',
          avg_metrics: { MASE: 0.2 },
          windows: [],
        },
        worst_performer: {
          item_id: 'H2',
          avg_metrics: { MASE: 0.9 },
          windows: [],
        },
      },
    };

    // featureImportance, confusionMatrix, and curves are all disabled for timeseries
    (global.fetch as jest.Mock).mockResolvedValueOnce(mockBlobJsonResponse(mockBackTesting));

    const { result } = renderHook(
      () => useModelEvaluationArtifactsQuery('test-ns', 'models/best/', false, true),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.backTesting).toEqual(mockBackTesting);
    expect(result.current.confusionMatrix).toBeUndefined();
    expect(result.current.curves).toBeUndefined();
  });

  it('should not fetch back_testing.json for non-timeseries runs (isTimeseries=false)', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(mockBlobJsonResponse(mockFeatureImportance));

    const { result } = renderHook(
      () => useModelEvaluationArtifactsQuery('test-ns', 'models/best/', false, false),
      { wrapper: createWrapper().Wrapper },
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.backTesting).toBeUndefined();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});
/* eslint-enable camelcase */
