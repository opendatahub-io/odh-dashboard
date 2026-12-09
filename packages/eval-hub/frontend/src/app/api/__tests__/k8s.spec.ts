/* eslint-disable camelcase */
import {
  handleRestFailures,
  restGET,
  restCREATE,
  restDELETE,
  restPATCH,
  isModArchResponse,
} from 'mod-arch-core';
import {
  createCollectionGeneration,
  deleteCollectionGeneration,
  deleteCollection,
  patchCollection,
  cloneCollection,
  createCollection,
  getCollection,
  getCollectionGeneration,
  getCollections,
  getEvalHubCRStatus,
  validateHardwareProfiles,
  getInfo,
  getEvaluationJobs,
  getEvaluationJob,
  getProviders,
  createEvaluationJob,
  LogFetchError,
  isLogApiUnavailable,
  isLogServerError,
  getEvaluationJobLogs,
  getEvaluationJobBenchmarkLogs,
} from '~/app/api/k8s';
import type {
  Collection,
  CollectionGenerationRequest,
  CollectionGenerationResource,
  CreateCollectionRequest,
  CreateEvaluationJobRequest,
  EvalHubCRStatus,
  EvaluationJob,
  HardwareProfileValidationResponse,
  InfoResponse,
  Provider,
} from '~/app/types';

jest.mock('~/app/utilities/const', () => ({
  URL_PREFIX: '/eval-hub',
  BFF_API_VERSION: 'v1',
}));

jest.mock('mod-arch-core', () => ({
  handleRestFailures: jest.fn((promise: Promise<unknown>) => promise),
  restGET: jest.fn(),
  restCREATE: jest.fn(),
  restDELETE: jest.fn(),
  restPATCH: jest.fn(),
  isModArchResponse: jest.fn(),
}));

const mockRestGET = jest.mocked(restGET);
const mockRestCREATE = jest.mocked(restCREATE);
const mockRestDELETE = jest.mocked(restDELETE);
const mockRestPATCH = jest.mocked(restPATCH);
const mockIsModArchResponse = jest.mocked(isModArchResponse);
// handleRestFailures is mocked to pass through the promise — no need to assert on it directly

describe('getEvalHubCRStatus', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (handleRestFailures as jest.Mock).mockImplementation((promise: Promise<unknown>) => promise);
  });

  it('should return the status object when response is valid', async () => {
    const status: EvalHubCRStatus = {
      name: 'evalhub-instance',
      namespace: 'test-ns',
      phase: 'Ready',
      ready: 'True',
      readyReplicas: 1,
      replicas: 1,
    };
    mockRestGET.mockResolvedValue({ data: status });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getEvalHubCRStatus('', 'test-ns')({});

    expect(result).toEqual(status);
  });

  it('should return null when the BFF returns null data', async () => {
    mockRestGET.mockResolvedValue({ data: null });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getEvalHubCRStatus('', 'test-ns')({});

    expect(result).toBeNull();
  });

  it('should throw when response is not a valid mod-arch response', async () => {
    mockRestGET.mockResolvedValue({ invalid: 'format' });
    mockIsModArchResponse.mockReturnValue(false);

    await expect(getEvalHubCRStatus('', 'test-ns')({})).rejects.toThrow('Invalid response format');
  });

  it('should call restGET with the correct URL and namespace query param', async () => {
    mockRestGET.mockResolvedValue({ data: null });
    mockIsModArchResponse.mockReturnValue(true);

    const opts = {};
    await getEvalHubCRStatus('', 'my-ns')(opts);

    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evalhub/status',
      { namespace: 'my-ns' },
      opts,
    );
  });

  it('should pass the hostPath to restGET', async () => {
    mockRestGET.mockResolvedValue({ data: null });
    mockIsModArchResponse.mockReturnValue(true);

    await getEvalHubCRStatus('http://my-host', 'ns')({});

    expect(mockRestGET).toHaveBeenCalledWith(
      'http://my-host',
      expect.any(String),
      expect.any(Object),
      expect.any(Object),
    );
  });
});

describe('getInfo', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (handleRestFailures as jest.Mock).mockImplementation((promise: Promise<unknown>) => promise);
  });

  it('returns the info response with tenant hardware profiles from the BFF', async () => {
    const info: InfoResponse = {
      version: '1.2.3',
      hardware_profiles: [
        {
          name: 'gpu-small',
          scheduling_type: 'queue',
          queue_name: 'gpu',
          identifiers: [{ identifier: 'cpu', default_count: '4' }],
          queue_availability: { status: 'active', reason: 'Ready' },
        },
      ],
    };
    mockRestGET.mockResolvedValue({ data: info });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getInfo('', 'test-ns')({});

    expect(result).toEqual(info);
    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/info',
      { namespace: 'test-ns' },
      {},
    );
  });

  it('rejects an invalid BFF response', async () => {
    mockRestGET.mockResolvedValue({ invalid: 'format' });
    mockIsModArchResponse.mockReturnValue(false);

    await expect(getInfo('', 'test-ns')({})).rejects.toThrow('Invalid info response format');
  });
});

describe('validateHardwareProfiles', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (handleRestFailures as jest.Mock).mockImplementation((promise: Promise<unknown>) => promise);
  });

  it('should return validation results for the requested profiles', async () => {
    const validation: HardwareProfileValidationResponse = {
      items: [{ compatible: false, hardware_profile: 'cpu-small', mismatches: [] }],
    };
    mockRestCREATE.mockResolvedValue({ data: validation });
    mockIsModArchResponse.mockReturnValue(true);

    const request = {
      hardware_profiles: ['cpu-small', 'cpu-large'],
      provider_ids: ['provider-a'],
    };
    const result = await validateHardwareProfiles('', 'test-ns', request)({});

    expect(result).toEqual(validation);
    expect(mockRestCREATE).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/hardwareprofiles/validate',
      request,
      { namespace: 'test-ns' },
      {},
    );
  });

  it('should reject an invalid validation response', async () => {
    mockRestCREATE.mockResolvedValue({ invalid: 'format' });
    mockIsModArchResponse.mockReturnValue(false);

    await expect(
      validateHardwareProfiles('', 'test-ns', {
        hardware_profiles: ['cpu-small'],
        provider_ids: ['provider-a'],
      })({}),
    ).rejects.toThrow('Invalid HardwareProfiles validation response format');
  });
});

