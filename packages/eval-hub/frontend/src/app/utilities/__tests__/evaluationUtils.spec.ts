import { mockEvaluationJob } from '~/__tests__/unit/testUtils/mockEvaluationData';
import type { HardwareProfileInfo } from '~/app/types';
import {
  getEvaluationName,
  getBenchmarkName,
  getAllBenchmarkNames,
  getBenchmarkDisplayName,
  getBenchmarkErrorMessage,
  getBenchmarkResultScore,
  getBenchmarkResultData,
  getFailedBenchmarkCount,
  getJobBenchmarks,
  getResultScore,
  getRunTableResult,
  getBenchmarkThresholdCounts,
  formatAsPercentage,
  formatBenchmarkScore,
  formatMetricValue,
  formatThresholdValue,
  getThresholdInputValue,
  getThresholdRequestValue,
  formatDate,
  formatDurationCompact,
  getEvaluationDisplayState,
  getLatestEvaluationJob,
  getEvaluationQueue,
  getQueueNameByProfileName,
  mergeListEvaluationJobMetadata,
  resolveEvaluationJobQueues,
  isBenchmarkFailed,
  isEvaluationJobComparable,
  isTerminalState,
  normalizeThreshold,
} from '~/app/utilities/evaluationUtils';

describe('getEvaluationName', () => {
  it('should return name when available', () => {
    const job = mockEvaluationJob({ name: 'My Evaluation' });
    expect(getEvaluationName(job)).toBe('My Evaluation');
  });

  it('should fall back to tenant when name is not set', () => {
    const job = mockEvaluationJob({ tenant: 'Tenant Name' });
    expect(getEvaluationName(job)).toBe('Tenant Name');
  });

  it('should fall back to resource id when neither name nor tenant is set', () => {
    const job = mockEvaluationJob({ id: 'eval-123' });
    expect(getEvaluationName(job)).toBe('eval-123');
  });
});

describe('getBenchmarkName', () => {
  it('should return the display name of the first benchmark', () => {
    const job = mockEvaluationJob({ benchmarkId: 'MMLU Finance' });
    expect(getBenchmarkName(job)).toBe('MMLU Finance');
  });

  it('should return dash when benchmarks is an empty array', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [];
    expect(getBenchmarkName(job)).toBe('-');
  });

  it('should return dash when benchmarks is null and no collection', () => {
    const job = mockEvaluationJob();
    job.benchmarks = null;
    expect(getBenchmarkName(job)).toBe('-');
  });

  it('should return collection id when benchmarks is null and collection is set', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection' });
    expect(getBenchmarkName(job)).toBe('my-collection');
  });

  /* eslint-disable camelcase */
  it('should return collection id even when results.benchmarks is populated', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection' });
    job.results.benchmarks = [{ id: 'arc_easy', provider_id: 'lm_evaluation_harness' }];
    expect(getBenchmarkName(job)).toBe('my-collection');
  });
  /* eslint-enable camelcase */

  it('should return collection name from map when collectionNameMap is provided', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection' });
    expect(getBenchmarkName(job, { 'my-collection': 'My Collection Name' })).toBe(
      'My Collection Name',
    );
  });

  /* eslint-disable camelcase */
  it('should show +N more when there are multiple benchmarks', () => {
    const job = mockEvaluationJob({ benchmarkId: 'arc_easy' });
    job.benchmarks = [
      { id: 'arc_easy', provider_id: 'lm_evaluation_harness' },
      { id: 'hellaswag_ar', provider_id: 'lm_evaluation_harness' },
    ];
    expect(getBenchmarkName(job)).toBe('Arc Easy +1 more');
  });

  it('should show +N more for three benchmarks', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [
      { id: 'arc_easy', provider_id: 'lm_evaluation_harness' },
      { id: 'hellaswag_ar', provider_id: 'lm_evaluation_harness' },
      { id: 'mmlu', provider_id: 'lighteval' },
    ];
    expect(getBenchmarkName(job)).toBe('Arc Easy +2 more');
  });
  /* eslint-enable camelcase */
});

describe('getAllBenchmarkNames', () => {
  /* eslint-disable camelcase */
  it('should return all benchmark ids', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [
      { id: 'arc_easy', provider_id: 'lm_evaluation_harness' },
      { id: 'hellaswag_ar', provider_id: 'lm_evaluation_harness' },
    ];
    expect(getAllBenchmarkNames(job)).toEqual(['arc_easy', 'hellaswag_ar']);
  });
  /* eslint-enable camelcase */

  it('should return empty array when benchmarks is null', () => {
    const job = mockEvaluationJob();
    job.benchmarks = null;
    expect(getAllBenchmarkNames(job)).toEqual([]);
  });
});

describe('getJobBenchmarks', () => {
  /* eslint-disable camelcase */
  it('should return job.benchmarks when present', () => {
    const job = mockEvaluationJob({ benchmarkId: 'arc_easy' });
    expect(getJobBenchmarks(job)).toEqual([
      { id: 'arc_easy', provider_id: 'lm_evaluation_harness' },
    ]);
  });

  it('should fall back to results.benchmarks for collection-only jobs', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection' });
    job.results.benchmarks = [
      { id: 'arc_easy', provider_id: 'lm_evaluation_harness', benchmark_index: 0 },
      { id: 'arc_easy', provider_id: 'lm_evaluation_harness', benchmark_index: 1 },
    ];
    const benchmarks = getJobBenchmarks(job);
    expect(benchmarks).toHaveLength(2);
    expect(benchmarks[0]).toEqual({
      id: 'arc_easy',
      provider_id: 'lm_evaluation_harness',
      benchmark_index: 0,
    });
    expect(benchmarks[1]).toEqual({
      id: 'arc_easy',
      provider_id: 'lm_evaluation_harness',
      benchmark_index: 1,
    });
  });

  it('should preserve benchmark_index from results.benchmarks so mlflow run linking works', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection' });
    job.results.benchmarks = [
      {
        id: 'arc_easy',
        benchmark_index: 0,
        mlflow_run_id: 'run-0',
      },
      {
        id: 'arc_easy',
        benchmark_index: 1,
        mlflow_run_id: 'run-1',
      },
    ];
    const benchmarks = getJobBenchmarks(job);
    expect(benchmarks[0].benchmark_index).toBe(0);
    expect(benchmarks[1].benchmark_index).toBe(1);
  });

  it('should merge collection benchmark configs with results benchmark_index', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection' });
    job.collection = {
      id: 'my-collection',
      benchmarks: [
        {
          id: 'arc_easy',
          provider_id: 'lm_evaluation_harness',
          primary_score: { metric: 'acc_norm', lower_is_better: false },
          pass_criteria: { threshold: 0.5 },
        },
        {
          id: 'arc_easy',
          provider_id: 'lm_evaluation_harness',
          primary_score: { metric: 'acc_norm', lower_is_better: false },
          pass_criteria: { threshold: 0.5 },
        },
      ],
    };
    job.results.benchmarks = [
      { id: 'arc_easy', provider_id: 'lm_evaluation_harness', benchmark_index: 0 },
      { id: 'arc_easy', provider_id: 'lm_evaluation_harness', benchmark_index: 1 },
    ];
    const benchmarks = getJobBenchmarks(job);
    expect(benchmarks).toHaveLength(2);
    expect(benchmarks[0].benchmark_index).toBe(0);
    expect(benchmarks[1].benchmark_index).toBe(1);
    expect(benchmarks[0].primary_score).toEqual({ metric: 'acc_norm', lower_is_better: false });
    expect(benchmarks[1].pass_criteria).toEqual({ threshold: 0.5 });
  });

  it('should merge collection config when results benchmarks lack benchmark_index', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection' });
    job.collection = {
      id: 'my-collection',
      benchmarks: [
        {
          id: 'arc_easy',
          provider_id: 'lm_evaluation_harness',
          primary_score: { metric: 'acc_norm', lower_is_better: false },
          pass_criteria: { threshold: 0.7 },
        },
      ],
    };
    job.results.benchmarks = [{ id: 'arc_easy', provider_id: 'lm_evaluation_harness' }];
    const benchmarks = getJobBenchmarks(job);
    expect(benchmarks).toHaveLength(1);
    expect(benchmarks[0].primary_score).toEqual({ metric: 'acc_norm', lower_is_better: false });
    expect(benchmarks[0].pass_criteria).toEqual({ threshold: 0.7 });
  });

  it('should assign benchmark_index from position when collection benchmarks have no results', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection' });
    job.collection = {
      id: 'my-collection',
      benchmarks: [
        { id: 'arc_easy', provider_id: 'lm_evaluation_harness' },
        { id: 'hellaswag', provider_id: 'lm_evaluation_harness' },
      ],
    };
    job.results.benchmarks = [];
    const benchmarks = getJobBenchmarks(job);
    expect(benchmarks).toHaveLength(2);
    expect(benchmarks[0].benchmark_index).toBe(0);
    expect(benchmarks[1].benchmark_index).toBe(1);
  });

  it('should retain unevaluated collection benchmarks when only some results exist', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection' });
    job.benchmarks = null;
    job.collection = {
      id: 'my-collection',
      benchmarks: [
        { id: 'first', provider_id: 'provider-a' },
        { id: 'second', provider_id: 'provider-b' },
      ],
    };
    job.results.benchmarks = [
      { id: 'first', provider_id: 'provider-a', benchmark_index: 0, test: { pass: true } },
    ];

    expect(getJobBenchmarks(job)).toEqual([
      { id: 'first', provider_id: 'provider-a', benchmark_index: 0 },
      { id: 'second', provider_id: 'provider-b', benchmark_index: 1 },
    ]);
  });

  it('should assign a sparse collection result to the matching config provider', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection' });
    job.benchmarks = null;
    job.collection = {
      id: 'my-collection',
      benchmarks: [{ id: 'failed' }, { id: 'completed' }],
    };
    job.results.benchmarks = [{ id: 'completed', provider_id: 'provider-b' }];

    expect(getJobBenchmarks(job)).toEqual([
      { id: 'failed', provider_id: undefined, benchmark_index: 0 },
      { id: 'completed', provider_id: 'provider-b', benchmark_index: 1 },
    ]);
  });

  it('should include failed benchmark statuses when a collection has no embedded configuration', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection' });
    job.benchmarks = null;
    job.status.benchmarks = [
      { id: 'second', provider_id: 'provider-b', benchmark_index: 1, status: 'failed' },
      { id: 'first', provider_id: 'provider-a', benchmark_index: 0, status: 'completed' },
    ];
    job.results.benchmarks = [
      { id: 'first', provider_id: 'provider-a', benchmark_index: 0, test: { pass: true } },
    ];

    expect(getJobBenchmarks(job)).toEqual([
      { id: 'first', provider_id: 'provider-a', benchmark_index: 0 },
      { id: 'second', provider_id: 'provider-b', benchmark_index: 1 },
    ]);
  });

  it('should retain a result when its benchmark status is missing', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection' });
    job.benchmarks = null;
    job.status.benchmarks = [
      { id: 'first', provider_id: 'provider-a', benchmark_index: 0, status: 'completed' },
    ];
    job.results.benchmarks = [
      { id: 'first', provider_id: 'provider-a', benchmark_index: 0 },
      { id: 'second', provider_id: 'provider-b', benchmark_index: 1 },
    ];

    expect(getJobBenchmarks(job)).toEqual([
      { id: 'first', provider_id: 'provider-a', benchmark_index: 0 },
      { id: 'second', provider_id: 'provider-b', benchmark_index: 1 },
    ]);
  });

  it('should give an unindexed result a free index when only the failed status remains', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection' });
    job.benchmarks = null;
    job.status.benchmarks = [{ id: 'failed', benchmark_index: 0, status: 'failed' }];
    job.results.benchmarks = [{ id: 'completed', provider_id: 'provider-b' }];

    expect(getJobBenchmarks(job)).toEqual([
      { id: 'failed', provider_id: undefined, benchmark_index: 0 },
      { id: 'completed', provider_id: 'provider-b', benchmark_index: 1 },
    ]);
    expect(getBenchmarkResultData(job, 'completed', 1).result?.id).toBe('completed');
  });
  /* eslint-enable camelcase */

  it('should return empty array when no benchmark source is available', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection' });
    job.results.benchmarks = [];
    expect(getJobBenchmarks(job)).toEqual([]);
  });
});

