import {
  APIOptions,
  handleRestFailures,
  UserSettings,
  isModArchResponse,
  restCREATE,
  restDELETE,
  restGET,
  restPATCH,
} from 'mod-arch-core';
import { BFF_API_VERSION, URL_PREFIX } from '~/app/utilities/const';
import {
  Collection,
  CollectionBenchmark,
  CollectionPatchOperation,
  CloneCollectionRequest,
  CollectionsListResponse,
  CollectionGenerationRequest,
  CollectionGenerationResource,
  EvalHubCRStatus,
  EvalHubHealthResponse,
  CreateEvaluationJobRequest,
  CreateEvaluationJobResponse,
  HardwareProfileValidationRequest,
  HardwareProfileValidationResponse,
  CreateCollectionRequest,
  EvaluationJob,
  EvaluationJobsResponse,
  EvaluationJobsResult,
  InferenceServicesResponse,
  ImportCollectionAccessResponse,
  ImportCollectionResponse,
  InfoResponse,
  ListCollectionsParams,
  ListEvaluationJobsParams,
  NamespaceKind,
  Provider,
  ProviderBenchmark,
  ProvidersResponse,
  VerifyConnectionRequest,
  VerifyConnectionResponse,
} from '~/app/types';

const isValidCollectionBenchmark = (b: unknown): b is CollectionBenchmark =>
  b != null &&
  typeof b === 'object' &&
  'id' in b &&
  typeof b.id === 'string' &&
  b.id.trim().length > 0 &&
  (!('weight' in b) ||
    (typeof b.weight === 'number' && Number.isFinite(b.weight) && b.weight >= 0));

const validateCollection = (data: unknown): void => {
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid collection: expected an object');
  }
  if (!('name' in data) || typeof data.name !== 'string' || data.name.length === 0) {
    throw new Error('Invalid collection: missing or empty name');
  }
  if (!('resource' in data) || !data.resource || typeof data.resource !== 'object') {
    throw new Error('Invalid collection: missing resource');
  }
  if (!('id' in data.resource) || typeof data.resource.id !== 'string') {
    throw new Error('Invalid collection: missing resource.id');
  }
  if ('benchmarks' in data && data.benchmarks != null) {
    if (!Array.isArray(data.benchmarks)) {
      throw new Error('Invalid collection: benchmarks is not an array');
    }
    if (data.benchmarks.some((benchmark) => !isValidCollectionBenchmark(benchmark))) {
      throw new Error('Invalid collection: benchmarks contains an invalid entry');
    }
  }
};

const validateEvaluationJob = (data: unknown): void => {
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid evaluation job: missing results');
  }
  if (!('results' in data) || !data.results || typeof data.results !== 'object') {
    throw new Error('Invalid evaluation job: missing results');
  }
  if (
    'benchmarks' in data.results &&
    data.results.benchmarks != null &&
    !Array.isArray(data.results.benchmarks)
  ) {
    throw new Error('Invalid evaluation job: results.benchmarks is not an array');
  }
};

const isString = (v: unknown): v is string => typeof v === 'string';

const sanitizeStringArray = (value: unknown): string[] | undefined =>
  Array.isArray(value) ? value.filter(isString) : undefined;

const sanitizeOptionalString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const sanitizeCollection = (c: Collection): Collection => ({
  ...c,
  category: sanitizeOptionalString(c.category),
  tags: sanitizeStringArray(c.tags),
  domains: sanitizeStringArray(c.domains),
  tasks: sanitizeStringArray(c.tasks),
  modalities: sanitizeStringArray(c.modalities),
  industries: sanitizeStringArray(c.industries),
  // eslint-disable-next-line camelcase
  evaluation_targets: sanitizeStringArray(c.evaluation_targets),
  benchmarks: Array.isArray(c.benchmarks)
    ? c.benchmarks.filter(isValidCollectionBenchmark)
    : undefined,
});

const isValidProviderItem = (p: unknown): p is Provider =>
  p != null &&
  typeof p === 'object' &&
  'resource' in p &&
  p.resource != null &&
  typeof p.resource === 'object' &&
  'id' in p.resource &&
  typeof p.resource.id === 'string' &&
  'name' in p &&
  typeof p.name === 'string';

const isValidProviderBenchmark = (b: unknown): b is ProviderBenchmark =>
  b != null &&
  typeof b === 'object' &&
  'id' in b &&
  typeof b.id === 'string' &&
  'name' in b &&
  typeof b.name === 'string';

