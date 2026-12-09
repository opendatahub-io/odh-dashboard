/* eslint-disable camelcase */
import { act, waitFor } from '@testing-library/react';
import { useNavigate } from 'react-router-dom';
import { setupTrackingTest } from '~/__tests__/unit/testUtils/setupTrackingTest';

import { cloneCollection, createCollection, patchCollection } from '~/app/api/k8s';
import { useCollectionsContext } from '~/app/context/CollectionsContext';
import { useNotification } from '~/app/hooks/useNotification';
import {
  buildPendingCollection,
  createBenchmarkFromKey,
  updateBenchmarkParameter,
  useCopySuiteForm,
} from '~/app/pages/useCopySuiteForm';
import { testDataRefDefaultValues } from '~/app/schemas/testDataRef.schema';
import { EVAL_HUB_EVENTS } from '~/app/tracking/evalhubTrackingConstants';
import type { Collection, Provider } from '~/app/types';

const { mockTrackEvent, renderHook } = setupTrackingTest();

jest.mock('react-router-dom', () => ({
  useNavigate: jest.fn(),
}));

jest.mock('~/app/api/k8s', () => ({
  cloneCollection: jest.fn(),
  createCollection: jest.fn(),
  patchCollection: jest.fn(),
}));

jest.mock('~/app/hooks/useNotification', () => ({
  useNotification: jest.fn(),
}));

jest.mock('~/app/context/CollectionsContext', () => ({
  useCollectionsContext: jest.fn(),
}));

const mockNavigate = jest.fn();
const mockNotification = {
  success: jest.fn(),
  error: jest.fn(),
  info: jest.fn(),
  warning: jest.fn(),
  remove: jest.fn(),
};

const mockCloneCollection = jest.mocked(cloneCollection);
const mockCreateCollection = jest.mocked(createCollection);
const mockPatchCollection = jest.mocked(patchCollection);
const mockUseNotification = jest.mocked(useNotification);
const mockUseNavigate = jest.mocked(useNavigate);
const mockUseCollectionsContext = jest.mocked(useCollectionsContext);

const mockRefreshCollections = jest.fn();
const defaultSuiteNamePattern =
  /^Curated suite - [A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} (AM|PM)$/;

const sourceCollection: Collection = {
  resource: { id: 'source-collection' },
  name: 'Curated suite',
  description: 'A curated description',
  category: 'language',
  curation_order: 1,
  domains: ['reasoning', 'trustworthiness'],
  tasks: ['text-generation'],
  modalities: ['text'],
  industries: ['technology'],
  evaluation_targets: ['model'],
  custom: { source: 'curated', evaluates: ['model'] },
  pass_criteria: { threshold: 0.8 },
  benchmarks: [
    {
      id: 'benchmark-one',
      provider_id: 'provider-one',
      weight: 1,
      primary_score: { metric: 'accuracy', lower_is_better: false },
      pass_criteria: { threshold: 0.75 },
      parameters: { num_examples: 250, num_few_shot: 3 },
    },
  ],
};

const providers: Provider[] = [
  {
    resource: { id: 'provider-one' },
    name: 'Provider One',
    benchmarks: [
      {
        id: 'benchmark-one',
        name: 'Benchmark One',
        metrics: ['accuracy', 'f1'],
        primary_score: { metric: 'accuracy', lower_is_better: false },
        dataset_size: 1000,
        num_few_shot: 5,
      },
    ],
  },
  {
    resource: { id: 'provider-two' },
    name: 'Provider Two',
    benchmarks: [
      {
        id: 'benchmark-two',
        name: 'Benchmark Two',
        metrics: ['accuracy'],
        primary_score: { metric: 'accuracy', lower_is_better: false },
        dataset_size: 100,
        num_few_shot: 2,
        pass_criteria: { threshold: 0.7 },
      },
    ],
  },
];

const rawMetricProvider: Provider = {
  resource: { id: 'provider-raw' },
  name: 'Raw Metric Provider',
  benchmarks: [
    {
      id: 'benchmark-throughput',
      name: 'Benchmark Throughput',
      metrics: ['output_tokens_per_second', 'mean_ttft_ms'],
      primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
      pass_criteria: { threshold: 250 },
    },
  ],
};

type FormParams = Parameters<typeof useCopySuiteForm>[0];

const defaultParams: FormParams = {
  namespace: 'test-namespace',
  sourceCollection,
  providers,
  providersLoaded: true,
};

const renderForm = (overrides: Partial<FormParams> = {}) =>
  renderHook(() => useCopySuiteForm({ ...defaultParams, ...overrides }));

const createDeferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });

  return { promise, resolve };
};

beforeEach(() => {
  jest.clearAllMocks();
  mockUseNotification.mockReturnValue(mockNotification);
  mockUseNavigate.mockReturnValue(mockNavigate);
  mockUseCollectionsContext.mockReturnValue({
    response: { items: [] },
    loaded: true,
    loadError: undefined,
    refresh: mockRefreshCollections,
  });
});

describe('useCopySuiteForm unsaved changes', () => {
  it.each(['create', 'copy', 'edit'] as const)(
    'should initialize %s mode pristine',
    async (mode) => {
      const { result } = renderForm({
        mode,
        sourceCollection: mode === 'create' ? undefined : sourceCollection,
      });
      await waitFor(() => expect(result.current.suiteName).toBeDefined());
      expect(result.current.isDirty).toBe(false);
    },
  );

  it.each([
    ['name', (form: ReturnType<typeof useCopySuiteForm>) => form.setSuiteName('Edited')],
    [
      'description',
      (form: ReturnType<typeof useCopySuiteForm>) => form.setSuiteDescription('Edited'),
    ],
    [
      'benchmark',
      (form: ReturnType<typeof useCopySuiteForm>) => form.updateBenchmark(0, 'threshold', 42),
    ],
    [
      'selection',
      (form: ReturnType<typeof useCopySuiteForm>) =>
        form.applyBenchmarkSelection(['provider-two:benchmark-two']),
    ],
  ] as const)('should protect an edit to %s', async (_field, edit) => {
    const { result } = renderForm();
    expect(result.current.isDirty).toBe(false);
    await act(async () => edit(result.current));
    expect(result.current.isDirty).toBe(true);
  });

  it('should clear protection after reverting an edit', async () => {
    const { result } = renderForm();
    const name = result.current.suiteName;
    await act(async () => result.current.setSuiteName('Edited'));
    expect(result.current.isDirty).toBe(true);
    await act(async () => result.current.setSuiteName(name));
    expect(result.current.isDirty).toBe(false);
  });

  it.each([{ selectedKeys: [] }, { selectedKeys: ['missing-provider:missing-benchmark'] }])(
    'should protect clearing a pristine edit selection with $selectedKeys',
    async ({ selectedKeys }) => {
      const { result } = renderForm({ mode: 'edit' });
      expect(result.current.benchmarks).not.toHaveLength(0);
      expect(result.current.isDirty).toBe(false);

      await act(async () => result.current.applyBenchmarkSelection(selectedKeys));

      expect(result.current.benchmarks).toHaveLength(0);
      expect(result.current.isDirty).toBe(true);
    },
  );

  it.each([{ selectedKeys: [] }, { selectedKeys: ['missing-provider:missing-benchmark'] }])(
    'should clear protection when restoring an empty create selection with $selectedKeys',
    async ({ selectedKeys }) => {
      const { result } = renderForm({ mode: 'create', sourceCollection: undefined });
      await act(async () => result.current.applyBenchmarkSelection(['provider-one:benchmark-one']));
      expect(result.current.isDirty).toBe(true);

      await act(async () => result.current.applyBenchmarkSelection(selectedKeys));

      expect(result.current.benchmarks).toHaveLength(0);
      expect(result.current.isDirty).toBe(false);
    },
  );

  it('should retain protection for other edits when restoring an empty selection', async () => {
    const { result } = renderForm({ mode: 'create', sourceCollection: undefined });
    await act(async () => {
      result.current.setSuiteName('My collection');
      result.current.applyBenchmarkSelection(['provider-one:benchmark-one']);
    });

    await act(async () => result.current.applyBenchmarkSelection([]));

    expect(result.current.benchmarks).toHaveLength(0);
    expect(result.current.isDirty).toBe(true);
  });
});