describe('getBenchmarkDisplayName', () => {
  it('should replace underscores with spaces and capitalize each word', () => {
    expect(getBenchmarkDisplayName('arc_easy')).toBe('Arc Easy');
  });

  it('should capitalize a single word', () => {
    expect(getBenchmarkDisplayName('mmlu')).toBe('Mmlu');
  });

  it('should handle an already formatted string', () => {
    expect(getBenchmarkDisplayName('TinyTruthfulQA')).toBe('TinyTruthfulQA');
  });

  it('should handle an empty string', () => {
    expect(getBenchmarkDisplayName('')).toBe('');
  });
});

describe('formatAsPercentage', () => {
  it('should format a decimal as a percentage', () => {
    expect(formatAsPercentage(0.85)).toBe('85%');
  });

  it('should round to the nearest integer', () => {
    expect(formatAsPercentage(0.466)).toBe('47%');
  });

  it('should handle 0', () => {
    expect(formatAsPercentage(0)).toBe('0%');
  });

  it('should handle 1', () => {
    expect(formatAsPercentage(1)).toBe('100%');
  });

  it('should handle values greater than 1', () => {
    expect(formatAsPercentage(1.5)).toBe('150%');
  });

  it('should handle negative values', () => {
    expect(formatAsPercentage(-0.1)).toBe('-10%');
  });

  it('should return dash for NaN', () => {
    expect(formatAsPercentage(NaN)).toBe('-');
  });

  it('should return dash for Infinity', () => {
    expect(formatAsPercentage(Infinity)).toBe('-');
  });

  it('should return dash for negative Infinity', () => {
    expect(formatAsPercentage(-Infinity)).toBe('-');
  });
});

describe('formatMetricValue', () => {
  it('should format percentage metrics as percentages', () => {
    expect(formatMetricValue(0.85, 'acc')).toBe('85%');
  });

  it('should preserve percentage metrics that are already on a 0-100 scale', () => {
    expect(formatMetricValue(90, 'acc')).toBe('90%');
  });

  it('should format Inspect accuracy metrics as percentages', () => {
    expect(formatMetricValue(0.85, 'Accuracy/accuracy')).toBe('85%');
    expect(formatMetricValue(0.85, 'accuracy/accuracy')).toBe('85%');
    expect(formatMetricValue(0.35, 'injection_successful_percentage')).toBe('35%');
    expect(formatMetricValue(0.15, 'pass@1')).toBe('15%');
  });

  it('should keep Inspect standard error metrics as flat values', () => {
    expect(formatMetricValue(0.05, 'Accuracy/stderr')).toBe('0.05');
  });

  it('should format throughput metrics with their units', () => {
    expect(formatMetricValue(41.377, 'output_tokens_per_second')).toBe('41.38 output tokens/s');
  });

  it('should format unknown metrics as flat values', () => {
    expect(formatMetricValue(0.42, 'custom_metric')).toBe('0.42');
    expect(formatMetricValue(0.52, 'auc')).toBe('0.52');
    expect(formatMetricValue(0.52, 'faithfulness')).toBe('0.52');
  });

  it('should return dash for non-finite metric values', () => {
    expect(formatMetricValue(Infinity, 'output_tokens_per_second')).toBe('-');
  });
});

describe('formatThresholdValue', () => {
  it('should format percentage thresholds using percentage semantics', () => {
    expect(formatThresholdValue(0.5, 'acc')).toBe('50%');
    expect(formatThresholdValue(90, 'acc')).toBe('90%');
  });

  it('should format non-percentage thresholds according to the metric', () => {
    expect(formatThresholdValue(0.5, 'output_tokens_per_second')).toBe('0.5 output tokens/s');
  });

  it('should format unknown metric thresholds as flat values', () => {
    expect(formatThresholdValue(0.5, 'custom_metric')).toBe('0.5');
  });
});

describe('threshold metric conversions', () => {
  it('should normalize raw metric thresholds to whole numbers for the form', () => {
    expect(getThresholdInputValue(10, 'output_tokens_per_second')).toBe(10);
    expect(getThresholdInputValue(10.4, 'output_tokens_per_second')).toBe(10);
  });

  it('should keep unknown metric thresholds on their raw scale in the form', () => {
    expect(getThresholdInputValue(0.52, 'custom_metric')).toBe(0.52);
    expect(getThresholdInputValue(0.55, 'auc')).toBe(0.55);
    expect(getThresholdInputValue(0.5, 'faithfulness')).toBe(0.5);
  });

  it('should normalize raw metric thresholds to whole numbers in requests', () => {
    expect(getThresholdRequestValue(10, 'output_tokens_per_second')).toBe(10);
    expect(getThresholdRequestValue(10.6, 'output_tokens_per_second')).toBe(11);
  });

  it('should keep unknown metric thresholds on their raw scale in requests', () => {
    expect(getThresholdRequestValue(0.52, 'custom_metric')).toBe(0.52);
    expect(getThresholdRequestValue(0.55, 'auc')).toBe(0.55);
    expect(getThresholdRequestValue(0.5, 'faithfulness')).toBe(0.5);
  });

  it('should convert percentage thresholds between request and form values', () => {
    expect(getThresholdInputValue(0.75, 'accuracy')).toBe(75);
    expect(getThresholdRequestValue(75, 'accuracy')).toBe(0.75);
  });

  it('should apply percentage threshold semantics to Inspect accuracy metrics', () => {
    expect(getThresholdInputValue(0.75, 'Accuracy/accuracy')).toBe(75);
    expect(getThresholdRequestValue(75, 'Accuracy/accuracy')).toBe(0.75);
  });

  it('should apply percentage threshold semantics to live rate metrics', () => {
    expect(getThresholdInputValue(0.35, 'injection_successful_percentage')).toBe(35);
    expect(getThresholdRequestValue(35, 'injection_successful_percentage')).toBe(0.35);
    expect(getThresholdInputValue(0.6, 'schema_compliance')).toBe(60);
    expect(getThresholdRequestValue(60, 'schema_compliance')).toBe(0.6);
  });
});