describe('getEvaluationJob', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (handleRestFailures as jest.Mock).mockImplementation((promise: Promise<unknown>) => promise);
  });

  it('should return the job when response has valid results', async () => {
    const job: EvaluationJob = {
      resource: { id: 'job-1' },
      status: { state: 'completed' },
      results: { benchmarks: [{ id: 'arc_easy', metrics: {} }] },
      model: { name: 'llama-7b' },
    };
    mockRestGET.mockResolvedValue({ data: job });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getEvaluationJob('', 'test-ns', 'job-1')({});

    expect(result).toEqual(job);
  });

  it('should accept results with no benchmarks field', async () => {
    const job: EvaluationJob = {
      resource: { id: 'job-2' },
      status: { state: 'pending' },
      results: {},
      model: { name: 'llama-7b' },
    };
    mockRestGET.mockResolvedValue({ data: job });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getEvaluationJob('', 'test-ns', 'job-2')({});

    expect(result).toEqual(job);
  });

  it('should throw when results is missing from the payload', async () => {
    mockRestGET.mockResolvedValue({ data: { resource: { id: 'job-3' }, status: {}, model: {} } });
    mockIsModArchResponse.mockReturnValue(true);

    await expect(getEvaluationJob('', 'test-ns', 'job-3')({})).rejects.toThrow(
      'Invalid evaluation job: missing results',
    );
  });

  it('should throw when results.benchmarks is not an array', async () => {
    mockRestGET.mockResolvedValue({
      data: {
        resource: { id: 'job-4' },
        status: {},
        results: { benchmarks: 'not-an-array' },
        model: {},
      },
    });
    mockIsModArchResponse.mockReturnValue(true);

    await expect(getEvaluationJob('', 'test-ns', 'job-4')({})).rejects.toThrow(
      'Invalid evaluation job: results.benchmarks is not an array',
    );
  });

  it('should throw when response is not a valid mod-arch response', async () => {
    mockRestGET.mockResolvedValue({ invalid: 'format' });
    mockIsModArchResponse.mockReturnValue(false);

    await expect(getEvaluationJob('', 'test-ns', 'job-5')({})).rejects.toThrow(
      'Invalid response format',
    );
  });
});

describe('getCollection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (handleRestFailures as jest.Mock).mockImplementation((promise: Promise<unknown>) => promise);
  });

  it('should return the collection when response is valid', async () => {
    const collection: Collection = {
      resource: { id: 'col-1' },
      name: 'Open LLM Leaderboard v2',
      category: 'General',
    };
    mockRestGET.mockResolvedValue({ data: collection });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getCollection('', 'test-ns', 'col-1')({});

    expect(result).toEqual(collection);
  });

  it('should throw when data is null inside a valid envelope', async () => {
    mockRestGET.mockResolvedValue({ data: null });
    mockIsModArchResponse.mockReturnValue(true);

    await expect(getCollection('', 'test-ns', 'col-1')({})).rejects.toThrow(
      'Invalid collection: expected an object',
    );
  });

  it('should throw when data is missing required Collection fields', async () => {
    mockRestGET.mockResolvedValue({ data: { category: 'General' } });
    mockIsModArchResponse.mockReturnValue(true);

    await expect(getCollection('', 'test-ns', 'col-1')({})).rejects.toThrow(
      'Invalid collection: missing or empty name',
    );
  });

  it('should throw when data has name but no resource', async () => {
    mockRestGET.mockResolvedValue({ data: { name: 'Test' } });
    mockIsModArchResponse.mockReturnValue(true);

    await expect(getCollection('', 'test-ns', 'col-1')({})).rejects.toThrow(
      'Invalid collection: missing resource',
    );
  });

  it('should throw when resource is missing id', async () => {
    mockRestGET.mockResolvedValue({ data: { name: 'Test', resource: {} } });
    mockIsModArchResponse.mockReturnValue(true);

    await expect(getCollection('', 'test-ns', 'col-1')({})).rejects.toThrow(
      'Invalid collection: missing resource.id',
    );
  });

  it('should throw when benchmarks is not an array', async () => {
    mockRestGET.mockResolvedValue({
      data: { name: 'Test', resource: { id: 'col-1' }, benchmarks: 'not-an-array' },
    });
    mockIsModArchResponse.mockReturnValue(true);

    await expect(getCollection('', 'test-ns', 'col-1')({})).rejects.toThrow(
      'Invalid collection: benchmarks is not an array',
    );
  });

  it('should sanitize malformed collection string arrays', async () => {
    mockRestGET.mockResolvedValue({
      data: {
        name: 'Test',
        resource: { id: 'col-1' },
        domains: ['trustworthiness', 123],
        evaluation_targets: 'model',
        industries: [null, 'healthcare'],
      },
    });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getCollection('', 'test-ns', 'col-1')({});

    expect(result).toMatchObject({
      domains: ['trustworthiness'],
      evaluation_targets: undefined,
      industries: ['healthcare'],
    });
  });

  it('should reject with an error when collectionId is empty', async () => {
    await expect(getCollection('', 'test-ns', '')({})).rejects.toThrow(
      'Collection ID must not be empty',
    );

    expect(mockRestGET).not.toHaveBeenCalled();
  });

  it('should throw when response is not a valid mod-arch response', async () => {
    mockRestGET.mockResolvedValue({ invalid: 'format' });
    mockIsModArchResponse.mockReturnValue(false);

    await expect(getCollection('', 'test-ns', 'col-1')({})).rejects.toThrow(
      'Invalid response format',
    );
  });

  it('should call restGET with the correct URL and namespace query param', async () => {
    mockRestGET.mockResolvedValue({ data: { resource: { id: 'col-1' }, name: 'Test' } });
    mockIsModArchResponse.mockReturnValue(true);

    const opts = {};
    await getCollection('', 'my-ns', 'col-1')(opts);

    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/collections/col-1',
      { namespace: 'my-ns' },
      opts,
    );
  });

  it('should encode the collection ID in the URL', async () => {
    mockRestGET.mockResolvedValue({ data: { resource: { id: 'col/special' }, name: 'Test' } });
    mockIsModArchResponse.mockReturnValue(true);

    await getCollection('', 'ns', 'col/special')({});

    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/collections/col%2Fspecial',
      expect.any(Object),
      expect.any(Object),
    );
  });

  it('should pass the hostPath to restGET', async () => {
    mockRestGET.mockResolvedValue({ data: { resource: { id: 'col-1' }, name: 'Test' } });
    mockIsModArchResponse.mockReturnValue(true);

    await getCollection('http://my-host', 'ns', 'col-1')({});

    expect(mockRestGET).toHaveBeenCalledWith(
      'http://my-host',
      expect.any(String),
      expect.any(Object),
      expect.any(Object),
    );
  });
});

