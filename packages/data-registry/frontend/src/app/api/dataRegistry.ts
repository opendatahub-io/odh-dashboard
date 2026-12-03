import * as z from 'zod';
import {
  APIOptions,
  handleRestFailures,
  restCREATE,
  restDELETE,
  restGET,
  restPATCH,
} from 'mod-arch-core';
import {
  StructuredAssetResponse,
  UnstructuredAssetResponse,
  AssetListResponse,
  ListVolumesResponse,
  ListNamespacesResponse,
  NamespaceResponse,
  CreateNamespaceRequest,
  CreateVolumeRequest,
  CreateGenericTableRequest,
  LabelListResponse,
  CreateLabelRequest,
  LabelResponse,
  ConnectionRef,
  LicenseType,
  MaturityType,
  PiiStatus,
  StructuredFormat,
  UnstructuredFormat,
  AssetResponse,
} from '~/app/types';
import { URL_PREFIX, BFF_API_VERSION } from '~/app/utilities/const';
import { connectionRefSchema } from '~/app/schemas/connection.schema';

const registryUrl = (path: string) => `${URL_PREFIX}/api/${BFF_API_VERSION}${path}`;

const schemaFieldSchema = z.object({
  name: z.string(),
  type: z.string(),
  description: z.string().optional(),
  nullable: z.boolean().optional(),
});

const assetResponseBaseSchema = {
  name: z.string(),
  uuid: z.string(),
  // eslint-disable-next-line camelcase
  storage_location: z.string().nullable().optional(),
  collection: z.string(),
  owner: z.string(),
  description: z.string().nullable().optional(),
  // eslint-disable-next-line camelcase
  created_at: z.string(),
  // eslint-disable-next-line camelcase
  updated_at: z.string(),
  columns: z.array(schemaFieldSchema).nullable().optional(),
  labels: z.array(z.string()).nullable().optional(),
  properties: z.record(z.string(), z.string()).nullable().optional(),
  // eslint-disable-next-line camelcase
  connection_ref: connectionRefSchema.nullable().optional(),
};

const structuredFormatSchema = z.enum([
  'iceberg',
  'parquet',
  'csv',
  'delta',
  'postgresql',
  'milvus',
  'other',
]);

const unstructuredFormatSchema = z.enum([
  'documents',
  'images',
  'audio',
  'video',
  'binary',
  'other',
]);

const structuredAssetResponseSchema = z
  .object({
    ...assetResponseBaseSchema,
    // eslint-disable-next-line camelcase
    asset_type: z.literal('table'),
    format: structuredFormatSchema,
  })
  .passthrough();

const unstructuredAssetResponseSchema = z
  .object({
    ...assetResponseBaseSchema,
    // eslint-disable-next-line camelcase
    asset_type: z.literal('volume'),
    format: unstructuredFormatSchema,
  })
  .passthrough();

const listVolumesResponseSchema = z.object({
  volumes: z.array(unstructuredAssetResponseSchema),
});

const assetListResponseSchema = z.object({
  assets: z.array(structuredAssetResponseSchema),
});

const movedAssetResponseSchema = z.union([
  structuredAssetResponseSchema,
  unstructuredAssetResponseSchema,
]);

const namespaceSchema = z.array(z.string()).min(1).max(1);

const namespaceResponseSchema = z.object({
  namespace: namespaceSchema,
  properties: z.record(z.string(), z.string()),
});

const updateNamespacePropertiesResponseSchema = z.object({
  updated: z.array(z.string()),
  removed: z.array(z.string()),
  missing: z.array(z.string()),
});

const listNamespacesResponseSchema = z.object({
  namespaces: z.array(namespaceSchema),
});