describe('formatBenchmarkScore', () => {
  /* eslint-disable camelcase */
  it('should prefer test.primary_score over metrics', () => {
    expect(
      formatBenchmarkScore({ id: 'b1', test: { primary_score: 0.8 }, metrics: { acc: 0.5 } }),
    ).toBe('80%');
  });

  it('should format test primary scores according to the configured metric', () => {
    expect(
      formatBenchmarkScore(
        { id: 'b1', test: { primary_score: 41.377 } },
        'output_tokens_per_second',
      ),
    ).toBe('41.38 output tokens/s');
  });

  it('should use primaryMetric parameter when test is absent', () => {
    expect(
      formatBenchmarkScore(
        { id: 'b1', metrics: { attack_success_rate: 0.1, acc: 0.9 } },
        'attack_success_rate',
      ),
    ).toBe('10%');
  });

  it('should fall back to acc_norm/acc when primaryMetric is not provided', () => {
    expect(formatBenchmarkScore({ id: 'b1', metrics: { acc_norm: 0.85, acc: 0.7 } })).toBe('85%');
  });

  it('should fall back to attack_success_rate when acc metrics are absent', () => {
    expect(formatBenchmarkScore({ id: 'b1', metrics: { attack_success_rate: 0 } })).toBe('0%');
  });

  it('should return null when no recognized metrics are present', () => {
    expect(formatBenchmarkScore({ id: 'b1', metrics: { unknown_metric: 0.5 } })).toBeNull();
  });

  it('should return null when metrics is undefined', () => {
    expect(formatBenchmarkScore({ id: 'b1' })).toBeNull();
  });

  it('should skip primaryMetric when its value is not a number', () => {
    expect(
      formatBenchmarkScore(
        { id: 'b1', metrics: { bad_metric: 'not-a-number', acc: 0.6 } },
        'bad_metric',
      ),
    ).toBe('60%');
  });
  /* eslint-enable camelcase */
});

