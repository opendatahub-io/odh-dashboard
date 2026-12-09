/* eslint-disable camelcase */
import { mockEvaluationJob } from '~/__mocks__/mockEvaluationJob';
import { mockProvider } from '~/__mocks__/mockProvider';
import { getCollectionResultCategories } from '~/app/utilities/collectionResultCategories';

describe('getCollectionResultCategories', () => {
  it('should group category variants and count only explicit passing results', () => {
    const job = mockEvaluationJob({
      benchmarkIds: ['safe-a', 'truthful', 'safe-b'],
      providerId: 'catalog',
      benchmarkResults: [
        { id: 'safe-a', test: { pass: true } },
        { id: 'truthful', test: { pass: false } },
        { id: 'safe-b', test: {} },
      ],
    });
    const provider = mockProvider({
      id: 'catalog',
      benchmarks: [
        { id: 'safe-a', name: 'Safe A', category: 'Safety' },
        { id: 'truthful', name: 'Truthful', category: 'truthfulness' },
        { id: 'safe-b', name: 'Safe B', category: ' safety ' },
      ],
    });

    const categories = getCollectionResultCategories(job, [provider]);

    expect(
      categories.map(({ key, label, passed, evaluated, total }) => ({
        key,
        label,
        passed,
        evaluated,
        total,
      })),
    ).toEqual([
      { key: 'safety', label: 'Safety', passed: 1, evaluated: 1, total: 2 },
      { key: 'truthfulness', label: 'Truthfulness', passed: 0, evaluated: 1, total: 1 },
    ]);
    expect(categories[0].benchmarks.map(({ key }) => key)).toEqual(['safe-a:0', 'safe-b:2']);
  });

  it('should match repeated benchmark IDs by occurrence and provider', () => {
    const job = mockEvaluationJob({
      benchmarkIds: ['shared', 'shared'],
      benchmarkResults: [
        { id: 'shared', provider_id: 'safety', benchmark_index: 1, test: { pass: false } },
        { id: 'shared', provider_id: 'quality', benchmark_index: 0, test: { pass: true } },
      ],
    });
    const providers = [
      mockProvider({
        id: 'quality',
        benchmarks: [{ id: 'shared', name: 'Shared quality', category: 'accuracy' }],
      }),
      mockProvider({
        id: 'safety',
        benchmarks: [{ id: 'shared', name: 'Shared safety', category: 'security' }],
      }),
    ];

    const categories = getCollectionResultCategories(job, providers);

    expect(categories.map(({ key, passed, total }) => ({ key, passed, total }))).toEqual([
      { key: 'accuracy', passed: 1, total: 1 },
      { key: 'security', passed: 0, total: 1 },
    ]);
    expect(categories[0].benchmarks[0].key).toBe('shared:0');
    expect(categories[1].benchmarks[0].key).toBe('shared:1');
  });

  it('should retain benchmarks without catalog categories in an Uncategorized group', () => {
    const job = mockEvaluationJob({
      benchmarkIds: ['known', 'missing'],
      providerId: 'catalog',
      benchmarkResults: [{ id: 'known', test: { pass: true } }],
    });
    const provider = mockProvider({
      id: 'catalog',
      benchmarks: [{ id: 'known', name: 'Known', category: 'performance' }],
    });

    const categories = getCollectionResultCategories(job, [provider]);

    expect(
      categories.map(({ key, passed, evaluated, total }) => ({
        key,
        passed,
        evaluated,
        total,
      })),
    ).toEqual([
      { key: 'performance', passed: 1, evaluated: 1, total: 1 },
      { key: 'uncategorized', passed: 0, evaluated: 0, total: 1 },
    ]);
    expect(categories[1].benchmarks[0].key).toBe('missing:1');
  });

  it('should count a sparse unindexed result in its catalog category', () => {
    const job = mockEvaluationJob({
      benchmarkIds: ['failed', 'completed'],
      providerId: 'catalog',
      benchmarkResults: [{ id: 'completed', test: { pass: true } }],
      benchmarkStatuses: [
        { id: 'failed', benchmark_index: 0, status: 'failed' },
        { id: 'completed', benchmark_index: 1, status: 'completed' },
      ],
    });
    const provider = mockProvider({
      id: 'catalog',
      benchmarks: [
        { id: 'failed', name: 'Failed', category: 'safety' },
        { id: 'completed', name: 'Completed', category: 'accuracy' },
      ],
    });

    expect(
      getCollectionResultCategories(job, [provider]).map(({ key, passed, evaluated, total }) => ({
        key,
        passed,
        evaluated,
        total,
      })),
    ).toEqual([
      { key: 'safety', passed: 0, evaluated: 0, total: 1 },
      { key: 'accuracy', passed: 1, evaluated: 1, total: 1 },
    ]);
  });
});
/* eslint-enable camelcase */