describe('deleteCollection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (handleRestFailures as jest.Mock).mockImplementation((promise: Promise<unknown>) => promise);
  });

  it('should call restDELETE without parsing the empty 204 response', async () => {
    mockRestDELETE.mockResolvedValue({});

    const opts = {};
    await deleteCollection('', 'my-ns', 'col-1')(opts);

    expect(mockRestDELETE).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/collections/col-1',
      {},
      { namespace: 'my-ns' },
      { ...opts, parseJSON: false },
    );
  });

  it('should resolve when the BFF returns no content', async () => {
    mockRestDELETE.mockResolvedValue('');

    await expect(deleteCollection('', 'my-ns', 'col-1')({})).resolves.toBeUndefined();
  });

  it('should reject when the BFF returns an error body', async () => {
    mockRestDELETE.mockResolvedValue('{"message":"Delete failed"}');

    await expect(deleteCollection('', 'my-ns', 'col-1')({})).rejects.toThrow(
      '{"message":"Delete failed"}',
    );
  });

  it('should encode the collection ID in the URL', async () => {
    mockRestDELETE.mockResolvedValue({});

    await deleteCollection('', 'ns', 'col/special')({});

    expect(mockRestDELETE).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/collections/col%2Fspecial',
      {},
      { namespace: 'ns' },
      expect.any(Object),
    );
  });

  it('should reject when collectionId is empty', async () => {
    await expect(deleteCollection('', 'test-ns', '')({})).rejects.toThrow(
      'Collection ID must not be empty',
    );

    expect(mockRestDELETE).not.toHaveBeenCalled();
  });
});

describe('patchCollection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (handleRestFailures as jest.Mock).mockImplementation((promise: Promise<unknown>) => promise);
  });

  it('should call restPATCH with JSON Patch operations and the namespace', async () => {
    const collection: Collection = { resource: { id: 'col-1' }, name: 'Updated suite' };
    const operations = [{ op: 'replace' as const, path: '/name', value: 'Updated suite' }];
    mockRestPATCH.mockResolvedValue({ data: collection });
    mockIsModArchResponse.mockReturnValue(true);

    const opts = {};
    const result = await patchCollection('', 'my-ns', 'col-1', operations)(opts);

    expect(result).toEqual(collection);
    expect(mockRestPATCH).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/collections/col-1',
      operations,
      { namespace: 'my-ns' },
      opts,
    );
  });

  it('should encode the collection ID in the URL', async () => {
    mockRestPATCH.mockResolvedValue({ data: { resource: { id: 'col/special' }, name: 'Test' } });
    mockIsModArchResponse.mockReturnValue(true);

    await patchCollection('', 'ns', 'col/special', [
      { op: 'replace', path: '/name', value: 'Test' },
    ])({});

    expect(mockRestPATCH).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/collections/col%2Fspecial',
      expect.any(Array),
      expect.any(Object),
      expect.any(Object),
    );
  });

  it('should reject when collectionId is empty', async () => {
    await expect(
      patchCollection('', 'test-ns', '', [{ op: 'replace', path: '/name', value: 'Test' }])({}),
    ).rejects.toThrow('Collection ID must not be empty');

    expect(mockRestPATCH).not.toHaveBeenCalled();
  });
});

describe('cloneCollection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (handleRestFailures as jest.Mock).mockImplementation((promise: Promise<unknown>) => promise);
  });

  it('should reject cloned collections with invalid benchmark entries', async () => {
    mockRestCREATE.mockResolvedValue({
      data: {
        name: 'Cloned suite',
        resource: { id: 'cloned-col-1' },
        benchmarks: [null],
      },
    });
    mockIsModArchResponse.mockReturnValue(true);

    await expect(
      cloneCollection('', 'test-ns', 'col-1', { name: 'Cloned suite' })({}),
    ).rejects.toThrow('Invalid collection: benchmarks contains an invalid entry');
  });

  it('should send an empty override object when cloning a collection as-is', async () => {
    const collection = {
      name: 'Cloned suite',
      resource: { id: 'cloned-col-1' },
    };
    mockRestCREATE.mockResolvedValue({ data: collection });
    mockIsModArchResponse.mockReturnValue(true);

    await expect(cloneCollection('', 'test-ns', 'col-1', {})({})).resolves.toEqual(collection);
    expect(mockRestCREATE).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/collections/col-1/clones',
      {},
      { namespace: 'test-ns' },
      {},
    );
  });
});

describe('createCollection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (handleRestFailures as jest.Mock).mockImplementation((promise: Promise<unknown>) => promise);
  });

  it('should create a collection with metadata and evaluation target arrays', async () => {
    const request: CreateCollectionRequest = {
      name: 'New suite',
      domains: ['trustworthiness'],
      evaluation_targets: ['model'],
      benchmarks: [{ id: 'benchmark-001' }],
    };
    const collection: Collection = {
      resource: { id: 'created-collection' },
      name: 'New suite',
      domains: ['trustworthiness'],
      evaluation_targets: ['model'],
      benchmarks: [{ id: 'benchmark-001' }],
    };
    mockRestCREATE.mockResolvedValue({ data: collection });
    mockIsModArchResponse.mockReturnValue(true);

    await expect(createCollection('', 'test-ns', request)({})).resolves.toEqual(collection);
    expect(mockRestCREATE).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/collections',
      request,
      { namespace: 'test-ns' },
      {},
    );
  });

  it('should reject created collections with invalid benchmark entries', async () => {
    mockRestCREATE.mockResolvedValue({
      data: {
        name: 'New suite',
        resource: { id: 'created-collection' },
        benchmarks: [null],
      },
    });
    mockIsModArchResponse.mockReturnValue(true);

    await expect(
      createCollection('', 'test-ns', {
        name: 'New suite',
        benchmarks: [{ id: 'benchmark-001' }],
      })({}),
    ).rejects.toThrow('Invalid collection: benchmarks contains an invalid entry');
  });

  it('should reject a created collection with missing resource metadata', async () => {
    mockRestCREATE.mockResolvedValue({
      data: { name: 'New suite', resource: {} },
    });
    mockIsModArchResponse.mockReturnValue(true);

    await expect(
      createCollection('', 'test-ns', {
        name: 'New suite',
        benchmarks: [{ id: 'benchmark-001' }],
      })({}),
    ).rejects.toThrow('Invalid collection: missing resource.id');
  });
});