const labelListResponseSchema = z.object({
  labels: z.array(z.string()),
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const getRegistryError = (
  value: unknown,
): { code?: number | string; message: string } | undefined => {
  if (typeof value === 'string' && value.trim()) {
    try {
      return getRegistryError(JSON.parse(value));
    } catch {
      return undefined;
    }
  }
  if (!isRecord(value)) {
    return undefined;
  }

  const error = isRecord(value.error) ? value.error : undefined;
  const errorMessage = typeof error?.message === 'string' ? error.message : undefined;
  if (errorMessage) {
    const errorCodeValue = error?.code;
    const errorCode =
      typeof errorCodeValue === 'number' || typeof errorCodeValue === 'string'
        ? errorCodeValue
        : undefined;
    return { code: errorCode, message: errorMessage };
  }
  if (typeof value.status_code === 'number' && typeof value.detail === 'string') {
    return { code: value.status_code, message: value.detail };
  }
  return undefined;
};

/**
 * The Data Registry proxy returns its upstream error envelope even for non-2xx responses.
 * Normalize that envelope before passing it to mod-arch-core so handleRestFailures remains the
 * single place that creates the error surfaced to callers.
 */
const handleRegistryRequest = <T>(request: Promise<T>): Promise<T> =>
  handleRestFailures(
    request.then((response) => {
      const registryError = getRegistryError(response);
      if (registryError) {
        const code = registryError.code === undefined ? '' : `status code ${registryError.code}: `;
        return Promise.reject({
          error: {
            code: String(registryError.code ?? 'UNKNOWN'),
            message: `${code}${registryError.message}`,
          },
        });
      }
      return response;
    }),
  );

const parseResponse = <T>(response: unknown, schema: z.ZodType<T>, endpoint: string): T => {
  const result = schema.safeParse(response);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join('.') : 'response';
        return `${path}: ${issue.message}`;
      })
      .join('; ');
    throw new Error(`Data Registry response validation failed for ${endpoint}: ${issues}`);
  }
  return result.data;
};

const get = async <T>(path: string, opts: APIOptions = {}, schema?: z.ZodType<T>): Promise<T> => {
  const response = await handleRegistryRequest(restGET<T>('', registryUrl(path), {}, opts));
  return schema ? parseResponse(response, schema, registryUrl(path)) : response;
};

const create = async <T>(
  path: string,
  data: Record<string, unknown>,
  opts: APIOptions = {},
  schema?: z.ZodType<T>,
): Promise<T> => {
  const response = await handleRegistryRequest(
    restCREATE<T>('', registryUrl(path), data, {}, opts),
  );
  return schema ? parseResponse(response, schema, registryUrl(path)) : response;
};

const patch = (path: string, data: Record<string, unknown>, opts: APIOptions = {}): Promise<void> =>
  handleRegistryRequest(
    restPATCH<unknown>('', registryUrl(path), data, {}, { ...opts, parseJSON: false }),
  ).then(() => undefined);

const remove = (path: string, opts: APIOptions = {}): Promise<void> =>
  handleRegistryRequest(
    restDELETE<unknown>('', registryUrl(path), {}, {}, { ...opts, parseJSON: false }),
  ).then(() => undefined);

const encodedPath = (...parts: string[]): string => parts.map(encodeURIComponent).join('/');

const asRequestBody = (data: object): Record<string, unknown> => ({ ...data });

const getErrorCode = (error: unknown): number | undefined => {
  if (!(error instanceof Error)) {
    return undefined;
  }
  const match = error.message.match(/(?:status code|status|code)\D+(\d{3})\b/i);
  return match ? Number(match[1]) : undefined;
};

// Collections (namespaces)

export const fetchCollections = (
  project: string,
  opts: APIOptions = {},
): Promise<ListNamespacesResponse> =>
  get(`/${encodedPath(project)}/namespaces`, opts, listNamespacesResponseSchema);

export const fetchCollectionDetails = (
  project: string,
  collection: string,
  opts: APIOptions = {},
): Promise<NamespaceResponse> =>
  get(
    `/${encodedPath(project)}/namespaces/${encodedPath(collection)}`,
    opts,
    namespaceResponseSchema,
  );

export const createCollection = (
  project: string,
  data: CreateNamespaceRequest,
  opts: APIOptions = {},
): Promise<NamespaceResponse> =>
  create(`/${encodedPath(project)}/namespaces`, asRequestBody(data), opts);