const isValidCollectionItem = (c: unknown): c is Collection =>
  c != null &&
  typeof c === 'object' &&
  'resource' in c &&
  c.resource != null &&
  typeof c.resource === 'object' &&
  'id' in c.resource &&
  typeof c.resource.id === 'string' &&
  'name' in c &&
  typeof c.name === 'string';

const sanitizeProviders = (items: unknown[]): Provider[] =>
  items.filter(isValidProviderItem).map((p) => ({
    ...p,
    benchmarks: Array.isArray(p.benchmarks)
      ? p.benchmarks.filter(isValidProviderBenchmark).map((b) => ({
          ...b,
          metrics: Array.isArray(b.metrics) ? b.metrics.filter(isString) : undefined,
        }))
      : undefined,
  }));

const sanitizeCollectionItems = (items: unknown[]): Collection[] =>
  items.filter(isValidCollectionItem).map(sanitizeCollection);

export const getUser =
  (hostPath: string) =>
  (opts: APIOptions): Promise<UserSettings> =>
    handleRestFailures(
      restGET(hostPath, `${URL_PREFIX}/api/${BFF_API_VERSION}/user`, {}, opts),
    ).then((response) => {
      if (isModArchResponse<UserSettings>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const getNamespaces =
  (hostPath: string) =>
  (opts: APIOptions): Promise<NamespaceKind[]> =>
    handleRestFailures(
      restGET(hostPath, `${URL_PREFIX}/api/${BFF_API_VERSION}/namespaces`, {}, opts),
    ).then((response) => {
      if (isModArchResponse<NamespaceKind[]>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const getEvalHubCRStatus =
  (hostPath: string, namespace: string) =>
  (opts: APIOptions): Promise<EvalHubCRStatus | null> =>
    handleRestFailures(
      restGET(hostPath, `${URL_PREFIX}/api/${BFF_API_VERSION}/evalhub/status`, { namespace }, opts),
    ).then((response) => {
      if (isModArchResponse<EvalHubCRStatus | null>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const getEvalHubHealth =
  (hostPath: string, namespace?: string) =>
  (opts: APIOptions): Promise<EvalHubHealthResponse> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evalhub/health`,
        namespace ? { namespace } : {},
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<EvalHubHealthResponse>(response)) {
        return response.data;
      }
      throw new Error('Invalid health response format');
    });

export const getInfo =
  (hostPath: string, namespace: string) =>
  (opts: APIOptions): Promise<InfoResponse> =>
    handleRestFailures(
      restGET(hostPath, `${URL_PREFIX}/api/${BFF_API_VERSION}/info`, { namespace }, opts),
    ).then((response) => {
      if (isModArchResponse<InfoResponse>(response)) {
        return response.data;
      }
      throw new Error('Invalid info response format');
    });

export const validateHardwareProfiles =
  (hostPath: string, namespace: string, request: HardwareProfileValidationRequest) =>
  (opts: APIOptions): Promise<HardwareProfileValidationResponse> =>
    handleRestFailures(
      restCREATE(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/hardwareprofiles/validate`,
        request,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<HardwareProfileValidationResponse>(response)) {
        return response.data;
      }
      throw new Error('Invalid HardwareProfiles validation response format');
    });

export const getEvaluationJobs =
  (hostPath: string, params?: ListEvaluationJobsParams) =>
  (opts: APIOptions): Promise<EvaluationJobsResult> => {
    const queryParams: Record<string, string> = {};
    if (params?.namespace) {
      queryParams.namespace = params.namespace;
    }
    if (params?.limit != null) {
      queryParams.limit = String(params.limit);
    }
    if (params?.offset != null) {
      queryParams.offset = String(params.offset);
    }
    if (params?.status) {
      queryParams.status = params.status;
    }
    if (params?.name) {
      queryParams.name = params.name;
    }
    if (params?.tags) {
      queryParams.tags = params.tags;
    }

    return handleRestFailures(
      restGET(hostPath, `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/jobs`, queryParams, {
        ...opts,
        headers: {
          ...opts.headers,
          // The list changes immediately after a run is created. Do not let the browser reuse
          // a pre-create response.
          'Cache-Control': 'no-cache',
        },
      }),
    ).then((response) => {
      if (isModArchResponse<EvaluationJobsResponse | EvaluationJob[]>(response)) {
        const { data, metadata } = response;
        const jobs = Array.isArray(data) ? data : data.items;
        const metadataTotal = metadata?.total_count;
        const totalCount =
          typeof metadataTotal === 'number'
            ? metadataTotal
            : !Array.isArray(data) && typeof data.total_count === 'number'
              ? data.total_count
              : jobs.length;
        return { jobs, totalCount, truncated: metadata?.truncated === true };
      }
      throw new Error('Invalid response format');
    });
  };

export const getEvaluationJob =
  (hostPath: string, namespace: string, jobId: string) =>
  (opts: APIOptions): Promise<EvaluationJob> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/jobs/${encodeURIComponent(jobId)}`,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<EvaluationJob>(response)) {
        const { data } = response;
        validateEvaluationJob(data);
        return data;
      }
      throw new Error('Invalid response format');
    });

export const cancelEvaluationJob =
  (hostPath: string, namespace: string, jobId: string) =>
  (opts: APIOptions): Promise<void> =>
    handleRestFailures(
      restDELETE(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/jobs/${encodeURIComponent(jobId)}`,
        {},
        { namespace },
        opts,
      ),
    ).then(() => undefined);

export const deleteEvaluationJob =
  (hostPath: string, namespace: string, jobId: string) =>
  (opts: APIOptions): Promise<void> =>
    handleRestFailures(
      restDELETE(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/jobs/${encodeURIComponent(jobId)}`,
        {},
        // eslint-disable-next-line camelcase
        { namespace, hard_delete: 'true' },
        opts,
      ),
    ).then(() => undefined);

export const getCollection =
  (hostPath: string, namespace: string, collectionId: string) =>
  (opts: APIOptions): Promise<Collection> => {
    if (!collectionId) {
      return Promise.reject(new Error('Collection ID must not be empty'));
    }
    return handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/collections/${encodeURIComponent(
          collectionId,
        )}`,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<Collection>(response)) {
        validateCollection(response.data);
        return sanitizeCollection(response.data);
      }
      throw new Error('Invalid response format');
    });
  };

export const deleteCollection =
  (hostPath: string, namespace: string, collectionId: string) =>
  (opts: APIOptions): Promise<void> => {
    if (!collectionId) {
      return Promise.reject(new Error('Collection ID must not be empty'));
    }
    return handleRestFailures(
      restDELETE(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/collections/${encodeURIComponent(
          collectionId,
        )}`,
        {},
        { namespace },
        { ...opts, parseJSON: false },
      ),
    ).then((response) => {
      // A successful delete returns 204 with an empty body. The shared REST
      // helper does not reject based on HTTP status, so a non-empty response
      // indicates that the BFF returned an error payload instead.
      if (typeof response === 'string' && response.trim() !== '') {
        throw new Error(response);
      }
      return undefined;
    });
  };

export const patchCollection =
  (
    hostPath: string,
    namespace: string,
    collectionId: string,
    operations: CollectionPatchOperation[],
  ) =>
  (opts: APIOptions): Promise<Collection> => {
    if (!collectionId) {
      return Promise.reject(new Error('Collection ID must not be empty'));
    }
    return handleRestFailures(
      restPATCH(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/collections/${encodeURIComponent(
          collectionId,
        )}`,
        // EvalHub's PATCH endpoint accepts a JSON Patch array. The shared REST
        // helper types request bodies as records, although it serializes arrays correctly.
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
        operations as unknown as Record<string, unknown>,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<Collection>(response)) {
        validateCollection(response.data);
        return response.data;
      }
      throw new Error('Invalid response format');
    });
  };

export const getCollections =
  (hostPath: string, params: ListCollectionsParams) =>
  (opts: APIOptions): Promise<CollectionsListResponse> => {
    const queryParams: Record<string, string> = {};
    if (params.namespace) {
      queryParams.namespace = params.namespace;
    }
    if (params.limit != null) {
      queryParams.limit = String(params.limit);
    }
    if (params.offset != null) {
      queryParams.offset = String(params.offset);
    }
    if (params.name) {
      queryParams.name = params.name;
    }
    if (params.category) {
      queryParams.category = params.category;
    }
    if (params.tags && params.tags.length > 0) {
      queryParams.tags = params.tags.join(',');
    }
    if (params.scope) {
      queryParams.scope = params.scope;
    }
    if (params.sortBy) {
      // eslint-disable-next-line camelcase
      queryParams.sort_by = params.sortBy;
    }
    if (params.domains && params.domains.length > 0) {
      queryParams.domains = params.domains.join(',');
    }
    if (params.industries && params.industries.length > 0) {
      queryParams.industries = params.industries.join(',');
    }
    if (params.evaluationTargets && params.evaluationTargets.length > 0) {
      // eslint-disable-next-line camelcase
      queryParams.evaluation_targets = params.evaluationTargets.join(',');
    }
    return handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/collections`,
        queryParams,
        opts,
      ),
    ).then((response) => {
      if (
        isModArchResponse<
          | { items?: unknown; total_count?: number; limit?: number; truncated?: boolean }
          | Collection[]
          | null
        >(response)
      ) {
        const { data } = response;
        if (!data) {
          return { items: [] };
        }
        if (Array.isArray(data)) {
          return { items: sanitizeCollectionItems(data) };
        }
        const items = data.items ?? [];
        if (!Array.isArray(items)) {
          throw new Error('Invalid response format');
        }
        return {
          items: sanitizeCollectionItems(items),
          // eslint-disable-next-line camelcase
          total_count: data.total_count,
          limit: data.limit,
          // eslint-disable-next-line camelcase
          truncated: data.truncated,
        };
      }
      throw new Error('Invalid response format');
    });
  };

export const cloneCollection =
  (hostPath: string, namespace: string, collectionId: string, request: CloneCollectionRequest) =>
  (opts: APIOptions): Promise<Collection> => {
    if (!collectionId) {
      return Promise.reject(new Error('Collection ID must not be empty'));
    }
    return handleRestFailures(
      restCREATE(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/collections/${encodeURIComponent(
          collectionId,
        )}/clones`,
        request,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<Collection>(response)) {
        validateCollection(response.data);
        return response.data;
      }
      throw new Error('Invalid response format');
    });
  };