describe('collection generation API', () => {
  const mockFetch = jest.fn();
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    (handleRestFailures as jest.Mock).mockImplementation((promise: Promise<unknown>) => promise);
    global.fetch = mockFetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  const request: CollectionGenerationRequest = {
    evaluation_goal: 'Evaluate instruction following and factual accuracy',
    model: {
      name: 'generator-model',
      url: 'https://models.example.com/v1',
      parameters: { temperature: 0.2 },
      auth: { secret_ref: 'model-credentials' },
    },
    provider_filter: 'provider-a,provider-b',
    max_benchmarks: 8,
    strictness: 'moderate',
    generation_effort: 'standard',
  };

  const generation: CollectionGenerationResource = {
    resource: {
      id: 'generation-1',
      tenant: 'test-ns',
      owner: 'user@example.com',
      created_at: '2026-11-17T12:00:00Z',
      updated_at: '2026-11-17T12:00:00Z',
    },
    request: {
      ...request,
      max_benchmarks: 8,
      strictness: 'moderate',
      generation_effort: 'standard',
    },
    status: { state: 'completed' },
    result: {
      collection: {
        name: 'Instruction following collection',
        domains: ['trustworthiness'],
        benchmarks: [{ id: 'truthfulqa_mc1', provider_id: 'provider-a' }],
      },
      yaml: 'name: Instruction following collection',
      rationale: 'Covers instruction following and factual accuracy.',
      explanation: {
        selected_benchmarks: [
          {
            provider_id: 'provider-a',
            id: 'truthfulqa_mc1',
            reason: 'Measures factual accuracy.',
          },
        ],
        rejected_benchmarks: [],
      },
      actions: [],
    },
  };

  it('should submit the request with namespace and return the generation resource', async () => {
    mockRestCREATE.mockResolvedValue({ data: generation });
    mockIsModArchResponse.mockReturnValue(true);

    await expect(createCollectionGeneration('', 'test-ns', request)({})).resolves.toEqual(
      generation,
    );
    expect(mockRestCREATE).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/collections/generation',
      request,
      { namespace: 'test-ns' },
      {},
    );
  });

  it('should fetch a generation resource using an encoded ID', async () => {
    mockRestGET.mockResolvedValue({ data: generation });
    mockIsModArchResponse.mockReturnValue(true);

    await expect(getCollectionGeneration('', 'test-ns', 'generation/one')({})).resolves.toEqual(
      generation,
    );
    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/collections/generation/generation%2Fone',
      { namespace: 'test-ns' },
      {},
    );
  });

  it('should reject an invalid generation response envelope', async () => {
    mockRestGET.mockResolvedValue({ invalid: 'format' });
    mockIsModArchResponse.mockReturnValue(false);

    await expect(getCollectionGeneration('', 'test-ns', 'generation-1')({})).rejects.toThrow(
      'Invalid collection generation response format',
    );
  });

  it('should reject empty generation IDs without making a request', async () => {
    await expect(getCollectionGeneration('', 'test-ns', '')({})).rejects.toThrow(
      'Collection generation ID must not be empty',
    );
    expect(mockRestGET).not.toHaveBeenCalled();
  });

  it('should delete a generation and preserve the namespace, headers, and abort signal', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 204 });
    const opts = {
      headers: { Authorization: 'Bearer test-token' },
      signal: new AbortController().signal,
    };

    await expect(
      deleteCollectionGeneration('http://my-host', 'test-ns', 'generation/one')(opts),
    ).resolves.toBe(undefined);
    expect(mockFetch).toHaveBeenCalledWith(
      'http://my-host/eval-hub/api/v1/evaluations/collections/generation/generation%2Fone?namespace=test-ns',
      { method: 'DELETE', ...opts },
    );
  });

  it('should reject an empty generation ID without making a request', async () => {
    await expect(deleteCollectionGeneration('', 'test-ns', '')({})).rejects.toThrow(
      'Collection generation ID must not be empty',
    );
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('should treat an already deleted generation as clean', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 404,
      text: () =>
        Promise.resolve(
          JSON.stringify({
            error: { code: 'NOT_FOUND', message: 'collection generation not found' },
          }),
        ),
    });

    await expect(deleteCollectionGeneration('', 'test-ns', 'generation-1')({})).resolves.toBe(
      undefined,
    );
  });

  it('should reject an empty-body server failure', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 502,
      statusText: 'Bad Gateway',
      text: () => Promise.resolve(''),
    });

    await expect(deleteCollectionGeneration('', 'test-ns', 'generation-1')({})).rejects.toThrow(
      'Failed to delete collection generation: 502 Bad Gateway',
    );
  });

  it('should not treat a server failure with a NOT_FOUND code as a successful delete', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 502,
      text: () =>
        Promise.resolve(
          JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Upstream delete failed' } }),
        ),
    });

    await expect(deleteCollectionGeneration('', 'test-ns', 'generation-1')({})).rejects.toThrow(
      'Upstream delete failed',
    );
  });

  it('should not confuse an empty 404 with an already deleted generation', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 404,
      statusText: 'Not Found',
      text: () => Promise.resolve(''),
    });

    await expect(deleteCollectionGeneration('', 'test-ns', 'generation-1')({})).rejects.toThrow(
      'Failed to delete collection generation: 404 Not Found',
    );
  });

  it('should surface the BFF error message', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
      text: () =>
        Promise.resolve(
          JSON.stringify({
            error: { code: 'INTERNAL', message: 'Generation could not be deleted' },
          }),
        ),
    });

    await expect(deleteCollectionGeneration('', 'test-ns', 'generation-1')({})).rejects.toThrow(
      'Generation could not be deleted',
    );
  });
});

