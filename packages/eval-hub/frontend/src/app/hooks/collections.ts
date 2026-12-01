import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import {
  deleteCollection,
  getCollectionImportAccess,
  getCollections,
  importCollection,
  patchCollection,
} from '~/app/api/k8s';
import type {
  CollectionPatchOperation,
  CollectionFilterParams,
  CollectionScope,
  CollectionSortBy,
  CollectionsListResponse,
  Collection,
  ImportCollectionResponse,
  ListCollectionsParams,
} from '~/app/types';

export const collectionsQueryKeyPrefix = (namespace: string) =>
  ['evalhub', 'collections', namespace] as const;

export const collectionsQueryKey = (
  namespace: string,
  scope?: CollectionScope,
  limit?: number,
  sortBy?: CollectionSortBy,
  filters?: CollectionFilterParams,
  offset?: number,
) =>
  [
    ...collectionsQueryKeyPrefix(namespace),
    scope ?? 'all',
    // An undefined limit is the BFF fetch-all mode and must cache separately from any
    // explicit page-size limit.
    limit ?? 'all',
    offset ?? 0,
    sortBy ?? 'default',
    filters?.domains ?? [],
    filters?.industries ?? [],
    filters?.evaluationTargets ?? [],
  ] as const;

/**
 * Reads collections for the current tenant. The namespace identifies the
 * tenant in the BFF request; the BFF forwards it to EvalHub as X-Tenant.
 * The optional scope then narrows which collections are returned within that
 * tenant context (for example, tenant or system collections).
 * An undefined limit requests the BFF fetch-all mode, which aggregates every
 * upstream page up to an item cap.
 */
export const useCollectionsQuery = (
  namespace: string,
  scope?: CollectionScope,
  limit?: number,
  sortBy: CollectionSortBy | undefined = scope === 'system' ? 'curation_order' : undefined,
  filters?: CollectionFilterParams,
  offset?: number,
): UseQueryResult<CollectionsListResponse, Error> =>
  useQuery<CollectionsListResponse, Error>({
    queryKey: collectionsQueryKey(namespace, scope, limit, sortBy, filters, offset),
    queryFn: ({ signal }) => {
      const params: ListCollectionsParams = { namespace, scope, sortBy, ...filters };
      if (limit != null) {
        params.limit = limit;
      }
      if (offset != null) {
        params.offset = offset;
      }
      return getCollections('', params)({ signal });
    },
    // Keep the current page visible while a changed filter, sort, or pagination key is fetching.
    // The gallery uses isFetching to show a localized loading spinner over these results.
    placeholderData: (previousData) => previousData,
    // A create/clone flow navigates back to this page after writing directly through the API.
    // Always refresh on mount so a cached collection list cannot hide the newly saved suite.
    refetchOnMount: 'always',
    enabled: Boolean(namespace),
  });

/**
 * Deletes a tenant-owned collection in the current tenant context. The
 * collection ID is resolved together with the namespace, so a collection from
 * another tenant cannot be targeted by changing only the ID. After deletion,
 * every cached collection query for the namespace is refreshed, including
 * queries with different scopes or page sizes.
 */
export const useDeleteCollectionMutation = (
  namespace: string,
): UseMutationResult<void, Error, string> => {
  const queryClient = useQueryClient();

  return useMutation<void, Error, string>({
    mutationKey: ['evalhub', 'collections', 'delete', namespace],
    mutationFn: (collectionId) => {
      if (!namespace) {
        return Promise.reject(new Error('Namespace is required to delete a collection'));
      }
      return deleteCollection('', namespace, collectionId)({});
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: collectionsQueryKeyPrefix(namespace) }),
  });
};

export type PatchCollectionVariables = {
  collectionId: string;
  operations: CollectionPatchOperation[];
};

/**
 * Applies JSON Patch operations to a tenant-owned collection in the current
 * tenant context. The namespace is forwarded to the BFF and becomes EvalHub's
 * X-Tenant header; the collection ID identifies the resource within that
 * tenant. After the patch succeeds, every cached collection query for the
 * namespace is refreshed.
 */
export const usePatchCollectionMutation = (
  namespace: string,
): UseMutationResult<Collection, Error, PatchCollectionVariables> => {
  const queryClient = useQueryClient();

  return useMutation<Collection, Error, PatchCollectionVariables>({
    mutationKey: ['evalhub', 'collections', 'patch', namespace],
    mutationFn: ({ collectionId, operations }) => {
      if (!namespace) {
        return Promise.reject(new Error('Namespace is required to patch a collection'));
      }
      return patchCollection('', namespace, collectionId, operations)({});
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: collectionsQueryKeyPrefix(namespace) }),
  });
};

/**
 * Imports a collection from raw YAML/JSON file content. The BFF parses,
 * validates, and creates the collection in one action, returning the created
 * collection plus advisory warnings. After success, every cached collection
 * query for the namespace is refreshed so the gallery and collision checks
 * see the new collection.
 */
export const useImportCollectionMutation = (
  namespace: string,
): UseMutationResult<ImportCollectionResponse, Error, string> => {
  const queryClient = useQueryClient();

  return useMutation<ImportCollectionResponse, Error, string>({
    mutationKey: ['evalhub', 'collections', 'import', namespace],
    mutationFn: (content) => {
      if (!namespace) {
        return Promise.reject(new Error('Namespace is required to import a collection'));
      }
      return importCollection('', namespace, content)({});
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: collectionsQueryKeyPrefix(namespace) }),
    // A failed import (e.g. a server-side name conflict with a collection
    // created after the list loaded) still needs a fresh list so the
    // collision check and suggested-name recovery see current names.
    onError: () =>
      queryClient.invalidateQueries({ queryKey: collectionsQueryKeyPrefix(namespace) }),
  });
};

/**
 * Reports whether the current user may create (import) collections in the
 * namespace, via a BFF SubjectAccessReview. When the check itself fails the
 * query errors; callers should fall back to showing the import entry point
 * (the server still enforces RBAC on submission).
 */
export const useCanImportCollections = (namespace: string): UseQueryResult<boolean, Error> =>
  useQuery<boolean, Error>({
    queryKey: ['evalhub', 'collections', 'import-access', namespace],
    queryFn: ({ signal }) =>
      getCollectionImportAccess('', namespace)({ signal }).then((response) => response.allowed),
    // The answer only changes with RBAC changes; avoid refetch churn.
    staleTime: 5 * 60 * 1000,
    retry: false,
    enabled: Boolean(namespace),
  });