export const createCollection =
  (hostPath: string, namespace: string, request: CreateCollectionRequest) =>
  (opts: APIOptions): Promise<Collection> =>
    handleRestFailures(
      restCREATE(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/collections`,
        request,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<Collection>(response)) {
        validateCollection(response.data);
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const createCollectionGeneration =
  (hostPath: string, namespace: string, request: CollectionGenerationRequest) =>
  (opts: APIOptions): Promise<CollectionGenerationResource> =>
    handleRestFailures(
      restCREATE(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/collections/generation`,
        request,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<CollectionGenerationResource>(response)) {
        return response.data;
      }
      throw new Error('Invalid collection generation response format');
    });

export const getCollectionGeneration =
  (hostPath: string, namespace: string, generationId: string) =>
  (opts: APIOptions): Promise<CollectionGenerationResource> => {
    if (!generationId) {
      return Promise.reject(new Error('Collection generation ID must not be empty'));
    }
    return handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/collections/generation/${encodeURIComponent(
          generationId,
        )}`,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<CollectionGenerationResource>(response)) {
        return response.data;
      }
      throw new Error('Invalid collection generation response format');
    });
  };

export const deleteCollectionGeneration =
  (hostPath: string, namespace: string, generationId: string) =>
  async (opts: APIOptions): Promise<void> => {
    if (!generationId) {
      throw new Error('Collection generation ID must not be empty');
    }
    const url = `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/collections/generation/${encodeURIComponent(
      generationId,
    )}?${new URLSearchParams({ namespace })}`;
    // The shared REST helper only returns the body, so an empty error response
    // is indistinguishable from a successful 204. Keep the HTTP status here.
    const response = await fetch(url, {
      method: 'DELETE',
      headers: opts.headers,
      signal: opts.signal,
    });
    if (response.ok) {
      return;
    }

    const responseText = await response.text();
    let errorBody: unknown;
    try {
      errorBody = JSON.parse(responseText);
    } catch {
      // The BFF or a proxy may return plain text or no body at all.
    }
    if (errorBody && typeof errorBody === 'object' && 'error' in errorBody) {
      const { error } = errorBody;
      if (error && typeof error === 'object') {
        if (
          response.status === 404 &&
          'code' in error &&
          (error.code === '404' || error.code === 'NOT_FOUND')
        ) {
          return;
        }
        if ('message' in error && typeof error.message === 'string') {
          throw new Error(error.message);
        }
      }
    }
    throw new Error(
      responseText.trim() ||
        `Failed to delete collection generation: ${response.status} ${response.statusText}`,
    );
  };

export const importCollection =
  (hostPath: string, namespace: string, content: string) =>
  (opts: APIOptions): Promise<ImportCollectionResponse> =>
    handleRestFailures(
      restCREATE(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/collection-imports`,
        { content },
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<ImportCollectionResponse>(response)) {
        validateCollection(response.data.collection);
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const getCollectionCreationAccess =
  (hostPath: string, namespace: string) =>
  (opts: APIOptions): Promise<ImportCollectionAccessResponse> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/collection-imports/access`,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<ImportCollectionAccessResponse>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const getProviders =
  (hostPath: string, namespace: string) =>
  (opts: APIOptions): Promise<Provider[]> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/providers`,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<ProvidersResponse | Provider[]>(response)) {
        const { data } = response;
        return sanitizeProviders(Array.isArray(data) ? data : data.items);
      }
      throw new Error('Invalid response format');
    });