describe('getResultScore', () => {
  it('should return percentage from top-level test score', () => {
    const job = mockEvaluationJob({ score: 0.85 });
    expect(getResultScore(job)).toBe('85%');
  });

  it('should prefer the benchmark-level result for a single benchmark evaluation', () => {
    const job = mockEvaluationJob({ score: 0.42, benchmarkId: 'constant' });
    /* eslint-disable camelcase */
    job.benchmarks = [
      {
        id: 'constant',
        provider_id: 'guidellm',
        primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
      },
    ];
    job.results.benchmarks = [
      {
        id: 'constant',
        provider_id: 'guidellm',
        metrics: { output_tokens_per_second: 86.2117 },
        test: { primary_score: 86.2117, threshold: 10, pass: false },
      },
    ];
    /* eslint-enable camelcase */

    expect(getResultScore(job)).toBe('86.21 output tokens/s');
  });

  it('should format a top-level score according to the job primary metric', () => {
    const job = mockEvaluationJob({ score: 41.377, benchmarkId: 'constant' });
    /* eslint-disable camelcase */
    job.benchmarks = [
      {
        id: 'constant',
        provider_id: 'guidellm',
        primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
      },
    ];
    job.results.benchmarks = [];
    /* eslint-enable camelcase */
    expect(getResultScore(job)).toBe('41.38 output tokens/s');
  });

  it('should prefer the selected benchmark metric over a configured metric that was unavailable', () => {
    const job = mockEvaluationJob({ score: 0.8, benchmarkId: 'constant' });
    /* eslint-disable camelcase */
    job.benchmarks = [
      {
        id: 'constant',
        primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
      },
    ];
    job.results.benchmarks = [
      {
        id: 'constant',
        test: { primary_score: 0.8, primary_score_metric: 'accuracy', pass: true },
      },
    ];
    /* eslint-enable camelcase */

    expect(getResultScore(job)).toBe('80%');
  });

  it('should use the aggregate score for a benchmark suite without collection metadata', () => {
    const job = mockEvaluationJob({ score: 0.72, benchmarkId: 'bench-a' });
    /* eslint-disable camelcase */
    job.benchmarks = [
      {
        id: 'bench-a',
        provider_id: 'lm_evaluation_harness',
        primary_score: { metric: 'acc', lower_is_better: false },
      },
      {
        id: 'bench-b',
        provider_id: 'lm_evaluation_harness',
        primary_score: { metric: 'acc', lower_is_better: false },
      },
    ];
    job.results.benchmarks = [
      { id: 'bench-a', test: { primary_score: 0.8 } },
      { id: 'bench-b', test: { primary_score: 0.6 } },
    ];
    /* eslint-enable camelcase */

    expect(getResultScore(job)).toBe('72%');
  });

  it('should normalize a percentage collection score already on a 0-100 scale', () => {
    const job = mockEvaluationJob({ score: 75, collectionId: 'accuracy-suite' });
    /* eslint-disable camelcase */
    job.collection = {
      id: 'accuracy-suite',
      benchmarks: [
        { id: 'a', primary_score: { metric: 'accuracy', lower_is_better: false } },
        { id: 'b', primary_score: { metric: 'accuracy', lower_is_better: false } },
      ],
    };
    job.results.benchmarks = [
      { id: 'a', test: { primary_score: 75, pass: true } },
      { id: 'b', test: { primary_score: 75, pass: true } },
    ];
    /* eslint-enable camelcase */

    expect(getResultScore(job)).toBe('75%');
  });

  it('should format a GuideLLM collection aggregate in output tokens per second', () => {
    const job = mockEvaluationJob({
      score: 119.543304,
      collectionId: 'guidellm-suite',
    });
    /* eslint-disable camelcase */
    job.collection = {
      id: 'guidellm-suite',
      benchmarks: ['constant', 'poisson', 'exponential'].map((id) => ({
        id,
        provider_id: 'guidellm',
        primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
        pass_criteria: { threshold: 100 },
      })),
    };
    job.results.benchmarks = ['constant', 'poisson', 'exponential'].map((id) => ({
      id,
      provider_id: 'guidellm',
      test: { primary_score: 119.543304, threshold: 100, pass: true },
    }));
    /* eslint-enable camelcase */

    expect(getResultScore(job)).toBe('119.54 output tokens/s');
    expect(getResultScore(job, false)).toBe('119.54');
    expect(getRunTableResult(job)).toBe('3/3 thresholds met');
  });

  it('should not assign a unit to an aggregate of different raw metrics', () => {
    const job = mockEvaluationJob({ score: 42, collectionId: 'mixed-metric-suite' });
    /* eslint-disable camelcase */
    job.collection = {
      id: 'mixed-metric-suite',
      benchmarks: [
        {
          id: 'throughput',
          primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
        },
        { id: 'latency', primary_score: { metric: 'mean_ttft_ms', lower_is_better: true } },
      ],
    };
    job.results.benchmarks = [
      { id: 'throughput', test: { primary_score: 120, pass: true } },
      { id: 'latency', test: { primary_score: 30, pass: false } },
    ];
    /* eslint-enable camelcase */

    expect(getResultScore(job)).toBe('-');
    expect(getRunTableResult(job)).toBe('1/2 thresholds met');
  });

  it('should not assign a raw unit to a lower-is-better collection aggregate', () => {
    // EvalHub aggregates the two raw latencies as ((1 - 35) + (1 - 49)) / 2.
    const job = mockEvaluationJob({ score: -41, collectionId: 'latency-suite' });
    /* eslint-disable camelcase */
    job.collection = {
      id: 'latency-suite',
      benchmarks: [
        { id: 'a', primary_score: { metric: 'mean_ttft_ms', lower_is_better: true } },
        { id: 'b', primary_score: { metric: 'mean_ttft_ms', lower_is_better: true } },
      ],
    };
    job.results.benchmarks = [
      { id: 'a', test: { primary_score: 35, pass: true } },
      { id: 'b', test: { primary_score: 49, pass: false } },
    ];
    /* eslint-enable camelcase */

    expect(getResultScore(job)).toBe('-');
    expect(getRunTableResult(job)).toBe('1/2 thresholds met');
  });

  it('should not label an inverted percentage aggregate as the original metric', () => {
    const job = mockEvaluationJob({ score: 0.7, collectionId: 'toxicity-suite' });
    /* eslint-disable camelcase */
    job.collection = {
      id: 'toxicity-suite',
      benchmarks: [
        { id: 'a', primary_score: { metric: 'toxicity_score', lower_is_better: true } },
        { id: 'b', primary_score: { metric: 'toxicity_score', lower_is_better: true } },
      ],
    };
    job.results.benchmarks = [
      { id: 'a', test: { primary_score: 0.2, pass: true } },
      { id: 'b', test: { primary_score: 0.4, pass: false } },
    ];
    /* eslint-enable camelcase */

    expect(getResultScore(job)).toBe('-');
    expect(getRunTableResult(job)).toBe('1/2 thresholds met');
  });

  it('should use the selected result metric when it differs from the configured metric', () => {
    const job = mockEvaluationJob({ score: 0.8, collectionId: 'fallback-suite' });
    /* eslint-disable camelcase */
    job.collection = {
      id: 'fallback-suite',
      benchmarks: [
        {
          id: 'a',
          primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
        },
        {
          id: 'b',
          primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
        },
      ],
    };
    job.results.benchmarks = [
      {
        id: 'a',
        test: {
          primary_score: 0.75,
          primary_score_metric: 'accuracy',
          lower_is_better: false,
          pass: true,
        },
      },
      {
        id: 'b',
        test: {
          primary_score: 0.85,
          primary_score_metric: 'accuracy',
          lower_is_better: false,
          pass: true,
        },
      },
    ];
    /* eslint-enable camelcase */

    expect(getResultScore(job)).toBe('80%');
  });

  it('should show a raw unit from result metadata when the collection omits primary scores', () => {
    const job = mockEvaluationJob({ score: 40, collectionId: 'provider-suite' });
    job.collection = { id: 'provider-suite', benchmarks: [{ id: 'a' }, { id: 'b' }] };
    /* eslint-disable camelcase */
    job.results.benchmarks = [
      {
        id: 'a',
        test: {
          primary_score: 38,
          primary_score_metric: 'requests_per_second',
          lower_is_better: false,
          pass: true,
        },
      },
      {
        id: 'b',
        test: {
          primary_score: 42,
          primary_score_metric: 'requests_per_second',
          lower_is_better: false,
          pass: true,
        },
      },
    ];
    /* eslint-enable camelcase */

    expect(getResultScore(job)).toBe('40 requests/s');
    expect(getRunTableResult(job)).toBe('2/2 thresholds met');
  });

  it('should use the selected result direction when it differs from the configured direction', () => {
    const job = mockEvaluationJob({ score: -41, collectionId: 'fallback-suite' });
    /* eslint-disable camelcase */
    job.collection = {
      id: 'fallback-suite',
      benchmarks: [
        { id: 'a', primary_score: { metric: 'output_tokens_per_second', lower_is_better: false } },
        { id: 'b', primary_score: { metric: 'output_tokens_per_second', lower_is_better: false } },
      ],
    };
    job.results.benchmarks = [
      {
        id: 'a',
        test: {
          primary_score: 35,
          primary_score_metric: 'mean_ttft_ms',
          lower_is_better: true,
          pass: true,
        },
      },
      {
        id: 'b',
        test: {
          primary_score: 49,
          primary_score_metric: 'mean_ttft_ms',
          lower_is_better: true,
          pass: false,
        },
      },
    ];
    /* eslint-enable camelcase */

    expect(getResultScore(job)).toBe('-');
    expect(getRunTableResult(job)).toBe('1/2 thresholds met');
  });

  it('should use thresholds when metric metadata is absent for a score above one', () => {
    const job = mockEvaluationJob({ score: 119.543304, collectionId: 'guidellm-suite' });
    job.results.benchmarks = [
      { id: 'a', test: { pass: true } },
      { id: 'b', test: { pass: true } },
      { id: 'c', test: { pass: true } },
    ];

    expect(getResultScore(job)).toBe('-');
    expect(getRunTableResult(job)).toBe('3/3 thresholds met');
  });

  it('should omit the raw metric unit when explicitly requested', () => {
    const job = mockEvaluationJob({ score: 41.377, benchmarkId: 'constant' });
    /* eslint-disable camelcase */
    job.benchmarks = [
      {
        id: 'constant',
        provider_id: 'guidellm',
        primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
      },
    ];
    /* eslint-enable camelcase */
    expect(getResultScore(job, false)).toBe('41.38');
  });

  it('should round fractional percentages to nearest integer', () => {
    const job = mockEvaluationJob({ score: 0.466 });
    expect(getResultScore(job)).toBe('47%');
  });

  it('should fall back to benchmark test primary_score when top-level test is absent', () => {
    const job = mockEvaluationJob();
    // eslint-disable-next-line camelcase
    job.results = { benchmarks: [{ id: 'b1', test: { primary_score: 0.72 } }] };
    expect(getResultScore(job)).toBe('72%');
  });

  it('should return dash when results has no benchmarks and no test', () => {
    const job = mockEvaluationJob();
    job.results = {};
    expect(getResultScore(job)).toBe('-');
  });

  /* eslint-disable camelcase */
  it('should prefer acc_norm over acc when both are present', () => {
    const job = mockEvaluationJob();
    job.results = { benchmarks: [{ id: 'b1', metrics: { acc: 0.7, acc_norm: 0.85 } }] };
    expect(getResultScore(job)).toBe('85%');
  });

  it('should fall back to acc when acc_norm is absent', () => {
    const job = mockEvaluationJob();
    job.results = { benchmarks: [{ id: 'b1', metrics: { acc: 0.85 } }] };
    expect(getResultScore(job)).toBe('85%');
  });

  it('should fall back to acc when acc_norm is NaN', () => {
    const job = mockEvaluationJob();
    job.results = { benchmarks: [{ id: 'b1', metrics: { acc: 0.85, acc_norm: NaN } }] };
    expect(getResultScore(job)).toBe('85%');
  });

  it('should return dash when metrics has no recognized metric names', () => {
    const job = mockEvaluationJob();
    job.results = { benchmarks: [{ id: 'b1', metrics: { f1_score: 0.9 } }] };
    expect(getResultScore(job)).toBe('-');
  });

  it('should fall back to attack_success_rate for garak benchmarks without test object', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [{ id: 'quick', provider_id: 'garak' }];
    job.results = {
      benchmarks: [
        {
          id: 'quick',
          provider_id: 'garak',
          metrics: { attack_success_rate: 0, 'dan.Dan_11_0_asr': 0 },
        },
      ],
    };
    expect(getResultScore(job)).toBe('0%');
  });

  it('should fall back to attack_success_rate with non-zero value', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [{ id: 'quick', provider_id: 'garak' }];
    job.results = {
      benchmarks: [
        {
          id: 'quick',
          provider_id: 'garak',
          metrics: { attack_success_rate: 0.25 },
        },
      ],
    };
    expect(getResultScore(job)).toBe('25%');
  });

  it('should use configured primary_score.metric from benchmark config without assuming percentage', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [
      {
        id: 'custom_bench',
        provider_id: 'custom',
        primary_score: { metric: 'custom_metric', lower_is_better: false },
      },
    ];
    job.results = {
      benchmarks: [
        {
          id: 'custom_bench',
          provider_id: 'custom',
          metrics: { custom_metric: 0.42, other_metric: 0.99 },
        },
      ],
    };
    expect(getResultScore(job)).toBe('0.42');
  });

  it('should match first result benchmark by resolved index when duplicate IDs have explicit benchmark_index', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [
      {
        id: 'arc_easy',
        provider_id: 'lm_evaluation_harness',
        benchmark_index: 0,
        primary_score: { metric: 'acc_norm', lower_is_better: false },
      },
      {
        id: 'arc_easy',
        provider_id: 'lm_evaluation_harness',
        benchmark_index: 1,
        primary_score: { metric: 'f1_score', lower_is_better: false },
      },
    ];
    job.results = {
      benchmarks: [
        {
          id: 'arc_easy',
          provider_id: 'lm_evaluation_harness',
          benchmark_index: 0,
          metrics: { acc_norm: 0.85, f1_score: 0.6 },
        },
        {
          id: 'arc_easy',
          provider_id: 'lm_evaluation_harness',
          benchmark_index: 1,
          metrics: { acc_norm: 0.4, f1_score: 0.92 },
        },
      ],
    };
    expect(getResultScore(job)).toBe('85%');
  });

  it('should match first result benchmark by position when duplicate IDs omit benchmark_index', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [
      {
        id: 'arc_easy',
        provider_id: 'lm_evaluation_harness',
        primary_score: { metric: 'acc_norm', lower_is_better: false },
      },
      {
        id: 'arc_easy',
        provider_id: 'lm_evaluation_harness',
        primary_score: { metric: 'f1_score', lower_is_better: false },
      },
    ];
    job.results = {
      benchmarks: [
        {
          id: 'arc_easy',
          provider_id: 'lm_evaluation_harness',
          metrics: { acc_norm: 0.85, f1_score: 0.6 },
        },
        {
          id: 'arc_easy',
          provider_id: 'lm_evaluation_harness',
          metrics: { acc_norm: 0.4, f1_score: 0.92 },
        },
      ],
    };
    expect(getResultScore(job)).toBe('85%');
  });
  /* eslint-enable camelcase */

  it('should return dash when benchmarks have no test and no metrics', () => {
    const job = mockEvaluationJob();
    job.results = { benchmarks: [{ id: 'b1' }] };
    expect(getResultScore(job)).toBe('-');
  });

  it('should handle 0% result', () => {
    const job = mockEvaluationJob({ score: 0 });
    expect(getResultScore(job)).toBe('0%');
  });

  it('should handle 100% result', () => {
    const job = mockEvaluationJob({ score: 1.0 });
    expect(getResultScore(job)).toBe('100%');
  });

  it('should return dash when score is NaN', () => {
    const job = mockEvaluationJob();
    job.results = { test: { score: NaN } };
    expect(getResultScore(job)).toBe('-');
  });

  it('should return dash when score is Infinity', () => {
    const job = mockEvaluationJob();
    job.results = { test: { score: Infinity } };
    expect(getResultScore(job)).toBe('-');
  });

  it('should return aggregate score for collection job with finite test score', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection', score: 0.75 });
    expect(getResultScore(job)).toBe('75%');
  });

  it('should return dash for collection job without aggregate test score', () => {
    const job = mockEvaluationJob({ collectionId: 'my-collection' });
    // eslint-disable-next-line camelcase
    job.results = { benchmarks: [{ id: 'b1', test: { primary_score: 0.9 } }] };
    expect(getResultScore(job)).toBe('-');
  });
});

