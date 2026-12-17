import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import * as z from 'zod';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { useS3FileFetchers } from '@odh-dashboard/autox-core/ui/hooks';
import { getS3FileSchemaQueryKey } from './useS3GetFileSchemaQuery';
import type { DatasetSample } from './useS3GetFileSchemaQuery';

type RowCountSnapshot = {
  rowCount: number;
  schemaRevision: number | undefined;
  etag?: string;
  verification: 'verified' | 'unverified';
};

const RowCountResponseSchema = z.object({
  data: z.object({
    // eslint-disable-next-line camelcase -- matches API response field name
    row_count: z.number().int().nonnegative(),
    etag: z.string().min(1).optional(),
  }),
});

export function useS3GetFileRowCountQuery(
  namespace?: string,
  secretName?: string,
  bucket?: string,
  key?: string,
  enabled = true,
): UseQueryResult<RowCountSnapshot, Error> {
  const { fetchS3Json } = useS3FileFetchers();
  const queryClient = useQueryClient();
  const needsSchemaRefresh = useRef(!enabled);
  const queryKey = useMemo(
    () => ['fileRowCount', namespace, secretName, bucket, key],
    [namespace, secretName, bucket, key],
  );
  useLayoutEffect(() => {
    if (!enabled) {
      needsSchemaRefresh.current = true;
      // Disabling a query alone does not abort it. Supersede this activation's work.
      void queryClient.cancelQueries({ queryKey, exact: true });
    }
  }, [enabled, queryClient, queryKey]);
  return useQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<RowCountSnapshot> => {
      if (!namespace || !secretName || !key) {
        throw new Error('Select a connection and CSV file to count rows');
      }
      // Separate → automatic must refresh its schema; ordinary count retries can reuse it.
      const schemaKey = getS3FileSchemaQueryKey(namespace, secretName, bucket, key);
      const schemaState = queryClient.getQueryState(schemaKey);
      if (
        schemaState &&
        (needsSchemaRefresh.current || !schemaState.data || schemaState.isInvalidated)
      ) {
        if (needsSchemaRefresh.current) {
          await queryClient.cancelQueries({ queryKey: schemaKey, exact: true });
        }
        signal.throwIfAborted();
        const schemaQuery = queryClient.getQueryCache().find({ queryKey: schemaKey, exact: true });
        // Await the query itself: refetchQueries skips paused requests and swallows errors.
        await schemaQuery?.fetch(undefined, { cancelRefetch: false });
        signal.throwIfAborted();
        needsSchemaRefresh.current = false;
      }
      // Bound version recovery to one retry so a frequently replaced file cannot cause a loop.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const sampleEtag = queryClient.getQueryData<DatasetSample>(schemaKey)?.etag;
        const schemaRevision = queryClient.getQueryState(schemaKey)?.dataUpdateCount;
        signal.throwIfAborted();
        const result = await fetchS3Json<unknown>(namespace, key, {
          signal,
          secretName,
          bucket,
          view: 'row-count',
          fresh: true,
        });
        const parsed = RowCountResponseSchema.safeParse(result);
        if (!parsed.success) {
          throw new Error('Unexpected API response: CSV row count is missing or invalid');
        }
        const { etag } = parsed.data.data;
        if (!sampleEtag || !etag || sampleEtag === etag) {
          return {
            rowCount: parsed.data.data.row_count,
            schemaRevision,
            etag,
            verification: sampleEtag && etag ? 'verified' : 'unverified',
          };
        }
        if (attempt === 0) {
          const schemaQuery = queryClient
            .getQueryCache()
            .find({ queryKey: schemaKey, exact: true });
          await schemaQuery?.fetch(undefined, { cancelRefetch: true });
          signal.throwIfAborted();
        }
      }
      throw new Error('The file changed while its rows were being counted. Retry row count.');
    },
    enabled: enabled && Boolean(namespace && secretName && key),
    // Always run the schema/count refresh on reactivation, including in standalone mode.
    staleTime: 0,
    // Returning to the form reuses the selected file snapshot until activation or an explicit retry.
    refetchOnMount: false,
    retry: false,
  });
}