export const createEvaluationJob =
  (hostPath: string, namespace: string, request: CreateEvaluationJobRequest) =>
  (opts: APIOptions): Promise<CreateEvaluationJobResponse> =>
    handleRestFailures(
      restCREATE(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/jobs`,
        request,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<CreateEvaluationJobResponse>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const getInferenceServices =
  (hostPath: string, namespace: string) =>
  (opts: APIOptions): Promise<InferenceServicesResponse> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/inferenceservices`,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<InferenceServicesResponse>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export class LogFetchError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'LogFetchError';
  }
}

export const isLogApiUnavailable = (error: Error): boolean =>
  error instanceof LogFetchError && error.statusCode === 404;

export const isLogServerError = (error: Error): boolean =>
  error instanceof LogFetchError && error.statusCode >= 500;

export type EvaluationJobLogsResponse = {
  logs: string;
  truncated: boolean;
};

const wasLogResponseTruncated = (response: Response): boolean =>
  response.headers.get('X-Log-Truncated')?.trim().toLowerCase() === 'true';

export const getEvaluationJobLogs =
  (
    hostPath: string,
    namespace: string,
    jobId: string,
    params?: { tail_lines?: number; timestamps?: boolean; since_seconds?: number },
  ) =>
  async (signal?: AbortSignal): Promise<EvaluationJobLogsResponse> => {
    const queryParams = new URLSearchParams({ namespace });
    if (params?.tail_lines != null) {
      queryParams.set('tail_lines', String(params.tail_lines));
    }
    if (params?.timestamps != null) {
      queryParams.set('timestamps', String(params.timestamps));
    }
    if (params?.since_seconds != null) {
      queryParams.set('since_seconds', String(params.since_seconds));
    }
    const url = `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/jobs/${encodeURIComponent(
      jobId,
    )}/logs?${queryParams.toString()}`;
    const response = await fetch(url, { signal });
    if (!response.ok) {
      throw new LogFetchError(
        response.status,
        `Failed to fetch logs: ${response.status} ${response.statusText}`,
      );
    }
    const contentType = response.headers.get('Content-Type')?.split(';')[0].trim();
    if (contentType !== 'text/plain') {
      throw new LogFetchError(
        response.status,
        `Unexpected Content-Type: ${contentType ?? 'missing'}`,
      );
    }
    return {
      logs: await response.text(),
      truncated: wasLogResponseTruncated(response),
    };
  };