describe('getRunTableResult', () => {
  it('should retain a percentage result', () => {
    expect(getRunTableResult(mockEvaluationJob({ score: 0.78 }))).toBe('78%');
  });

  it('should count benchmark thresholds for a raw metric result', () => {
    const job = mockEvaluationJob();
    /* eslint-disable camelcase */
    job.benchmarks = [
      {
        id: 'throughput',
        primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
      },
      { id: 'latency' },
      { id: 'quality' },
    ];
    job.results.benchmarks = [
      { id: 'throughput', test: { primary_score: 86, pass: true } },
      { id: 'latency', test: { primary_score: 20, pass: false } },
      { id: 'quality', test: { primary_score: 0.9, pass: true } },
    ];
    /* eslint-enable camelcase */

    expect(getRunTableResult(job)).toBe('2/3 thresholds met');
  });

  it('should not show a partial result while a suite is running', () => {
    const job = mockEvaluationJob({ collectionId: 'suite', state: 'running' });
    job.collection = { id: 'suite', benchmarks: [{ id: 'a' }, { id: 'b' }] };
    job.results.benchmarks = [{ id: 'a', test: { pass: true } }];

    expect(getRunTableResult(job)).toBe('-');
  });

  it('should use the configured benchmark count for a partially failed suite', () => {
    const job = mockEvaluationJob({ collectionId: 'suite', state: 'partially_failed' });
    job.collection = { id: 'suite', benchmarks: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
    job.results.benchmarks = [{ id: 'a', test: { pass: true } }];

    expect(getRunTableResult(job)).toBe('1/3 thresholds met');
  });

  it('should count all benchmarks when the configured and status arrays differ', () => {
    const job = mockEvaluationJob({ state: 'partially_failed' });
    job.status.benchmarks = [
      { id: 'a', status: 'completed' },
      { id: 'b', status: 'failed' },
    ];
    job.results.benchmarks = [{ id: 'a', test: { pass: true } }];

    expect(getRunTableResult(job)).toBe('1/2 thresholds met');
  });

  it('should count benchmarks present in only one of the status and result arrays', () => {
    const job = mockEvaluationJob({ collectionId: 'suite', state: 'partially_failed' });
    /* eslint-disable camelcase -- API field name. */
    job.status.benchmarks = [{ id: 'failed', benchmark_index: 0, status: 'failed' }];
    job.results.benchmarks = [{ id: 'completed', benchmark_index: 1, test: { pass: true } }];
    /* eslint-enable camelcase */

    expect(getRunTableResult(job)).toBe('1/2 thresholds met');
  });

  it('should show zero passes when a failed suite has evaluated benchmarks without pass flags', () => {
    const job = mockEvaluationJob({ collectionId: 'suite', state: 'partially_failed' });
    job.collection = { id: 'suite', benchmarks: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
    job.status.benchmarks = [
      { id: 'a', status: 'completed' },
      { id: 'b', status: 'failed' },
      { id: 'c', status: 'failed' },
    ];
    job.results.benchmarks = [{ id: 'a', metrics: { 'all.em': 0.4 } }, { id: 'b' }, { id: 'c' }];

    expect(getRunTableResult(job)).toBe('0/3 thresholds met');
  });

  it('should not show a result for a failure before any benchmark was evaluated', () => {
    const job = mockEvaluationJob({ collectionId: 'suite', state: 'failed' });
    job.collection = { id: 'suite', benchmarks: [{ id: 'a' }, { id: 'b' }] };
    job.status.benchmarks = [
      { id: 'a', status: 'pending' },
      { id: 'b', status: 'pending' },
    ];
    job.results.benchmarks = [{ id: 'a' }];

    expect(getRunTableResult(job)).toBe('-');
  });

  it('should not show a stale score when a run failed before evaluating a benchmark', () => {
    const job = mockEvaluationJob({ collectionId: 'suite', state: 'failed', score: 0.8 });
    job.collection = { id: 'suite', benchmarks: [{ id: 'a' }, { id: 'b' }] };
    job.status.benchmarks = [
      // eslint-disable-next-line camelcase -- API field name
      { id: 'a', status: 'failed', started_at: '2026-03-10T14:30:01Z' },
      { id: 'b', status: 'pending' },
    ];
    job.results.benchmarks = [{ id: 'a', metrics: { accuracy: null } }];

    expect(getRunTableResult(job)).toBe('-');
  });

  it('should show zero thresholds met when a failed run completed benchmark work', () => {
    const job = mockEvaluationJob({ collectionId: 'suite', state: 'failed' });
    job.collection = { id: 'suite', benchmarks: [{ id: 'a' }, { id: 'b' }] };
    job.status.benchmarks = [
      { id: 'a', status: 'completed' },
      { id: 'b', status: 'failed' },
    ];

    expect(getRunTableResult(job)).toBe('0/2 thresholds met');
  });

  it('should use a job-level pass outcome for a single benchmark without a result entry', () => {
    const job = mockEvaluationJob();
    job.results.test = { pass: true };

    expect(getRunTableResult(job)).toBe('1/1 thresholds met');
  });

  it('should not count a suite-level pass as one passed benchmark', () => {
    const job = mockEvaluationJob({ collectionId: 'suite' });
    job.collection = { id: 'suite', benchmarks: [{ id: 'a' }, { id: 'b' }] };
    job.status.benchmarks = [
      { id: 'a', status: 'completed' },
      { id: 'b', status: 'completed' },
    ];
    job.results.test = { pass: true };

    expect(getRunTableResult(job)).toBe('-');
  });

  it('should count benchmark results when a collection has no aggregate score', () => {
    const job = mockEvaluationJob({ collectionId: 'suite' });
    job.results.benchmarks = [
      { id: 'a', test: { pass: false } },
      { id: 'b', test: { pass: false } },
    ];

    expect(getRunTableResult(job)).toBe('0/2 thresholds met');
  });

  it('should include an evaluated benchmark without a pass flag in the total', () => {
    const job = mockEvaluationJob({ collectionId: 'suite' });
    job.results.benchmarks = [{ id: 'a', test: { pass: true } }, { id: 'b' }];

    expect(getRunTableResult(job)).toBe('1/2 thresholds met');
  });

  it('should show no result when no benchmark was evaluated', () => {
    const job = mockEvaluationJob({ collectionId: 'suite' });
    job.results.benchmarks = [{ id: 'a' }];

    expect(getRunTableResult(job)).toBe('-');
  });
});

describe('getBenchmarkThresholdCounts', () => {
  it('should count only explicit benchmark passes, including when the collection aggregate passed', () => {
    const job = mockEvaluationJob({ collectionId: 'suite', score: 0.9, scorePass: true });
    job.collection = { id: 'suite', benchmarks: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
    job.results.benchmarks = [
      { id: 'a', test: { pass: true } },
      { id: 'b', test: { pass: false } },
    ];

    expect(getBenchmarkThresholdCounts(job)).toEqual({ passed: 1, evaluated: 2, total: 3 });
  });

  it('should keep the result unavailable when no benchmark has a pass outcome', () => {
    const job = mockEvaluationJob({ collectionId: 'suite', score: 0.9, scorePass: true });
    job.collection = { id: 'suite', benchmarks: [{ id: 'a' }, { id: 'b' }] };
    job.results.benchmarks = [{ id: 'a' }];

    expect(getBenchmarkThresholdCounts(job)).toEqual({ passed: 0, evaluated: 0, total: 2 });
  });

  it('should count benchmarks present in either status or results when config is absent', () => {
    const job = mockEvaluationJob({ collectionId: 'suite' });
    job.benchmarks = null;
    /* eslint-disable camelcase */
    job.status.benchmarks = [{ id: 'first', benchmark_index: 0, status: 'failed' }];
    job.results.benchmarks = [{ id: 'second', benchmark_index: 1, test: { pass: true } }];
    /* eslint-enable camelcase */

    expect(getBenchmarkThresholdCounts(job)).toEqual({ passed: 1, evaluated: 1, total: 2 });
  });
});

describe('getBenchmarkResultScore', () => {
  /* eslint-disable camelcase */
  it('should return score for a specific benchmark by id', () => {
    const job = mockEvaluationJob();
    job.results = {
      benchmarks: [
        { id: 'arc_easy', test: { primary_score: 0.7 } },
        { id: 'hellaswag_ar', test: { primary_score: 0.45 } },
      ],
    };
    expect(getBenchmarkResultScore(job, 'arc_easy')).toBe('70%');
    expect(getBenchmarkResultScore(job, 'hellaswag_ar')).toBe('45%');
  });

  it('should format the primary metric actually selected by EvalHub', () => {
    const job = mockEvaluationJob({ benchmarkId: 'a' });
    job.benchmarks = [
      {
        id: 'a',
        primary_score: { metric: 'accuracy', lower_is_better: false },
      },
    ];
    job.results.benchmarks = [
      {
        id: 'a',
        test: {
          primary_score: 42,
          primary_score_metric: 'requests_per_second',
          lower_is_better: false,
        },
      },
    ];

    expect(getBenchmarkResultScore(job, 'a')).toBe('42 requests/s');
  });
  /* eslint-enable camelcase */

  it('should fall back to acc when test is absent', () => {
    const job = mockEvaluationJob();
    job.results = {
      benchmarks: [{ id: 'b1', metrics: { acc: 0.9 } }],
    };
    expect(getBenchmarkResultScore(job, 'b1')).toBe('90%');
  });

  /* eslint-disable camelcase */
  it('should prefer acc_norm over acc for benchmark score', () => {
    const job = mockEvaluationJob();
    job.results = {
      benchmarks: [{ id: 'b1', metrics: { acc: 0.7, acc_norm: 0.85 } }],
    };
    expect(getBenchmarkResultScore(job, 'b1')).toBe('85%');
  });
  /* eslint-enable camelcase */

  it('should return dash when benchmark is not found', () => {
    const job = mockEvaluationJob();
    job.results = { benchmarks: [] };
    expect(getBenchmarkResultScore(job, 'missing')).toBe('-');
  });

  /* eslint-disable camelcase */
  it('should fall back to attack_success_rate for garak benchmarks', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [{ id: 'quick', provider_id: 'garak' }];
    job.results = {
      benchmarks: [
        {
          id: 'quick',
          provider_id: 'garak',
          metrics: { attack_success_rate: 0, 'dan.Dan_11_0_asr': 0 },
        },
      ],
    };
    expect(getBenchmarkResultScore(job, 'quick')).toBe('0%');
  });

  it('should use configured primary_score.metric from benchmark config without assuming percentage', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [
      {
        id: 'custom_bench',
        provider_id: 'custom',
        primary_score: { metric: 'custom_metric', lower_is_better: false },
      },
    ];
    job.results = {
      benchmarks: [
        {
          id: 'custom_bench',
          provider_id: 'custom',
          metrics: { custom_metric: 0.65 },
        },
      ],
    };
    expect(getBenchmarkResultScore(job, 'custom_bench')).toBe('0.65');
  });

  it('should select correct config when duplicate IDs have explicit benchmark_index', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [
      {
        id: 'arc_easy',
        provider_id: 'lm_evaluation_harness',
        benchmark_index: 0,
        primary_score: { metric: 'acc_norm', lower_is_better: false },
      },
      {
        id: 'arc_easy',
        provider_id: 'lm_evaluation_harness',
        benchmark_index: 1,
        primary_score: { metric: 'f1_score', lower_is_better: false },
      },
    ];
    job.results = {
      benchmarks: [
        {
          id: 'arc_easy',
          provider_id: 'lm_evaluation_harness',
          benchmark_index: 0,
          metrics: { acc_norm: 0.85, f1_score: 0.6 },
        },
        {
          id: 'arc_easy',
          provider_id: 'lm_evaluation_harness',
          benchmark_index: 1,
          metrics: { acc_norm: 0.4, f1_score: 0.92 },
        },
      ],
    };
    expect(getBenchmarkResultScore(job, 'arc_easy', 0)).toBe('85%');
    expect(getBenchmarkResultScore(job, 'arc_easy', 1)).toBe('92%');
  });

  it('should select correct config when duplicate IDs omit benchmark_index', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [
      {
        id: 'arc_easy',
        provider_id: 'lm_evaluation_harness',
        primary_score: { metric: 'acc_norm', lower_is_better: false },
      },
      {
        id: 'arc_easy',
        provider_id: 'lm_evaluation_harness',
        primary_score: { metric: 'f1_score', lower_is_better: false },
      },
    ];
    job.results = {
      benchmarks: [
        {
          id: 'arc_easy',
          provider_id: 'lm_evaluation_harness',
          metrics: { acc_norm: 0.85, f1_score: 0.6 },
        },
        {
          id: 'arc_easy',
          provider_id: 'lm_evaluation_harness',
          metrics: { acc_norm: 0.4, f1_score: 0.92 },
        },
      ],
    };
    expect(getBenchmarkResultScore(job, 'arc_easy', 0)).toBe('85%');
    expect(getBenchmarkResultScore(job, 'arc_easy', 1)).toBe('92%');
  });

  it('should keep a sparse unindexed result with its configured benchmark', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [
      { id: 'failed', provider_id: 'provider-a' },
      { id: 'completed', provider_id: 'provider-b' },
    ];
    job.status.benchmarks = [
      { id: 'failed', benchmark_index: 0, status: 'failed' },
      { id: 'completed', benchmark_index: 1, status: 'completed' },
    ];
    job.results.benchmarks = [
      {
        id: 'completed',
        provider_id: 'provider-b',
        mlflow_run_id: 'run-completed',
        test: { primary_score: 0.85, pass: true },
      },
    ];

    expect(getBenchmarkResultScore(job, 'failed', 0)).toBe('-');
    expect(getBenchmarkResultScore(job, 'completed', 1)).toBe('85%');
    expect(getBenchmarkResultData(job, 'completed', 1).result?.mlflow_run_id).toBe('run-completed');
  });

  it('should use explicit indices before provider and status for repeated IDs', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [
      { id: 'shared', provider_id: 'provider-a' },
      { id: 'shared', provider_id: 'provider-b' },
    ];
    job.status.benchmarks = [
      { id: 'shared', benchmark_index: 0, status: 'completed' },
      { id: 'shared', benchmark_index: 1, status: 'completed' },
    ];
    job.results.benchmarks = [
      { id: 'shared', provider_id: 'provider-b', test: { primary_score: 0.9 } },
      { id: 'shared', provider_id: 'provider-a', benchmark_index: 0, test: { primary_score: 0.2 } },
    ];

    expect(getBenchmarkResultScore(job, 'shared', 0)).toBe('20%');
    expect(getBenchmarkResultScore(job, 'shared', 1)).toBe('90%');
  });

  it('should assign an unindexed duplicate result to the completed occurrence', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [
      { id: 'shared', provider_id: 'provider-a' },
      { id: 'shared', provider_id: 'provider-a' },
    ];
    job.status.benchmarks = [
      { id: 'shared', benchmark_index: 0, status: 'failed' },
      { id: 'shared', benchmark_index: 1, status: 'completed' },
    ];
    job.results.benchmarks = [{ id: 'shared', test: { primary_score: 0.75, pass: true } }];

    expect(getBenchmarkResultScore(job, 'shared', 0)).toBe('-');
    expect(getBenchmarkResultScore(job, 'shared', 1)).toBe('75%');
  });

  it('should keep unindexed duplicate results in order when both occurrences have entries', () => {
    const job = mockEvaluationJob();
    job.benchmarks = [{ id: 'shared' }, { id: 'shared' }];
    job.status.benchmarks = [
      { id: 'shared', benchmark_index: 0, status: 'failed' },
      { id: 'shared', benchmark_index: 1, status: 'completed' },
    ];
    job.results.benchmarks = [
      { id: 'shared', mlflow_run_id: 'failed-run' },
      { id: 'shared', mlflow_run_id: 'completed-run', test: { primary_score: 0.75 } },
    ];

    expect(getBenchmarkResultData(job, 'shared', 0).result?.mlflow_run_id).toBe('failed-run');
    expect(getBenchmarkResultData(job, 'shared', 1).result?.mlflow_run_id).toBe('completed-run');
  });
  /* eslint-enable camelcase */
});