describe('getCollections', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (handleRestFailures as jest.Mock).mockImplementation((promise: Promise<unknown>) => promise);
  });

  it('should return items from object response', async () => {
    const collections: Collection[] = [{ resource: { id: 'col-1' }, name: 'Alpha' }];
    mockRestGET.mockResolvedValue({ data: { items: collections } });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getCollections('', { namespace: 'test-ns' })({});

    expect(result).toEqual({ items: collections });
  });

  it('should map total_count, limit, and truncated from object response', async () => {
    const collections: Collection[] = [{ resource: { id: 'col-1' }, name: 'Alpha' }];
    mockRestGET.mockResolvedValue({
      data: { items: collections, total_count: 258, limit: 100, truncated: true },
    });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getCollections('', { namespace: 'test-ns' })({});

    expect(result).toEqual({
      items: collections,
      total_count: 258,
      limit: 100,
      truncated: true,
    });
  });

  it('should wrap array response in items object for backward compatibility', async () => {
    const collections: Collection[] = [{ resource: { id: 'col-2' }, name: 'Beta' }];
    mockRestGET.mockResolvedValue({ data: collections });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getCollections('', { namespace: 'test-ns' })({});

    expect(result).toEqual({ items: collections });
  });

  it('should return empty items when response has no items', async () => {
    mockRestGET.mockResolvedValue({ data: { items: [] } });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getCollections('', { namespace: 'test-ns' })({});

    expect(result).toEqual({ items: [] });
  });

  it('should coerce null items to empty array', async () => {
    mockRestGET.mockResolvedValue({ data: { items: null } });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getCollections('', { namespace: 'test-ns' })({});

    expect(result).toEqual({ items: [] });
  });

  it('should return empty items when items is missing', async () => {
    mockRestGET.mockResolvedValue({ data: {} });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getCollections('', { namespace: 'test-ns' })({});

    expect(result).toEqual({ items: [] });
  });

  it.each([{}, 'not-an-array', 123, false])(
    'should reject non-array items value %p',
    async (items) => {
      mockRestGET.mockResolvedValue({ data: { items } });
      mockIsModArchResponse.mockReturnValue(true);

      await expect(getCollections('', { namespace: 'test-ns' })({})).rejects.toThrow(
        'Invalid response format',
      );
    },
  );

  it('should sanitize malformed collection string arrays', async () => {
    const items = [
      {
        resource: { id: 'col-1' },
        name: 'Collection',
        domains: ['trustworthiness', 123],
        evaluation_targets: 'model',
        industries: [null, 'healthcare'],
      },
    ];
    mockRestGET.mockResolvedValue({ data: { items } });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getCollections('', { namespace: 'ns' })({});

    expect(result.items[0].domains).toEqual(['trustworthiness']);
    expect(result.items[0].evaluation_targets).toBeUndefined();
    expect(result.items[0].industries).toEqual(['healthcare']);
  });

  it('should sanitize collection metadata arrays and invalid benchmark weights', async () => {
    const items = [
      {
        resource: { id: 'col-1' },
        name: 'Collection',
        category: 123,
        tags: ['curated', null],
        domains: ['trustworthiness', 123],
        tasks: ['question_answering', false],
        modalities: ['text', {}],
        industries: ['healthcare', undefined],
        evaluation_targets: ['model', null],
        benchmarks: [
          { id: 'valid', weight: 0 },
          { id: 'empty-id' },
          { id: '' },
          { id: 'negative-weight', weight: -1 },
          { id: 'non-finite-weight', weight: Infinity },
        ],
      },
    ];
    mockRestGET.mockResolvedValue({ data: { items } });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getCollections('', { namespace: 'ns' })({});

    expect(result.items[0]).toMatchObject({
      category: undefined,
      tags: ['curated'],
      domains: ['trustworthiness'],
      tasks: ['question_answering'],
      modalities: ['text'],
      industries: ['healthcare'],
      evaluation_targets: ['model'],
      benchmarks: [{ id: 'valid', weight: 0 }, { id: 'empty-id' }],
    });
  });

  it('should return empty items when data is null', async () => {
    mockRestGET.mockResolvedValue({ data: null });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getCollections('', { namespace: 'test-ns' })({});

    expect(result).toEqual({ items: [] });
  });

  it('should include the collection scope query param', async () => {
    mockRestGET.mockResolvedValue({ data: { items: [] } });
    mockIsModArchResponse.mockReturnValue(true);

    await getCollections('', { namespace: 'my-ns', scope: 'tenant' })({});

    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/collections',
      { namespace: 'my-ns', scope: 'tenant' },
      {},
    );
  });

  it('should include the collection sort query param', async () => {
    mockRestGET.mockResolvedValue({ data: { items: [] } });
    mockIsModArchResponse.mockReturnValue(true);

    await getCollections('', {
      namespace: 'my-ns',
      scope: 'system',
      sortBy: 'curation_order',
    })({});

    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/collections',
      { namespace: 'my-ns', scope: 'system', sort_by: 'curation_order' },
      {},
    );
  });

  it('should include collection classification filters', async () => {
    mockRestGET.mockResolvedValue({ data: { items: [] } });
    mockIsModArchResponse.mockReturnValue(true);

    await getCollections('', {
      namespace: 'my-ns',
      domains: ['agent_tools', 'tool_use'],
      industries: ['healthcare'],
      evaluationTargets: ['agent'],
    })({});

    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/collections',
      {
        namespace: 'my-ns',
        domains: 'agent_tools,tool_use',
        industries: 'healthcare',
        evaluation_targets: 'agent',
      },
      {},
    );
  });

  it('should include name, category, and tag filters', async () => {
    mockRestGET.mockResolvedValue({ data: { items: [] } });
    mockIsModArchResponse.mockReturnValue(true);

    await getCollections('', {
      namespace: 'my-ns',
      name: 'safety',
      category: 'general',
      tags: ['curated', 'validated'],
    })({});

    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/collections',
      {
        namespace: 'my-ns',
        name: 'safety',
        category: 'general',
        tags: 'curated,validated',
      },
      {},
    );
  });

  it('should throw when response is not a valid mod-arch response', async () => {
    mockRestGET.mockResolvedValue({ invalid: 'format' });
    mockIsModArchResponse.mockReturnValue(false);

    await expect(getCollections('', { namespace: 'test-ns' })({})).rejects.toThrow(
      'Invalid response format',
    );
  });

  it('should call restGET with namespace and pagination query params', async () => {
    mockRestGET.mockResolvedValue({ data: { items: [] } });
    mockIsModArchResponse.mockReturnValue(true);

    const opts = {};
    await getCollections('', { namespace: 'my-ns', limit: 6, offset: 6 })(opts);

    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/collections',
      { namespace: 'my-ns', limit: '6', offset: '6' },
      opts,
    );
  });

  it('should pass the hostPath to restGET', async () => {
    mockRestGET.mockResolvedValue({ data: { items: [] } });
    mockIsModArchResponse.mockReturnValue(true);

    await getCollections('http://my-host', { namespace: 'ns' })({});

    expect(mockRestGET).toHaveBeenCalledWith(
      'http://my-host',
      expect.any(String),
      expect.any(Object),
      expect.any(Object),
    );
  });

  it('should filter out collection items missing resource.id', async () => {
    const items = [
      { resource: { id: 'col-valid' }, name: 'Valid' },
      { name: 'No resource' },
      { resource: {}, name: 'No id' },
      { resource: { id: 'col-also-valid' }, name: 'Also Valid' },
    ];
    mockRestGET.mockResolvedValue({ data: { items } });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getCollections('', { namespace: 'ns' })({});

    expect(result.items).toHaveLength(2);
    expect(result.items.map((c) => c.resource.id)).toEqual(['col-valid', 'col-also-valid']);
  });

  it('should filter out collection items missing name', async () => {
    const items = [{ resource: { id: 'col-1' }, name: 'Has Name' }, { resource: { id: 'col-2' } }];
    mockRestGET.mockResolvedValue({ data: { items } });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getCollections('', { namespace: 'ns' })({});

    expect(result.items).toHaveLength(1);
    expect(result.items[0].name).toBe('Has Name');
  });

  it('should filter out invalid benchmarks within valid collection items', async () => {
    const items = [
      {
        resource: { id: 'col-1' },
        name: 'Collection',
        benchmarks: [
          { id: 'bench-valid' },
          { notAnId: true },
          { id: 123 },
          { id: 'bench-also-valid', provider_id: 'prov' },
        ],
      },
    ];
    mockRestGET.mockResolvedValue({ data: { items } });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getCollections('', { namespace: 'ns' })({});

    expect(result.items).toHaveLength(1);
    expect(result.items[0].benchmarks).toHaveLength(2);
    expect(result.items[0].benchmarks?.map((b) => b.id)).toEqual([
      'bench-valid',
      'bench-also-valid',
    ]);
  });

  it('should sanitize array response the same as object response', async () => {
    const items = [{ resource: { id: 'col-valid' }, name: 'Valid' }, { name: 'Missing resource' }];
    mockRestGET.mockResolvedValue({ data: items });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getCollections('', { namespace: 'ns' })({});

    expect(result.items).toHaveLength(1);
    expect(result.items[0].resource.id).toBe('col-valid');
  });
});