describe('createBenchmarkFromKey', () => {
  it('should initialize provider benchmark runtime parameter defaults', () => {
    const benchmark = createBenchmarkFromKey('provider-one:benchmark-one', [
      {
        ...providers[0],
        benchmarks: [{ ...providers[0].benchmarks![0], num_few_shot: 0 }],
      },
    ]);

    expect(benchmark).toEqual(
      expect.objectContaining({
        parameters: [
          { key: 'num_examples', type: 'number', value: 1000 },
          { key: 'num_few_shot', type: 'number', value: 0 },
        ],
        additionalParameters: '',
      }),
    );

    expect(
      buildPendingCollection({
        sourceCollection,
        suiteName: 'New suite',
        suiteDescription: '',
        suiteDomains: [],
        suiteTasks: [],
        suiteModalities: [],
        suiteIndustries: [],
        suiteEvaluates: ['model'],
        benchmarks: [benchmark!],
      }).benchmarks?.[0].parameters,
    ).toEqual({ num_examples: 1000, num_few_shot: 0 });
  });

  it('builds a pending collection for a new suite without a source collection', () => {
    const benchmark = createBenchmarkFromKey('provider-one:benchmark-one', providers)!;

    const pendingCollection = buildPendingCollection({
      suiteName: 'New suite',
      suiteDescription: 'A new description',
      suiteDomains: ['trustworthiness'],
      suiteTasks: [],
      suiteModalities: [],
      suiteIndustries: [],
      suiteEvaluates: ['model'],
      benchmarks: [benchmark],
    });

    expect(pendingCollection).toEqual(
      expect.objectContaining({
        resource: { id: '' },
        name: 'New suite',
        evaluation_targets: ['model'],
        benchmarks: [expect.objectContaining({ id: 'benchmark-one' })],
      }),
    );
    expect(pendingCollection).not.toHaveProperty('pass_criteria');
  });

  it('serializes test_data_ref from the benchmark form values', () => {
    const benchmark = createBenchmarkFromKey('provider-one:benchmark-one', providers)!;

    expect(
      buildPendingCollection({
        suiteName: 'New suite',
        suiteDescription: '',
        suiteDomains: [],
        suiteTasks: [],
        suiteModalities: [],
        suiteIndustries: [],
        suiteEvaluates: ['model'],
        benchmarks: [
          {
            ...benchmark,
            testDataRef: {
              ...testDataRefDefaultValues,
              source: 's3',
              bucket: 'eval-data',
              key: 'ragas/dataset.jsonl',
              secretRef: 'my-s3-secret',
            },
          },
        ],
      }).benchmarks?.[0].test_data_ref,
    ).toEqual({
      type: 'data_set',
      s3: {
        bucket: 'eval-data',
        key: 'ragas/dataset.jsonl',
        secret_ref: 'my-s3-secret',
      },
    });
  });

  it('omits test_data_ref when the source is none', () => {
    const benchmark = createBenchmarkFromKey('provider-one:benchmark-one', providers)!;

    expect(
      buildPendingCollection({
        suiteName: 'New suite',
        suiteDescription: '',
        suiteDomains: [],
        suiteTasks: [],
        suiteModalities: [],
        suiteIndustries: [],
        suiteEvaluates: ['model'],
        benchmarks: [benchmark],
      }).benchmarks?.[0].test_data_ref,
    ).toBeUndefined();
  });

  it('should preserve raw metric thresholds from provider benchmarks', () => {
    const benchmark = createBenchmarkFromKey('provider-raw:benchmark-throughput', [
      rawMetricProvider,
    ]);

    expect(benchmark).toEqual(
      expect.objectContaining({
        primaryMetric: 'output_tokens_per_second',
        threshold: 250,
      }),
    );

    expect(
      buildPendingCollection({
        suiteName: 'New suite',
        suiteDescription: '',
        suiteDomains: [],
        suiteTasks: [],
        suiteModalities: [],
        suiteIndustries: [],
        suiteEvaluates: ['model'],
        benchmarks: [benchmark!],
      }).benchmarks?.[0].pass_criteria,
    ).toEqual({ threshold: 250 });
  });
});