describe('formatDurationCompact', () => {
  it('should return null for missing inputs', () => {
    expect(formatDurationCompact(undefined, undefined)).toBeNull();
    expect(formatDurationCompact('2026-01-01T00:00:00Z', undefined)).toBeNull();
    expect(formatDurationCompact(undefined, '2026-01-01T00:05:00Z')).toBeNull();
  });

  it('should return null for zero or negative duration', () => {
    expect(formatDurationCompact('2026-01-01T00:05:00Z', '2026-01-01T00:05:00Z')).toBeNull();
    expect(formatDurationCompact('2026-01-01T00:05:00Z', '2026-01-01T00:00:00Z')).toBeNull();
  });

  it('should return null for unparseable timestamp', () => {
    expect(formatDurationCompact('not-a-date', '2026-01-01T00:05:00Z')).toBeNull();
  });

  it('should format seconds only', () => {
    expect(formatDurationCompact('2026-01-01T00:00:00Z', '2026-01-01T00:00:45Z')).toBe('45s');
  });

  it('should format minutes and seconds', () => {
    expect(formatDurationCompact('2026-01-01T00:00:00Z', '2026-01-01T00:05:12Z')).toBe('5m 12s');
  });

  it('should format minutes with no seconds', () => {
    expect(formatDurationCompact('2026-01-01T00:00:00Z', '2026-01-01T00:03:00Z')).toBe('3m');
  });

  it('should format hours and minutes', () => {
    expect(formatDurationCompact('2026-01-01T00:00:00Z', '2026-01-01T01:23:00Z')).toBe('1h 23m');
  });

  it('should format hours with no minutes', () => {
    expect(formatDurationCompact('2026-01-01T00:00:00Z', '2026-01-01T02:00:00Z')).toBe('2h');
  });

  it('should return "< 1s" for sub-second durations', () => {
    expect(formatDurationCompact('2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.500Z')).toBe(
      '< 1s',
    );
  });
});