describe('getProviders', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (handleRestFailures as jest.Mock).mockImplementation((promise: Promise<unknown>) => promise);
  });

  it('should return the array directly when response data is already an array', async () => {
    const providers: Provider[] = [{ resource: { id: 'prov-1' }, name: 'Provider A' }];
    mockRestGET.mockResolvedValue({ data: providers });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getProviders('', 'test-ns')({});

    expect(result).toEqual(providers);
  });

  it('should return items from the envelope when response data has an items property', async () => {
    const providers: Provider[] = [{ resource: { id: 'prov-2' }, name: 'Provider B' }];
    mockRestGET.mockResolvedValue({ data: { items: providers } });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getProviders('', 'test-ns')({});

    expect(result).toEqual(providers);
  });

  it('should throw when response is not a valid mod-arch response', async () => {
    mockRestGET.mockResolvedValue({ invalid: 'format' });
    mockIsModArchResponse.mockReturnValue(false);

    await expect(getProviders('', 'test-ns')({})).rejects.toThrow('Invalid response format');
  });

  it('should call restGET with the correct URL and namespace query param', async () => {
    mockRestGET.mockResolvedValue({ data: [] });
    mockIsModArchResponse.mockReturnValue(true);

    const opts = {};
    await getProviders('', 'my-ns')(opts);

    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/providers',
      { namespace: 'my-ns' },
      opts,
    );
  });

  it('should pass the hostPath to restGET', async () => {
    mockRestGET.mockResolvedValue({ data: [] });
    mockIsModArchResponse.mockReturnValue(true);

    await getProviders('http://my-host', 'ns')({});

    expect(mockRestGET).toHaveBeenCalledWith(
      'http://my-host',
      expect.any(String),
      expect.any(Object),
      expect.any(Object),
    );
  });

  it('should filter out providers missing resource.id', async () => {
    const items = [
      { resource: { id: 'prov-valid' }, name: 'Valid Provider' },
      { name: 'No resource' },
      { resource: {}, name: 'No id' },
    ];
    mockRestGET.mockResolvedValue({ data: items });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getProviders('', 'ns')({});

    expect(result).toHaveLength(1);
    expect(result[0].resource.id).toBe('prov-valid');
  });

  it('should filter out providers missing name', async () => {
    const items = [
      { resource: { id: 'prov-1' }, name: 'Has Name' },
      { resource: { id: 'prov-2' } },
    ];
    mockRestGET.mockResolvedValue({ data: items });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getProviders('', 'ns')({});

    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('Has Name');
  });

  it('should filter out invalid benchmarks within valid providers', async () => {
    const items = [
      {
        resource: { id: 'prov-1' },
        name: 'Provider',
        benchmarks: [
          { id: 'bench-good', name: 'Good Bench' },
          { id: 'bench-no-name' },
          { name: 'No ID' },
          { id: 'bench-also-good', name: 'Also Good' },
        ],
      },
    ];
    mockRestGET.mockResolvedValue({ data: items });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getProviders('', 'ns')({});

    expect(result).toHaveLength(1);
    expect(result[0].benchmarks).toHaveLength(2);
    expect(result[0].benchmarks?.map((b) => b.id)).toEqual(['bench-good', 'bench-also-good']);
  });

  it('should filter out non-string metrics from provider benchmarks', async () => {
    const items = [
      {
        resource: { id: 'prov-1' },
        name: 'Provider',
        benchmarks: [
          { id: 'bench-1', name: 'Bench', metrics: ['accuracy', 42, 'f1', null, 'bleu'] },
        ],
      },
    ];
    mockRestGET.mockResolvedValue({ data: items });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getProviders('', 'ns')({});

    expect(result[0].benchmarks?.[0].metrics).toEqual(['accuracy', 'f1', 'bleu']);
  });

  it('should preserve providers with no benchmarks field', async () => {
    const items = [{ resource: { id: 'prov-1' }, name: 'Plain Provider' }];
    mockRestGET.mockResolvedValue({ data: items });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getProviders('', 'ns')({});

    expect(result).toHaveLength(1);
    expect(result[0].benchmarks).toBeUndefined();
  });
});

