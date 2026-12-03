import type { EvaluationJob, Provider } from '~/app/types';
import { formatCategory, normalizeCategory } from '~/app/components/benchmarkUtils';
import { getJobBenchmarks } from '~/app/utilities/evaluationUtils';

export type CollectionResultCategoryBenchmark = {
  occurrenceIndex: number;
  key: string;
};

export type CollectionResultCategory = {
  key: string;
  label: string;
  passed: number;
  evaluated: number;
  total: number;
  benchmarks: CollectionResultCategoryBenchmark[];
};

/** Group the run's benchmark occurrences by their provider catalog categories. */
export const getCollectionResultCategories = (
  job: EvaluationJob,
  providers: Provider[],
): CollectionResultCategory[] => {
  const categories = new Map<string, CollectionResultCategory>();

  getJobBenchmarks(job).forEach((benchmark, occurrenceIndex) => {
    const benchmarkIndex = benchmark.benchmark_index ?? occurrenceIndex;
    const result = job.results.benchmarks?.find(
      (item, resultIndex) =>
        item.id === benchmark.id && (item.benchmark_index ?? resultIndex) === benchmarkIndex,
    );
    const providerId = result?.provider_id ?? benchmark.provider_id;
    const provider = providers.find((item) => item.resource.id === providerId);
    const providerBenchmark = provider?.benchmarks?.find((item) => item.id === benchmark.id);
    const normalizedCategory = normalizeCategory(providerBenchmark?.category);
    const key = normalizedCategory || 'uncategorized';
    const category = categories.get(key) ?? {
      key,
      label: normalizedCategory ? formatCategory(normalizedCategory) : 'Uncategorized',
      passed: 0,
      evaluated: 0,
      total: 0,
      benchmarks: [],
    };

    category.benchmarks.push({
      occurrenceIndex,
      key: `${benchmark.id}:${benchmarkIndex}`,
    });
    category.total += 1;
    if (result?.test?.pass != null) {
      category.evaluated += 1;
      if (result.test.pass) {
        category.passed += 1;
      }
    }
    categories.set(key, category);
  });

  return [...categories.values()];
};