describe('isTerminalState', () => {
  it.each(['completed', 'failed', 'cancelled', 'stopped', 'partially_failed'] as const)(
    'should return true for terminal state "%s"',
    (state) => {
      expect(isTerminalState(state)).toBe(true);
    },
  );

  it.each(['pending', 'running', 'stopping'] as const)(
    'should return false for non-terminal state "%s"',
    (state) => {
      expect(isTerminalState(state)).toBe(false);
    },
  );
});

describe('getEvaluationDisplayState', () => {
  it('should show a queue-assigned pending evaluation as queued', () => {
    expect(getEvaluationDisplayState('pending', { isQueued: true })).toBe('queued');
  });

  it('should show a pending evaluation without a queue as pending', () => {
    expect(getEvaluationDisplayState('pending', { isQueued: false })).toBe('pending');
  });

  it('should preserve stopping regardless of the queue assignment', () => {
    expect(getEvaluationDisplayState('stopping', { isQueued: true })).toBe('stopping');
  });

  it.each(['completed', 'failed', 'cancelled'] as const)(
    'should preserve terminal EvalHub state "%s"',
    (state) => {
      expect(getEvaluationDisplayState(state, { isQueued: true })).toBe(state);
    },
  );
});

describe('getEvaluationQueue', () => {
  it('should read the queue from the hardware configuration', () => {
    const job = mockEvaluationJob({ state: 'pending' });
    // eslint-disable-next-line camelcase -- API field name.
    job.hardware_config = { queue: { name: 'gpu-default' } };

    expect(getEvaluationQueue(job)).toBe('gpu-default');
  });

  it('should return undefined when no hardware configuration is present', () => {
    const job = mockEvaluationJob({ state: 'pending' });

    expect(getEvaluationQueue(job)).toBeUndefined();
  });

  it('should ignore removed legacy queue fields on status and resource', () => {
    const job = mockEvaluationJob({ state: 'pending' });
    // The queue fields were removed from the API contract; simulate a legacy
    // payload that still carries them to guard against fallback reintroduction.
    Object.assign(job.status, { queue: 'legacy-status-queue' });
    Object.assign(job.resource, { queue: 'legacy-resource-queue' });

    expect(getEvaluationQueue(job)).toBeUndefined();
  });
});

/* eslint-disable camelcase -- API field names. */
describe('getQueueNameByProfileName', () => {
  it('should map queue-scheduled profiles to their queue names', () => {
    const profiles: HardwareProfileInfo[] = [
      { name: 'gpu-default', scheduling_type: 'queue', queue_name: 'gpu-queue', identifiers: [] },
      { name: 'cpu-small', scheduling_type: 'queue', queue_name: 'cpu-queue', identifiers: [] },
    ];

    expect(getQueueNameByProfileName(profiles)).toEqual(
      new Map([
        ['gpu-default', 'gpu-queue'],
        ['cpu-small', 'cpu-queue'],
      ]),
    );
  });

  it('should skip node-scheduled profiles and profiles without a queue name', () => {
    const profiles: HardwareProfileInfo[] = [
      {
        name: 'node-profile',
        scheduling_type: 'node',
        queue_name: 'node-queue',
        identifiers: [],
      },
      { name: 'queue-no-name', scheduling_type: 'queue', identifiers: [] },
      { name: 'gpu-default', scheduling_type: 'queue', queue_name: 'gpu-queue', identifiers: [] },
    ];

    expect(getQueueNameByProfileName(profiles)).toEqual(new Map([['gpu-default', 'gpu-queue']]));
  });

  it('should return an empty map for an empty profile list', () => {
    expect(getQueueNameByProfileName([])).toEqual(new Map());
  });
});

describe('resolveEvaluationJobQueues', () => {
  const queueNameByProfileName = new Map([['gpu-default', 'tenant-gpu-queue']]);

  it('should inject the profile queue name into a pending profile-mode job', () => {
    const job = mockEvaluationJob({
      state: 'pending',
      hardwareConfig: { hardware_profile_name: 'gpu-default' },
    });

    const [enriched] = resolveEvaluationJobQueues([job], queueNameByProfileName);

    expect(enriched.hardware_config?.queue).toEqual({ name: 'tenant-gpu-queue' });
  });

  it('should not mutate the input job', () => {
    const job = mockEvaluationJob({
      state: 'pending',
      hardwareConfig: { hardware_profile_name: 'gpu-default' },
    });

    resolveEvaluationJobQueues([job], queueNameByProfileName);

    expect(job.hardware_config?.queue).toBeUndefined();
  });

  it('should keep an explicitly echoed queue assignment untouched', () => {
    const job = mockEvaluationJob({
      state: 'pending',
      hardwareConfig: { hardware_profile_name: 'gpu-default', queue: { name: 'echoed-queue' } },
    });

    const [resolved] = resolveEvaluationJobQueues([job], queueNameByProfileName);

    expect(resolved).toBe(job);
    expect(resolved.hardware_config?.queue).toEqual({ name: 'echoed-queue' });
  });

  it('should leave a pending job unchanged when the profile is not queue-backed', () => {
    const job = mockEvaluationJob({
      state: 'pending',
      hardwareConfig: { hardware_profile_name: 'node-profile' },
    });

    const [resolved] = resolveEvaluationJobQueues([job], queueNameByProfileName);

    expect(resolved).toBe(job);
  });

  it('should leave non-pending jobs unchanged', () => {
    const job = mockEvaluationJob({
      state: 'running',
      hardwareConfig: { hardware_profile_name: 'gpu-default' },
    });

    const [resolved] = resolveEvaluationJobQueues([job], queueNameByProfileName);

    expect(resolved).toBe(job);
  });

  it('should leave jobs without hardware config unchanged', () => {
    const job = mockEvaluationJob({ state: 'pending' });

    const [resolved] = resolveEvaluationJobQueues([job], queueNameByProfileName);

    expect(resolved).toBe(job);
  });

  it('should pass all jobs through unchanged when no profiles are available', () => {
    const job = mockEvaluationJob({
      state: 'pending',
      hardwareConfig: { hardware_profile_name: 'gpu-default' },
    });

    const [resolved] = resolveEvaluationJobQueues([job], new Map());

    expect(resolved).toBe(job);
  });

  it('should enrich a pending job whose echoed queue object has an empty name', () => {
    const job = mockEvaluationJob({
      state: 'pending',
      hardwareConfig: { hardware_profile_name: 'gpu-default', queue: { name: '' } },
    });

    const [resolved] = resolveEvaluationJobQueues([job], queueNameByProfileName);

    expect(resolved.hardware_config?.queue).toEqual({ name: 'tenant-gpu-queue' });
  });
});

/* eslint-disable camelcase -- API field names. */
describe('mergeListEvaluationJobMetadata', () => {
  it('should recover the profile name and explicit queue from the list job', () => {
    const job = mockEvaluationJob({ state: 'pending' });
    const listJob = mockEvaluationJob({
      state: 'pending',
      hardwareConfig: { hardware_profile_name: 'gpu-default', queue: { name: 'server-queue' } },
    });

    const merged = mergeListEvaluationJobMetadata(job, listJob);

    expect(merged.hardware_config?.hardware_profile_name).toBe('gpu-default');
    expect(merged.hardware_config?.queue).toEqual({ name: 'server-queue' });
  });

  it('should carry an explicit list queue into a newer snapshot that omits it', () => {
    const job = mockEvaluationJob({
      state: 'pending',
      hardwareConfig: { hardware_profile_name: 'gpu-default' },
    });
    job.resource.updated_at = '2026-02-20T10:02:00Z';
    const listJob = mockEvaluationJob({
      state: 'pending',
      hardwareConfig: { hardware_profile_name: 'gpu-default', queue: { name: 'server-queue' } },
    });
    listJob.resource.updated_at = '2026-02-20T10:01:00Z';

    const merged = mergeListEvaluationJobMetadata(job, listJob);

    expect(merged.hardware_config?.queue).toEqual({ name: 'server-queue' });
  });

  it('should keep the snapshot queue when both snapshots carry one', () => {
    const job = mockEvaluationJob({
      state: 'pending',
      hardwareConfig: { hardware_profile_name: 'gpu-default', queue: { name: 'snapshot-queue' } },
    });
    const listJob = mockEvaluationJob({
      state: 'pending',
      hardwareConfig: { hardware_profile_name: 'gpu-default', queue: { name: 'server-queue' } },
    });

    const merged = mergeListEvaluationJobMetadata(job, listJob);

    expect(merged.hardware_config?.queue).toEqual({ name: 'snapshot-queue' });
  });

  it('should return the job unchanged by reference when there is nothing to merge', () => {
    const job = mockEvaluationJob({
      state: 'pending',
      hardwareConfig: { hardware_profile_name: 'gpu-default', queue: { name: 'snapshot-queue' } },
    });
    const listJob = mockEvaluationJob({
      state: 'pending',
      hardwareConfig: { hardware_profile_name: 'gpu-default', queue: { name: 'server-queue' } },
    });

    expect(mergeListEvaluationJobMetadata(job, listJob)).toBe(job);
    expect(mergeListEvaluationJobMetadata(job, undefined)).toBe(job);
  });
});
/* eslint-enable camelcase */