export const deleteCollection = (
  project: string,
  collection: string,
  opts: APIOptions = {},
): Promise<void> => remove(`/${encodedPath(project)}/namespaces/${encodedPath(collection)}`, opts);

export const renameCollection = (
  project: string,
  collection: string,
  newNamespace: string,
  opts: APIOptions = {},
): Promise<NamespaceResponse> =>
  create(
    `/${encodedPath(project)}/namespaces/${encodedPath(collection)}/rename`,
    asRequestBody({ newNamespace: [newNamespace] }),
    opts,
    namespaceResponseSchema,
  );

export type UpdateCollectionPropertiesRequest = {
  updates?: Record<string, string>;
  removals?: string[];
};

export const updateCollectionProperties = (
  project: string,
  collection: string,
  data: UpdateCollectionPropertiesRequest,
  opts: APIOptions = {},
): Promise<{ updated: string[]; removed: string[]; missing: string[] }> =>
  create(
    `/${encodedPath(project)}/namespaces/${encodedPath(collection)}/properties`,
    asRequestBody(data),
    opts,
    updateNamespacePropertiesResponseSchema,
  );

export const moveAsset = (
  project: string,
  collection: string,
  name: string,
  destinationNamespace: string,
  opts: APIOptions = {},
): Promise<AssetResponse> =>
  create(
    `/${encodedPath(project)}/namespaces/${encodedPath(collection)}/assets/${encodeURIComponent(
      name,
    )}/move`,
    asRequestBody({ destinationNamespace: [destinationNamespace] }),
    opts,
    movedAssetResponseSchema,
  );

// Assets (generic tables)

export const fetchAssets = (
  project: string,
  collection: string,
  opts: APIOptions = {},
): Promise<AssetListResponse> =>
  get(
    `/${encodedPath(project)}/namespaces/${encodedPath(collection)}/generic-tables`,
    opts,
    assetListResponseSchema,
  );

export const fetchGenericTable = (
  project: string,
  collection: string,
  name: string,
  opts: APIOptions = {},
): Promise<StructuredAssetResponse> =>
  get(
    `/${encodedPath(project)}/namespaces/${encodedPath(
      collection,
    )}/generic-tables/${encodeURIComponent(name)}`,
    opts,
    structuredAssetResponseSchema,
  );

export const deleteGenericTable = (
  project: string,
  collection: string,
  name: string,
  opts: APIOptions = {},
): Promise<void> =>
  remove(
    `/${encodedPath(project)}/namespaces/${encodedPath(
      collection,
    )}/generic-tables/${encodeURIComponent(name)}`,
    opts,
  );

// Volumes

export const fetchVolumes = (
  project: string,
  collection: string,
  opts: APIOptions = {},
): Promise<ListVolumesResponse> =>
  get(
    `/${encodedPath(project)}/namespaces/${encodedPath(collection)}/volumes`,
    opts,
    listVolumesResponseSchema,
  );

export const createVolume = (
  project: string,
  collection: string,
  data: CreateVolumeRequest,
  opts: APIOptions = {},
): Promise<UnstructuredAssetResponse> =>
  create(
    `/${encodedPath(project)}/namespaces/${encodedPath(collection)}/volumes`,
    asRequestBody(data),
    opts,
    unstructuredAssetResponseSchema,
  );

export const fetchVolume = (
  project: string,
  collection: string,
  name: string,
  opts: APIOptions = {},
): Promise<UnstructuredAssetResponse> =>
  get(
    `/${encodedPath(project)}/namespaces/${encodedPath(collection)}/volumes/${encodeURIComponent(
      name,
    )}`,
    opts,
    unstructuredAssetResponseSchema,
  );

export const deleteVolume = (
  project: string,
  collection: string,
  name: string,
  opts: APIOptions = {},
): Promise<void> =>
  remove(
    `/${encodedPath(project)}/namespaces/${encodedPath(collection)}/volumes/${encodeURIComponent(
      name,
    )}`,
    opts,
  );