export const getEvaluationJobBenchmarkLogs =
  (
    hostPath: string,
    namespace: string,
    jobId: string,
    benchmarkIndex: number,
    params?: { tail_lines?: number; timestamps?: boolean; since_seconds?: number },
  ) =>
  async (signal?: AbortSignal): Promise<EvaluationJobLogsResponse> => {
    const queryParams = new URLSearchParams({ namespace });
    if (params?.tail_lines != null) {
      queryParams.set('tail_lines', String(params.tail_lines));
    }
    if (params?.timestamps != null) {
      queryParams.set('timestamps', String(params.timestamps));
    }
    if (params?.since_seconds != null) {
      queryParams.set('since_seconds', String(params.since_seconds));
    }
    const url = `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/jobs/${encodeURIComponent(
      jobId,
    )}/benchmarks/${benchmarkIndex}/logs?${queryParams.toString()}`;
    const response = await fetch(url, { signal });
    if (!response.ok) {
      throw new LogFetchError(
        response.status,
        `Failed to fetch benchmark logs: ${response.status} ${response.statusText}`,
      );
    }
    const contentType = response.headers.get('Content-Type')?.split(';')[0].trim();
    if (contentType !== 'text/plain') {
      throw new LogFetchError(
        response.status,
        `Unexpected Content-Type: ${contentType ?? 'missing'}`,
      );
    }
    return {
      logs: await response.text(),
      truncated: wasLogResponseTruncated(response),
    };
  };

export const verifyConnection =
  (hostPath: string, namespace: string, request: VerifyConnectionRequest) =>
  (opts: APIOptions): Promise<VerifyConnectionResponse> =>
    restCREATE(
      hostPath,
      `${URL_PREFIX}/api/${BFF_API_VERSION}/evaluations/verify-connection`,
      request,
      { namespace },
      opts,
    ).then((response: unknown) => {
      if (isModArchResponse<VerifyConnectionResponse>(response)) {
        return response.data;
      }
      if (response && typeof response === 'object' && 'error' in response) {
        const { error } = response as { error: unknown }; // eslint-disable-line @typescript-eslint/consistent-type-assertions
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw { error };
      }
      throw new Error('Invalid response format');
    });