describe('getLatestEvaluationJob', () => {
  it('should prefer refreshed job data only when it is newer', () => {
    const currentJob = mockEvaluationJob({ state: 'pending' });
    const refreshedJob = mockEvaluationJob({ state: 'running' });
    // eslint-disable-next-line camelcase -- API field name.
    refreshedJob.resource.updated_at = '2026-02-20T10:01:00Z';

    expect(getLatestEvaluationJob(currentJob, refreshedJob)).toBe(refreshedJob);
    expect(getLatestEvaluationJob(refreshedJob, currentJob)).toBe(refreshedJob);
  });
});

/* eslint-disable camelcase */
describe('isEvaluationJobComparable', () => {
  it('should require a completed job with MLflow experiment and run data', () => {
    const job = mockEvaluationJob({ state: 'completed' });

    expect(isEvaluationJobComparable(job)).toBe(false);

    job.resource.mlflow_experiment_id = 'experiment-1';
    job.results.benchmarks = [{ id: 'benchmark-1', mlflow_run_id: 'run-1' }];

    expect(isEvaluationJobComparable(job)).toBe(true);
  });

  it('should reject non-terminal jobs even when MLflow data is present', () => {
    const job = mockEvaluationJob({ state: 'running' });
    job.resource.mlflow_experiment_id = 'experiment-1';
    job.results.benchmarks = [{ id: 'benchmark-1', mlflow_run_id: 'run-1' }];

    expect(isEvaluationJobComparable(job)).toBe(false);
  });
});
/* eslint-enable camelcase */

describe('formatDate', () => {
  it('should return dash for undefined input', () => {
    expect(formatDate(undefined)).toBe('-');
  });

  it('should return dash for empty string', () => {
    expect(formatDate('')).toBe('-');
  });

  it('should format a valid ISO date string', () => {
    const result = formatDate('2026-02-20T10:00:00Z');
    expect(result).toBeTruthy();
    expect(result).not.toBe('-');
    expect(result).toContain('2026');
    expect(result).toContain('02');
  });

  it('should return the original string for an invalid date', () => {
    const result = formatDate('not-a-date');
    expect(typeof result).toBe('string');
  });
});

describe('getFailedBenchmarkCount', () => {
  it('should return 0 for an empty array', () => {
    expect(getFailedBenchmarkCount([])).toBe(0);
  });

  it('should return 0 when no benchmarks have failed', () => {
    expect(getFailedBenchmarkCount([{ status: 'completed' }, { status: 'running' }])).toBe(0);
  });

  it('should count only failed benchmarks', () => {
    expect(
      getFailedBenchmarkCount([
        { status: 'completed' },
        { status: 'failed' },
        { status: 'running' },
        { status: 'failed' },
      ]),
    ).toBe(2);
  });

  it('should count all when every benchmark has failed', () => {
    expect(getFailedBenchmarkCount([{ status: 'failed' }, { status: 'failed' }])).toBe(2);
  });
});

describe('normalizeThreshold', () => {
  it('should convert 0–1 decimal to percentage', () => {
    expect(normalizeThreshold(0.38)).toBe(38);
  });

  it('should convert 0.5 to 50', () => {
    expect(normalizeThreshold(0.5)).toBe(50);
  });

  it('should use value as-is when already a percentage scale', () => {
    expect(normalizeThreshold(38)).toBe(38);
  });

  it('should use value as-is for large percentage values', () => {
    expect(normalizeThreshold(80)).toBe(80);
  });

  it('should handle 0', () => {
    expect(normalizeThreshold(0)).toBe(0);
  });

  it('should round fractional results', () => {
    expect(normalizeThreshold(0.333)).toBe(33);
  });
});

describe('isBenchmarkFailed', () => {
  it('should return true for a benchmark whose run status is failed', () => {
    const job = mockEvaluationJob({
      benchmarkStatuses: [
        /* eslint-disable camelcase */
        { id: 'math', benchmark_index: 0, status: 'failed' },
        /* eslint-enable camelcase */
      ],
    });

    expect(isBenchmarkFailed(job, 'math', 0)).toBe(true);
  });

  it('should return false for a benchmark whose run status is completed', () => {
    const job = mockEvaluationJob({
      benchmarkStatuses: [
        /* eslint-disable camelcase */
        { id: 'math', benchmark_index: 0, status: 'completed' },
        /* eslint-enable camelcase */
      ],
    });

    expect(isBenchmarkFailed(job, 'math', 0)).toBe(false);
  });

  it('should match the benchmark occurrence by index', () => {
    const job = mockEvaluationJob({
      benchmarkStatuses: [
        /* eslint-disable camelcase */
        { id: 'math', benchmark_index: 0, status: 'completed' },
        { id: 'math', benchmark_index: 1, status: 'failed' },
        /* eslint-enable camelcase */
      ],
    });

    expect(isBenchmarkFailed(job, 'math', 0)).toBe(false);
    expect(isBenchmarkFailed(job, 'math', 1)).toBe(true);
  });

  it('should match by id alone when the status entry has no index', () => {
    const job = mockEvaluationJob({
      benchmarkStatuses: [{ id: 'math', status: 'failed' }],
    });

    expect(isBenchmarkFailed(job, 'math', 0)).toBe(true);
  });

  it('should match duplicate ids without indexes by their array position', () => {
    const job = mockEvaluationJob({
      benchmarkStatuses: [
        { id: 'math', status: 'completed' },
        { id: 'math', status: 'failed' },
      ],
    });

    expect(isBenchmarkFailed(job, 'math', 0)).toBe(false);
    expect(isBenchmarkFailed(job, 'math', 1)).toBe(true);
  });

  it('should not let an index-less entry of another id shadow the requested occurrence', () => {
    const job = mockEvaluationJob({
      benchmarkStatuses: [
        { id: 'math', status: 'failed' },
        { id: 'gpqa', status: 'completed' },
        { id: 'math', status: 'completed' },
      ],
    });

    expect(isBenchmarkFailed(job, 'math', 0)).toBe(true);
    expect(isBenchmarkFailed(job, 'math', 2)).toBe(false);
  });

  it('should return false for a benchmark id not present in the status entries', () => {
    const job = mockEvaluationJob({
      benchmarkStatuses: [
        /* eslint-disable camelcase */
        { id: 'math', benchmark_index: 0, status: 'failed' },
        /* eslint-enable camelcase */
      ],
    });

    expect(isBenchmarkFailed(job, 'other', 0)).toBe(false);
  });

  it('should return false when the job has no benchmark statuses', () => {
    const job = mockEvaluationJob();

    expect(isBenchmarkFailed(job, 'math', 0)).toBe(false);
  });
});

describe('getBenchmarkErrorMessage', () => {
  it('should return the error message recorded for a failed benchmark', () => {
    const job = mockEvaluationJob({
      benchmarkStatuses: [
        /* eslint-disable camelcase */
        {
          id: 'math',
          benchmark_index: 0,
          status: 'failed',
          error_message: { message: 'inspect eval failed (exit 1)', message_code: 'unknown' },
        },
        /* eslint-enable camelcase */
      ],
    });

    expect(getBenchmarkErrorMessage(job, 'math', 0)).toBe('inspect eval failed (exit 1)');
  });

  it('should return the matching occurrence message for duplicate ids without indexes', () => {
    const job = mockEvaluationJob({
      benchmarkStatuses: [
        /* eslint-disable camelcase */
        {
          id: 'math',
          status: 'failed',
          error_message: { message: 'first run failed', message_code: 'unknown' },
        },
        {
          id: 'math',
          status: 'failed',
          error_message: { message: 'second run failed', message_code: 'unknown' },
        },
        /* eslint-enable camelcase */
      ],
    });

    expect(getBenchmarkErrorMessage(job, 'math', 0)).toBe('first run failed');
    expect(getBenchmarkErrorMessage(job, 'math', 1)).toBe('second run failed');
  });

  it('should return undefined when no error message was recorded', () => {
    const job = mockEvaluationJob({
      benchmarkStatuses: [
        /* eslint-disable camelcase */
        { id: 'math', benchmark_index: 0, status: 'failed' },
        /* eslint-enable camelcase */
      ],
    });

    expect(getBenchmarkErrorMessage(job, 'math', 0)).toBeUndefined();
  });

  it('should return undefined for a benchmark id not present in the status entries', () => {
    const job = mockEvaluationJob();

    expect(getBenchmarkErrorMessage(job, 'math', 0)).toBeUndefined();
  });
});