describe('useCopySuiteForm', () => {
  it('should initialize suite fields and benchmark fields from the source collection', async () => {
    const result = renderForm();

    await waitFor(() =>
      expect(result.result.current.suiteName).toMatch(
        /^Curated suite - [A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} (AM|PM)$/,
      ),
    );

    expect(result.result.current.suiteDescription).toBe('A curated description');
    expect(result.result.current.suiteDomains).toEqual(['reasoning', 'trustworthiness']);
    expect(result.result.current.suiteTasks).toEqual(['text-generation']);
    expect(result.result.current.suiteModalities).toEqual(['text']);
    expect(result.result.current.suiteIndustries).toEqual(['technology']);
    expect(result.result.current.suiteEvaluates).toEqual(['model']);
    expect(result.result.current.benchmarks).toEqual([
      expect.objectContaining({
        id: 'benchmark-one',
        providerId: 'provider-one',
        name: 'Benchmark One',
        weight: 1,
        primaryMetric: 'accuracy',
        parameters: [
          { key: 'num_examples', type: 'number', value: 250 },
          { key: 'num_few_shot', type: 'number', value: 3 },
        ],
        additionalParameters: '',
        threshold: 75,
        availableMetrics: ['accuracy', 'f1'],
      }),
    ]);
    await waitFor(() => expect(result.result.current.isValid).toBe(true));
  });

  it('should hydrate test data refs from the source collection benchmarks', async () => {
    const result = renderForm({
      sourceCollection: {
        ...sourceCollection,
        benchmarks: [
          {
            ...sourceCollection.benchmarks![0],
            test_data_ref: {
              type: 'data_set',
              s3: { bucket: 'eval-data', key: 'ragas', secret_ref: 's3-secret' },
            },
          },
        ],
      },
    });

    await waitFor(() => expect(result.result.current.benchmarks[0].id).toBe('benchmark-one'));
    expect(result.result.current.benchmarks[0].testDataRef).toEqual({
      ...testDataRefDefaultValues,
      source: 's3',
      type: 'data_set',
      bucket: 'eval-data',
      key: 'ragas',
      secretRef: 's3-secret',
    });

    const pending = result.result.current.buildPendingCollection();
    expect(pending?.benchmarks?.[0].test_data_ref).toEqual({
      type: 'data_set',
      s3: { bucket: 'eval-data', key: 'ragas', secret_ref: 's3-secret' },
    });
  });

  it('should preserve a pre_recorded_data test data ref through hydrate and serialize', async () => {
    const result = renderForm({
      sourceCollection: {
        ...sourceCollection,
        benchmarks: [
          {
            ...sourceCollection.benchmarks![0],
            test_data_ref: {
              type: 'pre_recorded_data',
              pvc: { claim_name: 'responses' },
            },
          },
        ],
      },
    });

    await waitFor(() => expect(result.result.current.benchmarks[0].id).toBe('benchmark-one'));
    expect(result.result.current.benchmarks[0].testDataRef).toEqual({
      ...testDataRefDefaultValues,
      source: 'pvc',
      type: 'pre_recorded_data',
      claimName: 'responses',
    });

    const pending = result.result.current.buildPendingCollection();
    expect(pending?.benchmarks?.[0].test_data_ref).toEqual({
      type: 'pre_recorded_data',
      pvc: { claim_name: 'responses' },
    });
  });

  it('should update a benchmark test data ref through updateBenchmark', async () => {
    const result = renderForm();
    await waitFor(() => expect(result.result.current.benchmarks[0].id).toBe('benchmark-one'));

    act(() => {
      result.result.current.updateBenchmark(0, 'testDataRef', {
        ...testDataRefDefaultValues,
        source: 'pvc',
        claimName: 'eval-datasets-pvc',
        subPath: 'benchmark-a',
      });
    });

    const pending = result.result.current.buildPendingCollection();
    expect(pending?.benchmarks?.[0].test_data_ref).toEqual({
      type: 'data_set',
      pvc: { claim_name: 'eval-datasets-pvc', sub_path: 'benchmark-a' },
    });
  });

  it('should reuse the suite editor to update an unrun source collection', async () => {
    const patchFetcher = jest.fn().mockResolvedValue({
      ...sourceCollection,
      name: 'Updated suite',
    });
    mockPatchCollection.mockReturnValue(patchFetcher);
    const result = renderForm({ mode: 'edit' });

    await waitFor(() => expect(result.result.current.suiteName).toBe(sourceCollection.name));
    await waitFor(() => expect(result.result.current.isValid).toBe(true));

    act(() => {
      result.result.current.setSuiteName('Updated suite');
    });

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    expect(mockPatchCollection).toHaveBeenCalledWith(
      '',
      'test-namespace',
      sourceCollection.resource.id,
      expect.any(Array),
    );
    expect(mockPatchCollection.mock.calls[0]?.[3]).toEqual(
      expect.arrayContaining([{ op: 'replace', path: '/name', value: 'Updated suite' }]),
    );
    expect(mockPatchCollection.mock.calls[0]?.[3]).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ path: '/benchmarks' })]),
    );
    expect(mockPatchCollection.mock.calls[0]?.[3]).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ path: '/pass_criteria' })]),
    );
    expect(mockCloneCollection).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/evaluation/test-namespace?tab=evaluate');
  });

  it('should preview source benchmark settings when an edit does not patch benchmarks', async () => {
    const editSourceCollection: Collection = {
      ...sourceCollection,
      benchmarks: [
        {
          id: 'benchmark-one',
          provider_id: 'provider-one',
          primary_score: { metric: 'accuracy', lower_is_better: false },
        },
      ],
    };
    const result = renderForm({ mode: 'edit', sourceCollection: editSourceCollection });
    await waitFor(() => expect(result.result.current.suiteName).toBe(editSourceCollection.name));

    act(() => result.result.current.setSuiteName('Updated suite'));
    expect(result.result.current.buildPendingCollection()?.benchmarks).toEqual(
      editSourceCollection.benchmarks,
    );
  });

  it('should preserve untouched source benchmark settings when another benchmark is edited', async () => {
    const editSourceCollection: Collection = {
      ...sourceCollection,
      benchmarks: [
        {
          ...sourceCollection.benchmarks![0],
          weight: 0.8,
          pass_criteria: { threshold: 0.755 },
        },
        {
          id: 'benchmark-two',
          provider_id: 'provider-two',
          weight: 0.2,
          primary_score: { metric: 'accuracy', lower_is_better: false },
          pass_criteria: { threshold: 0.645 },
          parameters: { num_examples: 42 },
        },
      ],
    };
    const patchFetcher = jest.fn().mockResolvedValue({
      ...editSourceCollection,
      name: 'Updated suite',
    });
    mockPatchCollection.mockReturnValue(patchFetcher);
    const result = renderForm({ mode: 'edit', sourceCollection: editSourceCollection });

    await waitFor(() => expect(result.result.current.suiteName).toBe(editSourceCollection.name));
    await waitFor(() => expect(result.result.current.isValid).toBe(true));

    act(() => {
      result.result.current.updateBenchmark(0, 'threshold', 80);
    });

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    const benchmarkOperation = mockPatchCollection.mock.calls[0]?.[3].find(
      (operation) => operation.path === '/benchmarks',
    );
    expect(benchmarkOperation).toEqual({
      op: 'replace',
      path: '/benchmarks',
      value: [
        expect.objectContaining({
          id: 'benchmark-one',
          pass_criteria: { threshold: 0.8 },
        }),
        editSourceCollection.benchmarks![1],
      ],
    });
  });

  it('should reject save-only edits after the source collection has been run', async () => {
    const result = renderForm({
      mode: 'edit',
      sourceCollection: { ...sourceCollection, status: { run_count: 1 } },
    });

    await waitFor(() => expect(result.result.current.suiteName).toBe(sourceCollection.name));
    await waitFor(() => expect(result.result.current.isValid).toBe(true));

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    expect(mockPatchCollection).not.toHaveBeenCalled();
    expect(mockNotification.error).toHaveBeenCalledWith(
      'Failed to update collection',
      'Collections cannot be edited after they have been run.',
    );
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('should fall back to another provider when the matching provider lacks the benchmark', async () => {
    const cloneFetcher = jest.fn().mockResolvedValue({
      resource: { id: 'saved-collection' },
      name: 'Saved suite',
    } as Collection);
    mockCloneCollection.mockReturnValue(cloneFetcher);
    const result = renderForm({
      sourceCollection: {
        ...sourceCollection,
        benchmarks: [
          {
            id: 'benchmark-two',
            provider_id: 'provider-one',
            weight: 1,
          },
        ],
      },
      providers: [{ ...providers[0], benchmarks: [] }, providers[1]],
    });

    await waitFor(() => expect(result.result.current.benchmarks).toHaveLength(1));

    expect(result.result.current.benchmarks[0]).toEqual(
      expect.objectContaining({
        id: 'benchmark-two',
        providerId: 'provider-two',
        name: 'Benchmark Two',
        availableMetrics: ['accuracy'],
      }),
    );

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    expect(mockCloneCollection).toHaveBeenCalledWith(
      '',
      'test-namespace',
      'source-collection',
      expect.objectContaining({
        benchmarks: [
          expect.objectContaining({
            id: 'benchmark-two',
            provider_id: 'provider-two',
          }),
        ],
      }),
    );
  });

  // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
  // it('should preserve multiple valid evaluates values while removing duplicates and invalid values', async () => {
  it('should initialize copied suites with the model evaluation target', async () => {
    const result = renderForm({
      sourceCollection: {
        ...sourceCollection,
        evaluation_targets: ['model', 'agent', 'model', 'unsupported'],
      },
    });

    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
    // expect(result.result.current.suiteEvaluates).toEqual(['model', 'agent']);
    expect(result.result.current.suiteEvaluates).toEqual(['model']);
  });

  // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
  // it('should preserve an explicitly empty evaluation targets array', async () => {
  it('should initialize copied suites with the model target when source targets are empty', async () => {
    const result = renderForm({
      sourceCollection: {
        ...sourceCollection,
        evaluation_targets: [],
        custom: { source: 'curated', evaluates: 'traces' },
      },
    });

    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
    // expect(result.result.current.suiteEvaluates).toEqual([]);
    expect(result.result.current.suiteEvaluates).toEqual(['model']);
  });

  it('should remove duplicate collection metadata values on initialization', async () => {
    const result = renderForm({
      sourceCollection: {
        ...sourceCollection,
        domains: ['reasoning', 'reasoning'],
        tasks: ['reasoning', 'reasoning'],
        modalities: ['text', 'text'],
        industries: ['technology', 'technology'],
      },
    });

    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    expect(result.result.current.suiteDomains).toEqual(['reasoning']);
    expect(result.result.current.suiteTasks).toEqual(['reasoning']);
    expect(result.result.current.suiteModalities).toEqual(['text']);
    expect(result.result.current.suiteIndustries).toEqual(['technology']);
  });

  it('should fall back to a supported source category when domains are absent', async () => {
    const result = renderForm({
      sourceCollection: {
        ...sourceCollection,
        domains: undefined,
        category: 'trustworthiness',
      },
    });

    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    expect(result.result.current.suiteDomains).toEqual(['trustworthiness']);
  });

  it('should not copy a legacy category into domains when it is not supported', async () => {
    const result = renderForm({
      sourceCollection: { ...sourceCollection, domains: undefined, category: 'safety' },
    });

    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    expect(result.result.current.suiteDomains).toEqual([]);
  });

  it('should preserve an explicitly empty domains array instead of falling back to category', async () => {
    const result = renderForm({
      sourceCollection: { ...sourceCollection, domains: [], category: 'safety' },
    });

    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    expect(result.result.current.suiteDomains).toEqual([]);
  });

  it('should create a blank suite through the create collection endpoint', async () => {
    const createdCollection = {
      resource: { id: 'created-collection' },
      name: 'New suite',
    } as Collection;
    const createFetcher = jest.fn().mockResolvedValue(createdCollection);
    mockCreateCollection.mockReturnValue(createFetcher);
    const result = renderForm({ mode: 'create', sourceCollection: undefined });

    await waitFor(() => expect(result.result.current.suiteName).toBe(''));
    // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
    // expect(result.result.current.suiteEvaluates).toEqual([]);
    expect(result.result.current.suiteEvaluates).toEqual(['model']);

    act(() => {
      result.result.current.form.setValue('suiteName', 'New suite', { shouldValidate: true });
      result.result.current.form.setValue('suiteDescription', 'A new suite', {
        shouldValidate: true,
      });
      result.result.current.form.setValue('suiteDomains', ['trustworthiness', 'reasoning'], {
        shouldValidate: true,
      });
      result.result.current.form.setValue('suiteTasks', ['classification'], {
        shouldValidate: true,
      });
      result.result.current.form.setValue('suiteModalities', ['text'], {
        shouldValidate: true,
      });
      result.result.current.form.setValue('suiteIndustries', ['technology'], {
        shouldValidate: true,
      });
      result.result.current.form.setValue('suiteEvaluates', ['model'], {
        shouldValidate: true,
      });
      result.result.current.form.setValue('benchmarks', [
        {
          id: 'benchmark-one',
          providerId: 'provider-one',
          name: 'Benchmark One',
          weight: 1,
          primaryMetric: 'accuracy',
          lowerIsBetter: false,
          metricDirections: { accuracy: false },
          parameters: [{ key: 'num_examples', type: 'number', value: 250 }],
          additionalParameters: '{"seed":42,"labels":["nightly"]}',
          threshold: 70,
          availableMetrics: ['accuracy'],
          testDataRef: { ...testDataRefDefaultValues },
        },
      ]);
    });

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    expect(mockCreateCollection).toHaveBeenCalledWith(
      '',
      'test-namespace',
      expect.objectContaining({
        name: 'New suite',
        description: 'A new suite',
        domains: ['trustworthiness', 'reasoning'],
        evaluation_targets: ['model'],
        benchmarks: [
          expect.objectContaining({
            id: 'benchmark-one',
            provider_id: 'provider-one',
          }),
        ],
      }),
    );
    expect(mockCreateCollection.mock.calls[0]?.[2]).not.toHaveProperty('pass_criteria');
    expect(mockCreateCollection).toHaveBeenCalledWith(
      '',
      'test-namespace',
      expect.not.objectContaining({ custom: expect.anything() }),
    );
    expect(createFetcher).toHaveBeenCalledWith({ signal: expect.any(AbortSignal) });
    expect(mockNotification.success).toHaveBeenCalledWith(
      'Collection created',
      '"New suite" has been added to your collections.',
    );
    expect(mockNavigate).toHaveBeenCalledWith('/evaluation/test-namespace?tab=evaluate');
    expect(mockCloneCollection).not.toHaveBeenCalled();

    const savedCall = mockTrackEvent.mock.calls.find(
      ([eventName]) => eventName === EVAL_HUB_EVENTS.COLLECTION_SAVED,
    );
    expect(savedCall?.[1]).toEqual(
      expect.objectContaining({
        outcome: 'submit',
        success: true,
        saveMode: 'create',
        action: 'save',
        fromCurated: false,
        countOfEvaluatesAssetTypes: 1,
        suiteDomains: JSON.stringify(['trustworthiness', 'reasoning']),
        suiteTasks: JSON.stringify(['classification']),
        suiteModalities: JSON.stringify(['text']),
        suiteIndustries: JSON.stringify(['technology']),
        suiteEvaluates: JSON.stringify(['model']),
        benchmarkCount: 1,
        benchmarks: 'Benchmark One',
        benchmarkParameterKeys: JSON.stringify(['num_examples']),
        hasAdditionalParameters: true,
      }),
    );
    expect(savedCall?.[1]).not.toHaveProperty('suiteThreshold');
    expect(savedCall?.[1]).not.toHaveProperty('sourceCollectionId');
    expect(savedCall?.[1]).not.toHaveProperty('suiteName');
    expect(savedCall?.[1]).not.toHaveProperty('suiteDescription');
  });

  // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
  // it('should submit an empty evaluation_targets array for a create suite with no evaluates selected', async () => {
  it('should submit the model evaluation target for a create suite', async () => {
    const createFetcher = jest.fn().mockResolvedValue({
      resource: { id: 'created-collection' },
      name: 'New suite',
    } as Collection);
    mockCreateCollection.mockReturnValue(createFetcher);
    const result = renderForm({ mode: 'create', sourceCollection: undefined });

    await waitFor(() => expect(result.result.current.suiteName).toBe(''));

    act(() => {
      result.result.current.form.setValue('suiteName', 'New suite', { shouldValidate: true });
      result.result.current.form.setValue('suiteDomains', ['reasoning'], { shouldValidate: true });
      result.result.current.form.setValue('benchmarks', [
        {
          id: 'benchmark-one',
          providerId: 'provider-one',
          name: 'Benchmark One',
          weight: 1,
          parameters: [],
          threshold: 70,
          availableMetrics: [],
          testDataRef: { ...testDataRefDefaultValues },
        },
      ]);
    });

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    expect(mockCreateCollection).toHaveBeenCalledWith(
      '',
      'test-namespace',
      expect.objectContaining({
        // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
        // evaluation_targets: [],
        evaluation_targets: ['model'],
      }),
    );
    expect(mockCreateCollection.mock.calls[0]?.[2]).not.toHaveProperty('category');
    expect(mockCreateCollection.mock.calls[0]?.[2]).not.toHaveProperty('evaluation_targets', [
      'agent',
    ]);
  });

  it('should reject a create save when the collection category is missing', async () => {
    const result = renderForm({ mode: 'create', sourceCollection: undefined });

    await waitFor(() => expect(result.result.current.suiteName).toBe(''));
    act(() => {
      result.result.current.form.setValue('suiteName', 'New suite', { shouldValidate: true });
      result.result.current.form.setValue('benchmarks', [
        {
          id: 'benchmark-one',
          providerId: 'provider-one',
          name: 'Benchmark One',
          weight: 1,
          parameters: [],
          threshold: 70,
          availableMetrics: [],
          testDataRef: { ...testDataRefDefaultValues },
        },
      ]);
    });

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    expect(result.result.current.isSettingsValid).toBe(false);
    expect(result.result.current.form.formState.errors.suiteDomains?.message).toBe(
      'At least one category is required',
    );
    expect(mockCreateCollection).not.toHaveBeenCalled();
  });

  it('should create a collection for a create-and-run flow', async () => {
    const createdCollection = {
      resource: { id: 'created-collection' },
      name: 'New suite',
      benchmarks: [{ id: 'benchmark-one' }],
    } as Collection;
    const createFetcher = jest.fn().mockResolvedValue(createdCollection);
    mockCreateCollection.mockReturnValue(createFetcher);
    const result = renderForm({ mode: 'create', sourceCollection: undefined });

    await waitFor(() => expect(result.result.current.suiteName).toBe(''));

    act(() => {
      result.result.current.form.setValue('suiteName', 'New suite', { shouldValidate: true });
      result.result.current.form.setValue('suiteDomains', ['reasoning'], { shouldValidate: true });
      result.result.current.form.setValue('benchmarks', [
        {
          id: 'benchmark-one',
          providerId: 'provider-one',
          name: 'Benchmark One',
          weight: 1,
          parameters: [],
          threshold: 70,
          availableMetrics: [],
          testDataRef: { ...testDataRefDefaultValues },
        },
      ]);
    });

    let resolvedCollection: Collection | undefined;
    await act(async () => {
      resolvedCollection = await result.result.current.createCollectionForRun();
    });

    expect(resolvedCollection).toBe(createdCollection);
    expect(mockCreateCollection).toHaveBeenCalledWith(
      '',
      'test-namespace',
      expect.objectContaining({ name: 'New suite' }),
    );
    expect(createFetcher).toHaveBeenCalledWith({ signal: expect.any(AbortSignal) });
    const runSelectedCall = mockTrackEvent.mock.calls.find(
      ([eventName]) => eventName === EVAL_HUB_EVENTS.BENCHMARK_RUN_SELECTED,
    );
    expect(runSelectedCall?.[1]).toEqual(
      expect.objectContaining({
        runType: 'collection',
        benchmarkTypes: JSON.stringify(['benchmark-one']),
        countOfBenchmarks: 1,
        collection_type: 'custom',
      }),
    );
    expect(runSelectedCall?.[1]).not.toHaveProperty('collectionName');
    const saveAndRunCall = mockTrackEvent.mock.calls.find(
      ([eventName]) => eventName === EVAL_HUB_EVENTS.COLLECTION_SAVED,
    );
    expect(saveAndRunCall?.[1]).toEqual(
      expect.objectContaining({
        success: true,
        saveMode: 'create',
        action: 'save_and_run',
        fromCurated: false,
      }),
    );
    expect(saveAndRunCall?.[1]).not.toHaveProperty('sourceCollectionId');
    expect(mockRefreshCollections).toHaveBeenCalledTimes(1);
  });

  it('should report create failures from a create-only save', async () => {
    const createFetcher = jest.fn().mockRejectedValue(new Error('Create failed'));
    mockCreateCollection.mockReturnValue(createFetcher);
    const result = renderForm({ mode: 'create', sourceCollection: undefined });

    await waitFor(() => expect(result.result.current.suiteName).toBe(''));

    act(() => {
      result.result.current.form.setValue('suiteName', 'New suite', { shouldValidate: true });
      result.result.current.form.setValue('suiteDomains', ['reasoning'], { shouldValidate: true });
      result.result.current.form.setValue('benchmarks', [
        {
          id: 'benchmark-one',
          providerId: 'provider-one',
          name: 'Benchmark One',
          weight: 1,
          parameters: [],
          threshold: 70,
          availableMetrics: [],
          testDataRef: { ...testDataRefDefaultValues },
        },
      ]);
    });

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    expect(mockNotification.error).toHaveBeenCalledWith(
      'Failed to create collection',
      'Create failed',
    );
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(result.result.current.isSubmitting).toBe(false);
  });

  it('should append the current timestamp to the copied suite name', async () => {
    const toLocaleStringSpy = jest
      .spyOn(Date.prototype, 'toLocaleString')
      .mockReturnValue('Sep 8, 2026, 11:56 AM');

    try {
      const result = renderForm();

      await waitFor(() =>
        expect(result.result.current.suiteName).toBe('Curated suite - Sep 8, 2026, 11:56 AM'),
      );
      expect(toLocaleStringSpy).toHaveBeenCalledWith('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
    } finally {
      toLocaleStringSpy.mockRestore();
    }
  });

  // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
  // it('should fall back to legacy custom evaluates metadata when evaluation_targets is absent', async () => {
  it('should use the model target when legacy custom evaluates metadata is present', async () => {
    const legacySourceCollection: Collection = {
      ...sourceCollection,
      evaluation_targets: undefined,
      custom: { source: 'curated', evaluates: ['traces'] },
    };
    const result = renderForm({ sourceCollection: legacySourceCollection });

    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
    // expect(result.result.current.suiteEvaluates).toEqual(['traces']);
    expect(result.result.current.suiteEvaluates).toEqual(['model']);
  });

  // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
  // it('should leave evaluates blank when the source has no evaluates metadata', async () => {
  it('should use the model target when the source has no evaluates metadata', async () => {
    const sourceWithoutEvaluates: Collection = {
      ...sourceCollection,
      evaluation_targets: undefined,
      custom: { source: 'curated' },
    };
    const result = renderForm({ sourceCollection: sourceWithoutEvaluates });

    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
    // expect(result.result.current.suiteEvaluates).toEqual([]);
    expect(result.result.current.suiteEvaluates).toEqual(['model']);
  });

  // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
  // it('should fall back to provider evaluates metadata when collection metadata is absent', async () => {
  it('should use the model target when provider evaluates metadata is present', async () => {
    const sourceWithoutEvaluates: Collection = {
      ...sourceCollection,
      evaluation_targets: undefined,
      custom: { source: 'curated' },
    };
    const providerWithEvaluates: Provider = {
      ...providers[0],
      agent: { evaluates: ['guardrails'] },
    };
    const result = renderForm({
      sourceCollection: sourceWithoutEvaluates,
      providers: [providerWithEvaluates, ...providers.slice(1)],
    });

    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
    // expect(result.result.current.suiteEvaluates).toEqual(['guardrails']);
    expect(result.result.current.suiteEvaluates).toEqual(['model']);
  });

  it('should map returned primitive parameters to fields and keep other parameters in JSON', async () => {
    const collectionWithFewShotAlias: Collection = {
      ...sourceCollection,
      benchmarks: [
        {
          id: 'benchmark-one',
          provider_id: 'provider-one',
          weight: 1,
          primary_score: { metric: 'accuracy', lower_is_better: false },
          parameters: {
            num_examples: 250,
            num_fewshot: 0,
            blocking_subtask: 'harmless',
            blocking_subtask_threshold: 0.7,
          },
        },
      ],
    };

    const result = renderForm({ sourceCollection: collectionWithFewShotAlias });

    await waitFor(() => expect(result.result.current.benchmarks).toHaveLength(1));

    expect(result.result.current.benchmarks[0]).toEqual(
      expect.objectContaining({
        parameters: [
          { key: 'blocking_subtask', type: 'text', value: 'harmless' },
          { key: 'blocking_subtask_threshold', type: 'number', value: 0.7 },
          { key: 'num_examples', type: 'number', value: 250 },
          { key: 'num_fewshot', type: 'number', value: 0 },
        ],
        additionalParameters: '',
      }),
    );
  });

  it('should retain complex parameters in advanced JSON while rendering primitive parameters', async () => {
    const result = renderForm({
      sourceCollection: {
        ...sourceCollection,
        benchmarks: [
          {
            ...sourceCollection.benchmarks![0],
            parameters: {
              secondary_metric: 'accuracy_amb',
              secondary_threshold: 0.7,
              enabled: true,
              nested: { mode: 'strict' },
            },
          },
        ],
      },
    });

    await waitFor(() => expect(result.result.current.benchmarks).toHaveLength(1));

    expect(result.result.current.benchmarks[0].parameters).toEqual([
      { key: 'enabled', type: 'boolean', value: true },
      { key: 'secondary_metric', type: 'text', value: 'accuracy_amb' },
      { key: 'secondary_threshold', type: 'number', value: 0.7 },
    ]);
    expect(result.result.current.benchmarks[0].additionalParameters).toBe(
      JSON.stringify({ nested: { mode: 'strict' } }, null, 2),
    );
  });

  it('should serialize edited dynamic values and omit cleared fields from the payload', async () => {
    const result = renderForm({
      sourceCollection: {
        ...sourceCollection,
        benchmarks: [
          {
            ...sourceCollection.benchmarks![0],
            parameters: {
              enabled: true,
              secondary_metric: 'accuracy_amb',
              secondary_threshold: 0.7,
              nested: { mode: 'strict' },
            },
          },
        ],
      },
    });

    await waitFor(() => expect(result.result.current.benchmarks).toHaveLength(1));

    act(() => {
      const [{ parameters: initialParameters }] = result.result.current.benchmarks;
      let parameters = initialParameters;
      parameters = updateBenchmarkParameter(parameters, 'enabled', 'false');
      parameters = updateBenchmarkParameter(parameters, 'secondary_threshold', '0.8');
      parameters = updateBenchmarkParameter(parameters, 'secondary_metric', '');
      result.result.current.updateBenchmark(0, 'parameters', parameters);
    });

    const pending = result.result.current.buildPendingCollection();
    expect(pending?.benchmarks?.[0].parameters).toEqual({
      enabled: false,
      nested: { mode: 'strict' },
      secondary_threshold: 0.8,
    });
  });

  it('should initialize with loaded providers when the collection resolves first', async () => {
    const collectionWithDefaults: Collection = {
      ...sourceCollection,
      benchmarks: [
        {
          id: 'benchmark-one',
          provider_id: 'provider-one',
          weight: 1,
        },
      ],
    };
    const result = renderHook((params: FormParams) => useCopySuiteForm(params), {
      initialProps: {
        ...defaultParams,
        sourceCollection: undefined,
        providers: [],
        providersLoaded: false,
      } as FormParams,
    });

    result.rerender({
      ...defaultParams,
      sourceCollection: collectionWithDefaults,
      providers: [],
      providersLoaded: false,
    });

    expect(result.result.current.suiteName).toBe('');
    expect(result.result.current.benchmarks).toEqual([]);

    result.rerender({
      ...defaultParams,
      sourceCollection: collectionWithDefaults,
      providers,
      providersLoaded: true,
    });

    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    expect(result.result.current.benchmarks).toEqual([
      expect.objectContaining({
        id: 'benchmark-one',
        name: 'Benchmark One',
        parameters: [],
        additionalParameters: '',
        primaryMetric: 'accuracy',
        threshold: 70,
        availableMetrics: ['accuracy', 'f1'],
      }),
    ]);
  });

  it('should treat limit as a regular dynamic parameter', async () => {
    const result = renderForm({
      sourceCollection: {
        ...sourceCollection,
        benchmarks: [
          {
            ...sourceCollection.benchmarks![0],
            parameters: { limit: 1500, num_few_shot: 3 },
          },
        ],
      },
    });

    expect(result.result.current.benchmarks[0]).toEqual(
      expect.objectContaining({
        parameters: [
          { key: 'limit', type: 'number', value: 1500 },
          { key: 'num_few_shot', type: 'number', value: 3 },
        ],
      }),
    );
  });

  it('should initialize an empty dynamic parameter list when the collection has no parameters', async () => {
    const result = renderForm({
      sourceCollection: {
        ...sourceCollection,
        benchmarks: [
          {
            id: 'benchmark-one',
            provider_id: 'provider-one',
            weight: 1,
            pass_criteria: { threshold: 0.75 },
          },
        ],
      },
    });

    expect(result.result.current.benchmarks[0]).toEqual(
      expect.objectContaining({
        parameters: [],
        additionalParameters: '',
      }),
    );
  });

  it('should update suite and benchmark values', async () => {
    const result = renderForm();
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    act(() => {
      result.result.current.setSuiteName('Updated suite');
      result.result.current.setSuiteDescription('Updated description');
      result.result.current.setSuiteEvaluates(['traces']);
      const [benchmark] = result.result.current.benchmarks;
      result.result.current.updateBenchmark(
        0,
        'parameters',
        updateBenchmarkParameter(benchmark.parameters, 'num_examples', '500'),
      );
      result.result.current.updateBenchmark(0, 'threshold', 85);
    });

    expect(result.result.current.suiteName).toBe('Updated suite');
    expect(result.result.current.suiteDescription).toBe('Updated description');
    // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
    // expect(result.result.current.suiteEvaluates).toEqual(['traces']);
    expect(result.result.current.suiteEvaluates).toEqual(['model']);
    expect(result.result.current.benchmarks[0]).toEqual(
      expect.objectContaining({
        parameters: [
          { key: 'num_examples', type: 'number', value: 500 },
          { key: 'num_few_shot', type: 'number', value: 3 },
        ],
        threshold: 85,
      }),
    );
  });

  it('should preserve raw metric thresholds in pending and clone requests', async () => {
    const rawSourceCollection: Collection = {
      ...sourceCollection,
      benchmarks: [
        {
          id: 'benchmark-throughput',
          provider_id: 'provider-raw',
          weight: 1,
          primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
          pass_criteria: { threshold: 250 },
        },
      ],
    };
    const cloneFetcher = jest.fn().mockResolvedValue({
      resource: { id: 'saved-collection' },
      name: 'Saved suite',
    } as Collection);
    mockCloneCollection.mockReturnValue(cloneFetcher);
    const result = renderForm({
      sourceCollection: rawSourceCollection,
      providers: [rawMetricProvider],
    });

    await waitFor(() => expect(result.result.current.benchmarks).toHaveLength(1));
    expect(result.result.current.benchmarks[0]).toEqual(
      expect.objectContaining({
        primaryMetric: 'output_tokens_per_second',
        threshold: 250,
      }),
    );
    await waitFor(() => expect(result.result.current.isValid).toBe(true));

    expect(result.result.current.buildPendingCollection()?.benchmarks?.[0].pass_criteria).toEqual({
      threshold: 250,
    });

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    expect(mockCloneCollection).toHaveBeenCalledWith(
      '',
      'test-namespace',
      'source-collection',
      expect.objectContaining({
        pass_criteria: { threshold: 0.8 },
        benchmarks: [expect.objectContaining({ pass_criteria: { threshold: 250 } })],
      }),
    );
  });

  it('should convert percentage thresholds in pending and clone requests', async () => {
    const cloneFetcher = jest.fn().mockResolvedValue({
      resource: { id: 'saved-collection' },
      name: 'Saved suite',
    } as Collection);
    mockCloneCollection.mockReturnValue(cloneFetcher);
    const result = renderForm();

    await waitFor(() => expect(result.result.current.benchmarks).toHaveLength(1));
    expect(result.result.current.benchmarks[0].threshold).toBe(75);
    expect(result.result.current.buildPendingCollection()?.benchmarks?.[0].pass_criteria).toEqual({
      threshold: 0.75,
    });

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    expect(mockCloneCollection).toHaveBeenCalledWith(
      '',
      'test-namespace',
      'source-collection',
      expect.objectContaining({
        benchmarks: [expect.objectContaining({ pass_criteria: { threshold: 0.75 } })],
      }),
    );
  });

  it('should use the provider threshold converted for the selected metric', async () => {
    const rawSourceCollection: Collection = {
      ...sourceCollection,
      benchmarks: [
        {
          id: 'benchmark-throughput',
          provider_id: 'provider-raw',
          weight: 1,
          primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
          pass_criteria: { threshold: 250 },
        },
      ],
    };
    const result = renderForm({
      sourceCollection: rawSourceCollection,
      providers: [rawMetricProvider],
    });

    await waitFor(() => expect(result.result.current.benchmarks).toHaveLength(1));

    act(() => result.result.current.updateBenchmark(0, 'primaryMetric', 'mean_ttft_ms'));
    expect(result.result.current.benchmarks[0]).toEqual(
      expect.objectContaining({ primaryMetric: 'mean_ttft_ms', threshold: 250 }),
    );

    act(() => result.result.current.updateBenchmark(0, 'threshold', 12));
    act(() => result.result.current.updateBenchmark(0, 'primaryMetric', 'mean_ttft_ms'));
    expect(result.result.current.benchmarks[0].threshold).toBe(12);
  });

  it('should convert a provider threshold to the percentage scale for the selected metric', async () => {
    const percentageProvider: Provider = {
      resource: { id: 'provider-percentage' },
      name: 'Percentage Provider',
      benchmarks: [
        {
          id: 'benchmark-percentage',
          name: 'Benchmark Percentage',
          metrics: ['output_tokens_per_second', 'accuracy'],
          primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
          pass_criteria: { threshold: 0.65 },
        },
      ],
    };
    const rawSourceCollection: Collection = {
      ...sourceCollection,
      benchmarks: [
        {
          id: 'benchmark-percentage',
          provider_id: 'provider-percentage',
          weight: 1,
          primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
          pass_criteria: { threshold: 250 },
        },
      ],
    };
    const result = renderForm({
      sourceCollection: rawSourceCollection,
      providers: [percentageProvider],
    });

    await waitFor(() => expect(result.result.current.benchmarks).toHaveLength(1));

    act(() => result.result.current.updateBenchmark(0, 'primaryMetric', 'accuracy'));
    expect(result.result.current.benchmarks[0].threshold).toBe(65);
  });

  it('should use metric-specific fallback thresholds when the provider has no pass criterion', async () => {
    const providerWithoutPassCriteria: Provider = {
      ...rawMetricProvider,
      benchmarks: [
        {
          ...rawMetricProvider.benchmarks![0],
          metrics: ['output_tokens_per_second', 'mean_ttft_ms', 'accuracy'],
          pass_criteria: undefined,
        },
      ],
    };
    const rawSourceCollection: Collection = {
      ...sourceCollection,
      benchmarks: [
        {
          id: 'benchmark-throughput',
          provider_id: 'provider-raw',
          weight: 1,
          primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
        },
      ],
    };
    const result = renderForm({
      sourceCollection: rawSourceCollection,
      providers: [providerWithoutPassCriteria],
    });

    await waitFor(() => expect(result.result.current.benchmarks).toHaveLength(1));

    act(() => result.result.current.updateBenchmark(0, 'primaryMetric', 'mean_ttft_ms'));
    expect(result.result.current.benchmarks[0].threshold).toBe(0);

    act(() => result.result.current.updateBenchmark(0, 'primaryMetric', 'accuracy'));
    expect(result.result.current.benchmarks[0].threshold).toBe(70);
  });

  it('should apply benchmark selection in alphabetical order regardless of key order', async () => {
    const result = renderForm();
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    act(() =>
      result.result.current.applyBenchmarkSelection([
        'provider-two:benchmark-two',
        'provider-one:benchmark-one',
      ]),
    );
    expect(result.result.current.benchmarks).toHaveLength(2);
    expect(result.result.current.benchmarks[0].id).toBe('benchmark-one');
    expect(result.result.current.benchmarks[1].id).toBe('benchmark-two');
  });

  it('should show the judge model field only on benchmarks that define it', async () => {
    const trustworthinessCollection: Collection = {
      ...sourceCollection,
      resource: { id: 'trustworthiness-v1' },
      benchmarks: [
        {
          ...sourceCollection.benchmarks![0],
          parameters: { ...sourceCollection.benchmarks![0].parameters, judge_model: '' },
        },
      ],
    };
    const result = renderForm({ sourceCollection: trustworthinessCollection });
    await waitFor(() => expect(result.result.current.benchmarks).toHaveLength(1));

    expect(result.result.current.benchmarks[0].parameters).toEqual([
      { key: 'judge_model', type: 'text', value: '' },
      { key: 'num_examples', type: 'number', value: 250 },
      { key: 'num_few_shot', type: 'number', value: 3 },
    ]);

    act(() =>
      result.result.current.applyBenchmarkSelection([
        'provider-one:benchmark-one',
        'provider-two:benchmark-two',
      ]),
    );

    expect(result.result.current.benchmarks).toHaveLength(2);
    const addedBenchmark = result.result.current.benchmarks.find(
      ({ id }) => id === 'benchmark-two',
    );
    expect(addedBenchmark?.parameters).toEqual([
      { key: 'num_examples', type: 'number', value: 100 },
      { key: 'num_few_shot', type: 'number', value: 2 },
    ]);
  });

  it('should preserve nonuniform weights when saving an unchanged catalog selection', async () => {
    const collectionWithNonuniformWeights: Collection = {
      ...sourceCollection,
      benchmarks: [
        { ...sourceCollection.benchmarks![0], weight: 0.8 },
        {
          id: 'benchmark-two',
          provider_id: 'provider-two',
          weight: 0.2,
          primary_score: { metric: 'accuracy', lower_is_better: false },
          pass_criteria: { threshold: 0.7 },
        },
      ],
    };
    const result = renderForm({ sourceCollection: collectionWithNonuniformWeights });

    await waitFor(() => expect(result.result.current.benchmarks).toHaveLength(2));
    expect(result.result.current.weightSegments).toEqual([
      expect.objectContaining({ label: 'Benchmark One', percentage: 80 }),
      expect.objectContaining({ label: 'Benchmark Two', percentage: 20 }),
    ]);
    const weightsBeforeSave = result.result.current.benchmarks.map(({ id, weight }) => ({
      id,
      weight,
    }));

    act(() =>
      result.result.current.applyBenchmarkSelection([
        'provider-two:benchmark-two',
        'provider-one:benchmark-one',
      ]),
    );

    expect(result.result.current.benchmarks.map(({ id, weight }) => ({ id, weight }))).toEqual(
      weightsBeforeSave,
    );
  });

  it('should normalize imported under-minimum weights before saving a suite', async () => {
    const collectionWithUnderMinimumWeight: Collection = {
      ...sourceCollection,
      benchmarks: [
        { ...sourceCollection.benchmarks![0], weight: 0.01 },
        {
          id: 'benchmark-two',
          provider_id: 'provider-two',
          weight: 0.99,
          primary_score: { metric: 'accuracy', lower_is_better: false },
          pass_criteria: { threshold: 0.7 },
        },
      ],
    };
    const cloneFetcher = jest.fn().mockResolvedValue({
      resource: { id: 'saved-collection' },
      name: 'Saved suite',
    } as Collection);
    mockCloneCollection.mockReturnValue(cloneFetcher);
    const result = renderForm({ sourceCollection: collectionWithUnderMinimumWeight });

    await waitFor(() => expect(result.result.current.benchmarks).toHaveLength(2));
    expect(result.result.current.benchmarks.map((benchmark) => benchmark.weight)).toEqual([
      0.05, 0.95,
    ]);

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    expect(mockCloneCollection).toHaveBeenCalledWith(
      '',
      'test-namespace',
      'source-collection',
      expect.objectContaining({
        benchmarks: [
          expect.objectContaining({ id: 'benchmark-one', weight: 0.05 }),
          expect.objectContaining({ id: 'benchmark-two', weight: 0.95 }),
        ],
      }),
    );
  });

  it('should apply benchmark selection and reflect an empty suite', async () => {
    const result = renderForm();
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    act(() =>
      result.result.current.applyBenchmarkSelection([
        'provider-one:benchmark-one',
        'provider-two:benchmark-two',
      ]),
    );
    expect(result.result.current.benchmarks).toHaveLength(2);
    expect(result.result.current.benchmarks[0].weight).toBe(0.5);
    expect(result.result.current.benchmarks[1]).toEqual(
      expect.objectContaining({ id: 'benchmark-two', weight: 0.5 }),
    );

    act(() => result.result.current.applyBenchmarkSelection(['provider-two:benchmark-two']));
    expect(result.result.current.benchmarks).toHaveLength(1);
    expect(result.result.current.benchmarks[0].id).toBe('benchmark-two');
    expect(result.result.current.benchmarks[0].weight).toBe(1);

    act(() => result.result.current.applyBenchmarkSelection([]));
    expect(result.result.current.benchmarks).toHaveLength(0);
  });

  it('should be invalid when settings or the benchmark list is incomplete', async () => {
    const result = renderForm({ sourceCollection: undefined });

    expect(result.result.current.isValid).toBe(false);
    expect(result.result.current.isSettingsValid).toBe(false);

    act(() => result.result.current.setSuiteName('New suite'));
    expect(result.result.current.isSettingsValid).toBe(false);
    expect(result.result.current.isValid).toBe(false);

    act(() =>
      result.result.current.form.setValue('suiteDomains', ['reasoning'], { shouldValidate: true }),
    );
    await waitFor(() => expect(result.result.current.isSettingsValid).toBe(true));

    act(() => result.result.current.applyBenchmarkSelection(['provider-two:benchmark-two']));
    await waitFor(() => expect(result.result.current.isValid).toBe(true));

    act(() => result.result.current.setSuiteName('   '));
    expect(result.result.current.isValid).toBe(false);
  });

  it('should not show validation errors when a blank create form is initialized', async () => {
    const result = renderForm({ mode: 'create', sourceCollection: undefined });

    await waitFor(() => expect(result.result.current.suiteName).toBe(''));

    expect(result.result.current.form.formState.errors).toEqual({});
  });

  it('should reject a copy that keeps the source benchmark suite name', async () => {
    const result = renderForm();
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    act(() => result.result.current.setSuiteName(sourceCollection.name));

    await waitFor(() =>
      expect(result.result.current.form.formState.errors.suiteName?.message).toBe(
        'Collection name must be different from the source collection name.',
      ),
    );
    expect(result.result.current.isSettingsValid).toBe(false);
    expect(result.result.current.isValid).toBe(false);
  });

  it('should invoke onSaveAndRunRequest instead of cloning when provided', async () => {
    const onSaveAndRunRequest = jest.fn();
    const result = renderForm({ onSaveAndRunRequest });
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));
    await waitFor(() => expect(result.result.current.isValid).toBe(true));

    act(() => {
      result.result.current.handleSaveAndRun();
    });

    expect(onSaveAndRunRequest).toHaveBeenCalled();
    expect(mockCloneCollection).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('should block saves when advanced benchmark parameters are invalid JSON', async () => {
    const onSaveAndRunRequest = jest.fn();
    const result = renderForm({ onSaveAndRunRequest });
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    act(() => result.result.current.updateBenchmark(0, 'additionalParameters', '{not valid JSON'));

    await waitFor(() =>
      expect(
        result.result.current.form.formState.errors.benchmarks?.[0]?.additionalParameters?.message,
      ).toBe('Advanced benchmark parameters must be valid JSON.'),
    );
    expect(result.result.current.isValid).toBe(false);

    act(() => result.result.current.handleSaveAndRun());
    await act(async () => {
      await result.result.current.handleSaveOnly();
      await result.result.current.cloneCollectionForRun();
    });

    expect(onSaveAndRunRequest).not.toHaveBeenCalled();
    expect(mockCloneCollection).not.toHaveBeenCalled();
  });

  it('should reject reserved advanced parameters and preserve dedicated values defensively', async () => {
    const result = renderForm();
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    act(() =>
      result.result.current.updateBenchmark(
        0,
        'additionalParameters',
        '{"num_examples": 999, "num_few_shot": 20, "blocking_subtask": "harmless"}',
      ),
    );

    await waitFor(() =>
      expect(
        result.result.current.form.formState.errors.benchmarks?.[0]?.additionalParameters?.message,
      ).toBe('Use the dedicated fields for num_examples, num_few_shot.'),
    );

    const pending = result.result.current.buildPendingCollection();
    expect(pending?.benchmarks?.[0].parameters).toEqual({
      num_examples: 250,
      num_few_shot: 3,
      blocking_subtask: 'harmless',
    });

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });
    expect(mockCloneCollection).not.toHaveBeenCalled();
  });

  it('should clone a collection for run via cloneCollectionForRun', async () => {
    const clonedCollection: Collection = {
      resource: { id: 'cloned-collection' },
      name: 'Curated suite copy',
      benchmarks: sourceCollection.benchmarks,
    };
    const cloneFetcher = jest.fn().mockResolvedValue(clonedCollection);
    mockCloneCollection.mockReturnValue(cloneFetcher);
    const result = renderForm();
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    act(() => result.result.current.setSuiteEvaluates(['traces']));

    let cloned: Collection | undefined;
    await act(async () => {
      cloned = await result.result.current.cloneCollectionForRun();
    });

    expect(mockCloneCollection).toHaveBeenCalledWith(
      '',
      'test-namespace',
      'source-collection',
      expect.objectContaining({
        name: expect.stringMatching(defaultSuiteNamePattern),
        description: 'A curated description',
        domains: ['reasoning', 'trustworthiness'],
        tasks: ['text-generation'],
        modalities: ['text'],
        industries: ['technology'],
        // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
        // evaluation_targets: ['traces'],
        evaluation_targets: ['model'],
        custom: { source: 'curated' },
        pass_criteria: { threshold: 0.8 },
        benchmarks: [
          expect.objectContaining({
            id: 'benchmark-one',
            provider_id: 'provider-one',
            weight: 1,
            primary_score: { metric: 'accuracy', lower_is_better: false },
            pass_criteria: { threshold: 0.75 },
            parameters: { num_examples: 250, num_few_shot: 3 },
          }),
        ],
      }),
    );
    expect(cloneFetcher).toHaveBeenCalledWith({ signal: expect.any(AbortSignal) });
    expect(cloned).toEqual(clonedCollection);
    expect(mockTrackEvent).toHaveBeenCalled();
    const saveAndRunCall = mockTrackEvent.mock.calls.find(
      ([eventName]) => eventName === EVAL_HUB_EVENTS.COLLECTION_SAVED,
    );
    expect(saveAndRunCall?.[1]).toEqual(
      expect.objectContaining({
        success: true,
        saveMode: 'copy',
        action: 'save_and_run',
        sourceCollectionId: 'source-collection',
        fromCurated: true,
      }),
    );
    expect(mockRefreshCollections).toHaveBeenCalledTimes(1);
  });

  it('should reject edit-mode save and run after the source collection has been run', async () => {
    const result = renderForm({
      mode: 'edit',
      sourceCollection: { ...sourceCollection, status: { run_count: 1 } },
    });

    await waitFor(() => expect(result.result.current.suiteName).toBe(sourceCollection.name));
    await waitFor(() => expect(result.result.current.isValid).toBe(true));

    let savedCollection: Collection | undefined;
    await act(async () => {
      savedCollection = await result.result.current.cloneCollectionForRun();
    });

    expect(savedCollection).toBeUndefined();
    expect(mockPatchCollection).not.toHaveBeenCalled();
    expect(mockNotification.error).toHaveBeenCalledWith(
      'Failed to update collection',
      'Collections cannot be edited after they have been run.',
    );
  });

  it('should retain the required category while clearing optional metadata arrays', async () => {
    const cloneFetcher = jest.fn().mockResolvedValue({
      resource: { id: 'saved-collection' },
      name: 'Saved suite',
    } as Collection);
    mockCloneCollection.mockReturnValue(cloneFetcher);
    const result = renderForm();
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    act(() => {
      result.result.current.form.setValue('suiteDomains', ['reasoning'], { shouldValidate: true });
      result.result.current.form.setValue('suiteTasks', [], { shouldValidate: true });
      result.result.current.form.setValue('suiteModalities', [], { shouldValidate: true });
      result.result.current.form.setValue('suiteIndustries', [], { shouldValidate: true });
      result.result.current.form.setValue('suiteEvaluates', [], { shouldValidate: true });
    });

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    expect(mockCloneCollection).toHaveBeenCalledWith(
      '',
      'test-namespace',
      'source-collection',
      expect.objectContaining({
        domains: ['reasoning'],
        tasks: [],
        modalities: [],
        industries: [],
        // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
        // evaluation_targets: [],
        evaluation_targets: ['model'],
      }),
    );
  });

  it('should abort a run clone when its parent request is cancelled', async () => {
    const deferredClone = createDeferred<Collection>();
    let requestSignal: AbortSignal | undefined;
    const cloneFetcher = jest.fn((options: { signal?: AbortSignal }) => {
      requestSignal = options.signal;
      return deferredClone.promise;
    });
    mockCloneCollection.mockReturnValue(cloneFetcher);
    const result = renderForm();
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    const parentController = new AbortController();
    let clonePromise = Promise.resolve<Collection | undefined>(undefined);
    act(() => {
      clonePromise = result.result.current.cloneCollectionForRun(parentController.signal);
    });

    await waitFor(() => expect(cloneFetcher).toHaveBeenCalledTimes(1));
    expect(requestSignal?.aborted).toBe(false);

    parentController.abort();
    expect(requestSignal?.aborted).toBe(true);

    await act(async () => {
      deferredClone.resolve({ resource: { id: 'cloned-collection' }, name: 'Copied suite' });
      await clonePromise;
    });

    await expect(clonePromise).resolves.toBeUndefined();
    expect(mockNotification.error).not.toHaveBeenCalled();
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it('should abort a create run when its parent request is cancelled', async () => {
    const deferredCreate = createDeferred<Collection>();
    let requestSignal: AbortSignal | undefined;
    const createFetcher = jest.fn((options: { signal?: AbortSignal }) => {
      requestSignal = options.signal;
      return deferredCreate.promise;
    });
    mockCreateCollection.mockReturnValue(createFetcher);
    const result = renderForm({ mode: 'create', sourceCollection: undefined });

    await waitFor(() => expect(result.result.current.suiteName).toBe(''));
    act(() => {
      result.result.current.form.setValue('suiteName', 'New suite', { shouldValidate: true });
      result.result.current.form.setValue('suiteDomains', ['reasoning'], { shouldValidate: true });
      result.result.current.form.setValue('benchmarks', [
        {
          id: 'benchmark-one',
          providerId: 'provider-one',
          name: 'Benchmark One',
          weight: 1,
          parameters: [],
          threshold: 70,
          availableMetrics: [],
          testDataRef: { ...testDataRefDefaultValues },
        },
      ]);
    });

    const parentController = new AbortController();
    let createPromise = Promise.resolve<Collection | undefined>(undefined);
    act(() => {
      createPromise = result.result.current.createCollectionForRun(parentController.signal);
    });

    await waitFor(() => expect(createFetcher).toHaveBeenCalledTimes(1));
    expect(requestSignal?.aborted).toBe(false);

    parentController.abort();
    expect(requestSignal?.aborted).toBe(true);

    await act(async () => {
      deferredCreate.resolve({ resource: { id: 'created-collection' }, name: 'New suite' });
      await createPromise;
    });

    await expect(createPromise).resolves.toBeUndefined();
    expect(mockNotification.error).not.toHaveBeenCalled();
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it('should build a pending collection from current form state', async () => {
    const result = renderForm();
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    act(() => result.result.current.setSuiteEvaluates(['guardrails']));
    const pending = result.result.current.buildPendingCollection();

    expect(pending).toEqual(
      expect.objectContaining({
        resource: sourceCollection.resource,
        name: expect.stringMatching(defaultSuiteNamePattern),
        description: 'A curated description',
        category: 'language',
        domains: ['reasoning', 'trustworthiness'],
        tasks: ['text-generation'],
        modalities: ['text'],
        industries: ['technology'],
        // TEMP: Keep model-only behavior until EvalHub supports more evaluation_targets; restore this code when support is added.
        // evaluation_targets: ['guardrails'],
        evaluation_targets: ['model'],
        custom: { source: 'curated' },
        pass_criteria: { threshold: 0.8 },
        benchmarks: [
          expect.objectContaining({
            id: 'benchmark-one',
            provider_id: 'provider-one',
            weight: 1,
          }),
        ],
      }),
    );
    expect(sourceCollection.custom).toEqual({ source: 'curated', evaluates: ['model'] });
  });

  it('should preserve a true lower-is-better setting when cloning a suite', async () => {
    const sourceWithLowerIsBetter: Collection = {
      ...sourceCollection,
      benchmarks: [
        {
          ...sourceCollection.benchmarks![0],
          primary_score: { metric: 'accuracy', lower_is_better: true },
        },
      ],
    };
    const clonedCollection: Collection = {
      resource: { id: 'cloned-collection' },
      name: 'Curated suite copy',
    };
    const cloneFetcher = jest.fn().mockResolvedValue(clonedCollection);
    mockCloneCollection.mockReturnValue(cloneFetcher);
    const result = renderForm({ sourceCollection: sourceWithLowerIsBetter });
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    expect(result.result.current.benchmarks[0]).toEqual(
      expect.objectContaining({ lowerIsBetter: true }),
    );

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    expect(mockCloneCollection).toHaveBeenCalledWith(
      '',
      'test-namespace',
      'source-collection',
      expect.objectContaining({
        benchmarks: [
          expect.objectContaining({
            primary_score: { metric: 'accuracy', lower_is_better: true },
          }),
        ],
      }),
    );
  });

  it('should save a clone and return to the Custom collections tab', async () => {
    const clonedCollection: Collection = {
      resource: { id: 'saved-collection' },
      name: 'Saved suite',
    };
    const cloneFetcher = jest.fn().mockResolvedValue(clonedCollection);
    mockCloneCollection.mockReturnValue(cloneFetcher);
    const result = renderForm();
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    expect(mockNotification.success).toHaveBeenCalledWith(
      'Collection saved',
      '"Saved suite" has been added to your collections.',
    );
    expect(mockNavigate).toHaveBeenCalledWith('/evaluation/test-namespace?tab=evaluate');
    const copiedCall = mockTrackEvent.mock.calls.find(
      ([eventName]) => eventName === EVAL_HUB_EVENTS.COLLECTION_SAVED,
    );
    expect(copiedCall?.[1]).toEqual(
      expect.objectContaining({
        success: true,
        saveMode: 'copy',
        action: 'save',
        sourceCollectionId: 'source-collection',
        fromCurated: true,
      }),
    );
  });

  it('should report fromCurated false when copying a non-curated collection', async () => {
    const clonedCollection: Collection = {
      resource: { id: 'saved-collection' },
      name: 'Saved suite',
    };
    const cloneFetcher = jest.fn().mockResolvedValue(clonedCollection);
    mockCloneCollection.mockReturnValue(cloneFetcher);
    const result = renderForm({
      sourceCollection: {
        ...sourceCollection,
        resource: { ...sourceCollection.resource, tenant: 'test-tenant' },
        curation_order: undefined,
      },
    });
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    const copiedCall = mockTrackEvent.mock.calls.find(
      ([eventName]) => eventName === EVAL_HUB_EVENTS.COLLECTION_SAVED,
    );
    expect(copiedCall?.[1]).toEqual(
      expect.objectContaining({
        success: true,
        saveMode: 'copy',
        action: 'save',
        sourceCollectionId: 'source-collection',
        fromCurated: false,
      }),
    );
  });

  it('should remain submitting while a save-only clone is pending', async () => {
    const deferredClone = createDeferred<Collection>();
    const cloneFetcher = jest.fn(() => deferredClone.promise);
    mockCloneCollection.mockReturnValue(cloneFetcher);
    const result = renderForm();
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    let savePromise = Promise.resolve();
    act(() => {
      savePromise = result.result.current.handleSaveOnly();
    });

    await waitFor(() => {
      expect(cloneFetcher).toHaveBeenCalledTimes(1);
      expect(result.result.current.isSubmitting).toBe(true);
    });

    await act(async () => {
      deferredClone.resolve({ resource: { id: 'saved-collection' }, name: 'Saved suite' });
      await savePromise;
    });

    expect(result.result.current.isSubmitting).toBe(false);
  });

  it('should lock immediately and avoid duplicate save-only clones during validation', async () => {
    const deferredValidation = createDeferred<boolean>();
    const deferredClone = createDeferred<Collection>();
    const cloneFetcher = jest.fn(() => deferredClone.promise);
    mockCloneCollection.mockReturnValue(cloneFetcher);
    const result = renderForm();
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));
    jest.spyOn(result.result.current.form, 'trigger').mockReturnValue(deferredValidation.promise);

    let firstSave = Promise.resolve();
    let secondSave = Promise.resolve();
    act(() => {
      firstSave = result.result.current.handleSaveOnly();
      secondSave = result.result.current.handleSaveOnly();
    });

    expect(result.result.current.isSubmitting).toBe(true);
    expect(cloneFetcher).not.toHaveBeenCalled();

    await act(async () => {
      deferredValidation.resolve(true);
      await Promise.resolve();
    });
    await waitFor(() => expect(cloneFetcher).toHaveBeenCalledTimes(1));

    await act(async () => {
      deferredClone.resolve({ resource: { id: 'saved-collection' }, name: 'Saved suite' });
      await Promise.all([firstSave, secondSave]);
    });

    expect(result.result.current.isSubmitting).toBe(false);
  });

  it('should clear the save-only lock if validation rejects', async () => {
    const result = renderForm();
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));
    jest
      .spyOn(result.result.current.form, 'trigger')
      .mockRejectedValue(new Error('Validation unavailable'));

    await act(async () => {
      await result.result.current.handleSaveOnly();
    });

    expect(result.result.current.isSubmitting).toBe(false);
    expect(mockCloneCollection).not.toHaveBeenCalled();
    expect(mockNotification.error).not.toHaveBeenCalled();
  });

  it('should report clone failures from cloneCollectionForRun', async () => {
    const cloneFetcher = jest.fn().mockRejectedValue(new Error('Clone failed'));
    mockCloneCollection.mockReturnValue(cloneFetcher);
    const result = renderForm();
    await waitFor(() => expect(result.result.current.suiteName).toMatch(defaultSuiteNamePattern));

    let cloned: Collection | undefined;
    await act(async () => {
      cloned = await result.result.current.cloneCollectionForRun();
    });

    expect(mockNotification.error).toHaveBeenCalledWith(
      'Failed to copy collection',
      'Clone failed',
    );
    expect(cloned).toBeUndefined();
  });

  it('should navigate back to evaluations without calling the clone API when a copy is cancelled', () => {
    const result = renderForm();

    act(() => result.result.current.handleCancel());

    expect(mockNavigate).toHaveBeenCalledWith('/evaluation/test-namespace');
    expect(mockCloneCollection).not.toHaveBeenCalled();
  });

  it('should navigate back to the benchmark suites tab when a create suite is cancelled', () => {
    const result = renderForm({
      mode: 'create',
      sourceCollection: undefined,
      cancelRoute: '/evaluation/test-namespace?tab=evaluate',
    });

    act(() => result.result.current.handleCancel());

    expect(mockNavigate).toHaveBeenCalledWith('/evaluation/test-namespace?tab=evaluate');
  });

  it('should navigate back to the originating suite page when a cancel route is provided', () => {
    const result = renderForm({
      cancelRoute: '/evaluation/test-namespace/collections/model',
    });

    act(() => result.result.current.handleCancel());

    expect(mockNavigate).toHaveBeenCalledWith('/evaluation/test-namespace/collections/model');
  });
});