describe('getEvaluationJobs', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (handleRestFailures as jest.Mock).mockImplementation((promise: Promise<unknown>) => promise);
  });

  it('should bypass cached responses while preserving request options', async () => {
    mockRestGET.mockResolvedValue({ data: { items: [] } });
    mockIsModArchResponse.mockReturnValue(true);
    const opts = { headers: { 'X-Test': 'value' } };

    const result = await getEvaluationJobs('', { namespace: 'my-ns' })(opts);

    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/jobs',
      { namespace: 'my-ns' },
      {
        headers: {
          'X-Test': 'value',
          'Cache-Control': 'no-cache',
        },
      },
    );
    expect(result).toEqual({ jobs: [], totalCount: 0, truncated: false });
  });

  it('should parse list metadata from the BFF response envelope', async () => {
    const job = { resource: { id: 'job-1' } } as EvaluationJob;
    mockRestGET.mockResolvedValue({
      data: [job],
      metadata: { total_count: 2500, truncated: true },
    });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await getEvaluationJobs('', { namespace: 'my-ns' })({});

    expect(result).toEqual({ jobs: [job], totalCount: 2500, truncated: true });
  });
});

describe('createEvaluationJob', () => {
  const request: CreateEvaluationJobRequest = {
    name: 'test-eval',
    model: { url: 'http://localhost:8080/v1', name: 'llama-7b' },
    benchmarks: [{ id: 'arc_easy', provider_id: 'lm_harness' }],
  };

  const jobResponse: EvaluationJob = {
    resource: { id: 'job-1' },
    status: { state: 'pending' },
    results: {},
    model: { url: 'http://localhost:8080/v1', name: 'llama-7b' },
    benchmarks: [{ id: 'arc_easy', provider_id: 'lm_harness' }],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (handleRestFailures as jest.Mock).mockImplementation((promise: Promise<unknown>) => promise);
  });

  it('should call restCREATE with the request body directly (no data wrapper)', async () => {
    mockRestCREATE.mockResolvedValue({ data: jobResponse });
    mockIsModArchResponse.mockReturnValue(true);

    const opts = {};
    await createEvaluationJob('', 'my-ns', request)(opts);

    expect(mockRestCREATE).toHaveBeenCalledWith(
      '',
      '/eval-hub/api/v1/evaluations/jobs',
      request,
      { namespace: 'my-ns' },
      opts,
    );
  });

  it('should return the unwrapped job data from the response', async () => {
    mockRestCREATE.mockResolvedValue({ data: jobResponse });
    mockIsModArchResponse.mockReturnValue(true);

    const result = await createEvaluationJob('', 'my-ns', request)({});

    expect(result).toEqual(jobResponse);
  });

  it('should throw when response is not a valid mod-arch response', async () => {
    mockRestCREATE.mockResolvedValue({ invalid: 'format' });
    mockIsModArchResponse.mockReturnValue(false);

    await expect(createEvaluationJob('', 'my-ns', request)({})).rejects.toThrow(
      'Invalid response format',
    );
  });

  it('should pass the hostPath to restCREATE', async () => {
    mockRestCREATE.mockResolvedValue({ data: jobResponse });
    mockIsModArchResponse.mockReturnValue(true);

    await createEvaluationJob('http://my-host', 'ns', request)({});

    expect(mockRestCREATE).toHaveBeenCalledWith(
      'http://my-host',
      expect.any(String),
      expect.any(Object),
      expect.any(Object),
      expect.any(Object),
    );
  });
});

describe('LogFetchError', () => {
  it('should store the status code', () => {
    const error = new LogFetchError(404, 'Not Found');
    expect(error.statusCode).toBe(404);
    expect(error.message).toBe('Not Found');
    expect(error.name).toBe('LogFetchError');
  });

  it('should be an instance of Error', () => {
    const error = new LogFetchError(500, 'Server Error');
    expect(error).toBeInstanceOf(Error);
  });
});

describe('isLogApiUnavailable', () => {
  it('should return true for a LogFetchError with status 404', () => {
    expect(isLogApiUnavailable(new LogFetchError(404, 'Not Found'))).toBe(true);
  });

  it('should return false for a LogFetchError with a non-404 status', () => {
    expect(isLogApiUnavailable(new LogFetchError(500, 'Server Error'))).toBe(false);
  });

  it('should return false for a plain Error', () => {
    expect(isLogApiUnavailable(new Error('generic'))).toBe(false);
  });
});

describe('isLogServerError', () => {
  it('should return true for a LogFetchError with status 500', () => {
    expect(isLogServerError(new LogFetchError(500, 'Internal Server Error'))).toBe(true);
  });

  it('should return true for a LogFetchError with status 502', () => {
    expect(isLogServerError(new LogFetchError(502, 'Bad Gateway'))).toBe(true);
  });

  it('should return false for a LogFetchError with a non-5xx status', () => {
    expect(isLogServerError(new LogFetchError(404, 'Not Found'))).toBe(false);
  });

  it('should return false for a plain Error', () => {
    expect(isLogServerError(new Error('generic'))).toBe(false);
  });
});