// Generic tables (structured assets)

export const createGenericTable = (
  project: string,
  collection: string,
  data: CreateGenericTableRequest,
  opts: APIOptions = {},
): Promise<StructuredAssetResponse> =>
  create(
    `/${encodedPath(project)}/namespaces/${encodedPath(collection)}/generic-tables`,
    asRequestBody(data),
    opts,
    structuredAssetResponseSchema,
  );

// Update assets

export type UpdateGenericTableRequest = {
  description?: string;
  format?: StructuredFormat;
  storage_location?: string | null;
  connection_ref?: ConnectionRef | null;
  purpose?: string | null;
  license?: LicenseType | null;
  maturity?: MaturityType | null;
  domain?: string | null;
  pii?: PiiStatus | null;
  add_labels?: string[];
  remove_labels?: string[];
  remove_properties?: string[];
  schema_fields?: { name: string; type: string; description?: string; nullable?: boolean }[];
  properties?: Record<string, string>;
};

export const updateGenericTable = async (
  project: string,
  collection: string,
  name: string,
  data: UpdateGenericTableRequest,
  opts: APIOptions = {},
): Promise<void> =>
  patch(
    `/${encodedPath(project)}/namespaces/${encodedPath(
      collection,
    )}/generic-tables/${encodeURIComponent(name)}`,
    asRequestBody(data),
    opts,
  );

export type UpdateVolumeRequest = {
  description?: string;
  format?: UnstructuredFormat;
  storage_location?: string | null;
  connection_ref?: ConnectionRef | null;
  purpose?: string | null;
  license?: LicenseType | null;
  maturity?: MaturityType | null;
  domain?: string | null;
  pii?: PiiStatus | null;
  add_labels?: string[];
  remove_labels?: string[];
  remove_properties?: string[];
  properties?: Record<string, string>;
};

export const updateVolume = async (
  project: string,
  collection: string,
  name: string,
  data: UpdateVolumeRequest,
  opts: APIOptions = {},
): Promise<void> =>
  patch(
    `/${encodedPath(project)}/namespaces/${encodedPath(collection)}/volumes/${encodeURIComponent(
      name,
    )}`,
    asRequestBody(data),
    opts,
  );

// Labels

export const fetchLabels = (project: string, opts: APIOptions = {}): Promise<LabelListResponse> =>
  get(`/${encodedPath(project)}/labels`, opts, labelListResponseSchema);

export const createLabel = (
  project: string,
  data: CreateLabelRequest,
  opts: APIOptions = {},
): Promise<LabelResponse> => create(`/${encodedPath(project)}/labels`, asRequestBody(data), opts);

export const deleteLabel = (project: string, label: string, opts: APIOptions = {}): Promise<void> =>
  remove(`/${encodedPath(project)}/labels/${encodeURIComponent(label)}`, opts);

// Error type guards

export const is503Error = (error: unknown): boolean =>
  getErrorCode(error) === 503 ||
  (error instanceof Error && error.message.toLowerCase().includes('service unavailable'));

export const is403Error = (error: unknown): boolean =>
  getErrorCode(error) === 403 ||
  (error instanceof Error && /access (?:denied|forbidden)/i.test(error.message));

export const isConflictError = (error: unknown): boolean =>
  getErrorCode(error) === 409 ||
  (error instanceof Error && /(?:already exists|conflict|not empty)/i.test(error.message));

export const isMissingRouteError = (error: unknown): boolean =>
  error instanceof Error && getErrorCode(error) === 404 && !/does not exist/i.test(error.message);

export const isNotFoundError = (error: unknown): boolean => getErrorCode(error) === 404;

export const isConnectionError = (error: unknown): boolean =>
  error instanceof Error &&
  (error.message.includes('NetworkError') ||
    error.message.includes('Failed to fetch') ||
    error.message.toLowerCase().includes('network') ||
    error.message === 'Error communicating with server');