describe('getEvaluationJobLogs', () => {
  const mockFetch = jest.fn();
  const textPlainHeaders = { get: () => 'text/plain' };
  const textPlainCharsetHeaders = { get: () => 'text/plain; charset=utf-8' };

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = mockFetch;
  });

  it('should fetch logs and return text on success', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      headers: textPlainHeaders,
      text: () => Promise.resolve('log line 1\nlog line 2'),
    });

    const result = await getEvaluationJobLogs('', 'test-ns', 'job-1')();

    expect(result).toEqual({ logs: 'log line 1\nlog line 2', truncated: false });
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/evaluations/jobs/job-1/logs?'),
      expect.objectContaining({}),
    );
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('namespace=test-ns'),
      expect.objectContaining({}),
    );
  });

  it('should forward AbortSignal to fetch', async () => {
    const controller = new AbortController();
    mockFetch.mockResolvedValue({
      ok: true,
      headers: textPlainHeaders,
      text: () => Promise.resolve('log output'),
    });

    await getEvaluationJobLogs('', 'ns', 'j1')(controller.signal);

    expect(mockFetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ signal: controller.signal }),
    );
  });

  it('should accept text/plain with charset parameter', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      headers: textPlainCharsetHeaders,
      text: () => Promise.resolve('log output'),
    });

    const result = await getEvaluationJobLogs('', 'ns', 'j1')();

    expect(result).toEqual({ logs: 'log output', truncated: false });
  });

  it('should expose the truncation response header', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      headers: {
        get: (name: string) => (name === 'X-Log-Truncated' ? 'true' : 'text/plain'),
      },
      text: () => Promise.resolve('partial log output'),
    });

    const result = await getEvaluationJobLogs('', 'ns', 'j1')();

    expect(result).toEqual({ logs: 'partial log output', truncated: true });
  });

  it('should throw LogFetchError when Content-Type is not text/plain', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: () => Promise.resolve('{}'),
    });

    await expect(getEvaluationJobLogs('', 'ns', 'j1')()).rejects.toThrow(LogFetchError);
    await expect(getEvaluationJobLogs('', 'ns', 'j1')()).rejects.toThrow(
      'Unexpected Content-Type: application/json',
    );
  });

  it('should throw LogFetchError when Content-Type header is missing', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: () => Promise.resolve(''),
    });

    await expect(getEvaluationJobLogs('', 'ns', 'j1')()).rejects.toThrow(
      'Unexpected Content-Type: missing',
    );
  });

  it('should include tail_lines param when provided', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      headers: textPlainHeaders,
      text: () => Promise.resolve(''),
    });

    await getEvaluationJobLogs('', 'ns', 'j1', { tail_lines: 100 })();

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('tail_lines=100'),
      expect.objectContaining({}),
    );
  });

  it('should include timestamps param when provided', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      headers: textPlainHeaders,
      text: () => Promise.resolve(''),
    });

    await getEvaluationJobLogs('', 'ns', 'j1', { timestamps: true })();

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('timestamps=true'),
      expect.objectContaining({}),
    );
  });

  it('should include since_seconds param when provided', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      headers: textPlainHeaders,
      text: () => Promise.resolve(''),
    });

    await getEvaluationJobLogs('', 'ns', 'j1', { since_seconds: 300 })();

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('since_seconds=300'),
      expect.objectContaining({}),
    );
  });

  it('should throw LogFetchError on non-ok response', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500, statusText: 'Internal Server Error' });

    await expect(getEvaluationJobLogs('', 'ns', 'j1')()).rejects.toThrow(LogFetchError);
    await expect(getEvaluationJobLogs('', 'ns', 'j1')()).rejects.toMatchObject({
      statusCode: 500,
    });
  });

  it('should throw LogFetchError with 404 when log API is unavailable', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 404, statusText: 'Not Found' });

    const error = await getEvaluationJobLogs('', 'ns', 'j1')().catch((e: Error) => e);
    expect(error).toBeInstanceOf(LogFetchError);
    expect(isLogApiUnavailable(error as Error)).toBe(true);
  });

  it('should encode the jobId in the URL', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      headers: textPlainHeaders,
      text: () => Promise.resolve(''),
    });

    await getEvaluationJobLogs('', 'ns', 'job/with special')();

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('job%2Fwith%20special'),
      expect.objectContaining({}),
    );
  });

  it('should prepend hostPath to the URL', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      headers: textPlainHeaders,
      text: () => Promise.resolve(''),
    });

    await getEvaluationJobLogs('http://my-host', 'ns', 'j1')();

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringMatching(/^http:\/\/my-host/),
      expect.objectContaining({}),
    );
  });
});

describe('getEvaluationJobBenchmarkLogs', () => {
  const mockFetch = jest.fn();
  const textPlainHeaders = { get: () => 'text/plain' };

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = mockFetch;
  });

  it('should fetch benchmark-specific logs and return text', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      headers: textPlainHeaders,
      text: () => Promise.resolve('benchmark log output'),
    });

    const result = await getEvaluationJobBenchmarkLogs('', 'ns', 'j1', 2)();

    expect(result).toEqual({ logs: 'benchmark log output', truncated: false });
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/evaluations/jobs/j1/benchmarks/2/logs?'),
      expect.objectContaining({}),
    );
  });

  it('should accept text/plain with charset parameter', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      headers: { get: () => 'text/plain; charset=utf-8' },
      text: () => Promise.resolve('output'),
    });

    const result = await getEvaluationJobBenchmarkLogs('', 'ns', 'j1', 0)();

    expect(result).toEqual({ logs: 'output', truncated: false });
  });

  it('should expose an explicit false truncation response header', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      headers: {
        get: (name: string) => (name === 'X-Log-Truncated' ? 'false' : 'text/plain'),
      },
      text: () => Promise.resolve('complete log output'),
    });

    const result = await getEvaluationJobBenchmarkLogs('', 'ns', 'j1', 0)();

    expect(result).toEqual({ logs: 'complete log output', truncated: false });
  });

  it('should throw LogFetchError when Content-Type is not text/plain', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: () => Promise.resolve('{}'),
    });

    await expect(getEvaluationJobBenchmarkLogs('', 'ns', 'j1', 0)()).rejects.toThrow(
      'Unexpected Content-Type: application/json',
    );
  });

  it('should throw LogFetchError when Content-Type header is missing', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: () => Promise.resolve(''),
    });

    await expect(getEvaluationJobBenchmarkLogs('', 'ns', 'j1', 0)()).rejects.toThrow(
      'Unexpected Content-Type: missing',
    );
  });

  it('should include tail_lines param when provided', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      headers: textPlainHeaders,
      text: () => Promise.resolve(''),
    });

    await getEvaluationJobBenchmarkLogs('', 'ns', 'j1', 0, { tail_lines: 50 })();

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('tail_lines=50'),
      expect.objectContaining({}),
    );
  });

  it('should include timestamps param when provided', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      headers: textPlainHeaders,
      text: () => Promise.resolve(''),
    });

    await getEvaluationJobBenchmarkLogs('', 'ns', 'j1', 0, { timestamps: true })();

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('timestamps=true'),
      expect.objectContaining({}),
    );
  });

  it('should include since_seconds param when provided', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      headers: textPlainHeaders,
      text: () => Promise.resolve(''),
    });

    await getEvaluationJobBenchmarkLogs('', 'ns', 'j1', 0, { since_seconds: 300 })();

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('since_seconds=300'),
      expect.objectContaining({}),
    );
  });

  it('should throw LogFetchError on non-ok response', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 503, statusText: 'Service Unavailable' });

    await expect(getEvaluationJobBenchmarkLogs('', 'ns', 'j1', 0)()).rejects.toThrow(LogFetchError);
  });
});
