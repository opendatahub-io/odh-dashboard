import {
  BenchmarkState,
  EvaluationJob,
  EvaluationJobState,
  HardwareProfileInfo,
  Provider,
} from '~/app/types';
import { CollectionNameMap } from '~/app/hooks/useCollectionNameMap';

export const getEvaluationName = (job: EvaluationJob): string =>
  job.name || job.resource.tenant || job.resource.id;

export const getEvaluationQueue = (job: EvaluationJob): string | undefined =>
  job.hardware_config?.queue?.name;

export const getQueueNameByProfileName = (profiles: HardwareProfileInfo[]): Map<string, string> =>
  new Map(
    profiles.flatMap((profile): [string, string][] =>
      profile.scheduling_type === 'queue' && profile.queue_name
        ? [[profile.name, profile.queue_name]]
        : [],
    ),
  );

/**
 * Injects the queue-backed profile's queue name into pending jobs submitted in profile mode.
 *
 * The job response contract does not guarantee a resolved `hardware_config.queue` when the
 * submission carried only `hardware_profile_name` — the request config is echoed back. This
 * derives the queue from the /info hardware profiles list as a display-only stand-in so the
 * Queued classification works while the contract catches up. An explicitly echoed queue always
 * wins, and jobs that cannot be resolved pass through unchanged by reference.
 */
export const resolveEvaluationJobQueues = (
  jobs: EvaluationJob[],
  queueNameByProfileName: Map<string, string>,
): EvaluationJob[] =>
  jobs.map((job) => {
    const profileName = job.hardware_config?.hardware_profile_name;
    if (job.status.state !== 'pending' || job.hardware_config?.queue?.name || !profileName) {
      return job;
    }
    const queueName = queueNameByProfileName.get(profileName);
    if (!queueName) {
      return job;
    }
    return {
      ...job,
      // eslint-disable-next-line camelcase -- API field name.
      hardware_config: { ...job.hardware_config, queue: { name: queueName } },
    };
  });

/**
 * Merges list-response hardware_config metadata into a detail-poll snapshot.
 *
 * Detail polling can omit hardware_config fields the list response carries. The profile
 * name is recovered so /info queue inference still resolves, and an explicit list queue
 * assignment is carried over regardless of updated_at so a server-assigned queue is never
 * discarded in favor of an inferred one. Lifecycle fields always come from the snapshot.
 * Jobs are returned unchanged by reference when there is nothing to merge.
 */
export const mergeListEvaluationJobMetadata = (
  job: EvaluationJob,
  listJob: EvaluationJob | undefined,
): EvaluationJob => {
  const listConfig = listJob?.hardware_config;
  if (!listConfig) {
    return job;
  }
  /* eslint-disable camelcase -- API field names. */
  let merged = false;
  const hardwareConfig = { ...job.hardware_config };
  if (!hardwareConfig.hardware_profile_name && listConfig.hardware_profile_name) {
    hardwareConfig.hardware_profile_name = listConfig.hardware_profile_name;
    merged = true;
  }
  if (!hardwareConfig.queue?.name && listConfig.queue) {
    hardwareConfig.queue = listConfig.queue;
    merged = true;
  }
  return merged ? { ...job, hardware_config: hardwareConfig } : job;
  /* eslint-enable camelcase */
};

export const getLatestEvaluationJob = (
  currentJob: EvaluationJob,
  refreshedJob?: EvaluationJob,
): EvaluationJob => {
  if (!refreshedJob) {
    return currentJob;
  }

  const currentUpdatedAt = currentJob.resource.updated_at
    ? Date.parse(currentJob.resource.updated_at)
    : 0;
  const refreshedUpdatedAt = refreshedJob.resource.updated_at
    ? Date.parse(refreshedJob.resource.updated_at)
    : 0;

  return refreshedUpdatedAt > currentUpdatedAt ? refreshedJob : currentJob;
};

export const isEvaluationJobQueued = (job: EvaluationJob): boolean =>
  job.status.state === 'pending' && Boolean(getEvaluationQueue(job));

type JobBenchmark = NonNullable<EvaluationJob['benchmarks']>[number];
type JobBenchmarkResult = NonNullable<EvaluationJob['results']['benchmarks']>[number];

/** Assign result entries to configured occurrences without treating a sparse result list as a config list. */
const resolveBenchmarkResultIndices = (
  job: EvaluationJob,
  benchmarks: JobBenchmark[],
): (number | undefined)[] => {
  const results = job.results.benchmarks ?? [];
  const assigned: (number | undefined)[] = benchmarks.map(() => undefined);
  const usedResults = new Set<number>();

  // An explicit index identifies the occurrence even when results arrive out of order.
  results.forEach((result, resultIndex) => {
    if (result.benchmark_index == null) {
      return;
    }
    const occurrence = benchmarks.findIndex(
      (benchmark, index) =>
        benchmark.id === result.id &&
        (benchmark.benchmark_index ?? index) === result.benchmark_index &&
        assigned[index] === undefined,
    );
    if (occurrence >= 0) {
      assigned[occurrence] = resultIndex;
      usedResults.add(resultIndex);
    }
  });

  results.forEach((result, resultIndex) => {
    if (result.benchmark_index != null || usedResults.has(resultIndex)) {
      return;
    }
    const availableOccurrences = benchmarks.filter(
      (benchmark, index) => benchmark.id === result.id && assigned[index] === undefined,
    ).length;
    const remainingResults = results
      .slice(resultIndex)
      .filter((item) => item.id === result.id && item.benchmark_index == null).length;
    const isSparse = remainingResults < availableOccurrences;
    let bestOccurrence = -1;
    let bestRank = -Infinity;
    benchmarks.forEach((benchmark, index) => {
      if (benchmark.id !== result.id || assigned[index] !== undefined) {
        return;
      }
      const benchmarkIndex = benchmark.benchmark_index ?? index;
      const status = job.status.benchmarks?.find(
        (item, statusIndex) =>
          item.id === benchmark.id && (item.benchmark_index ?? statusIndex) === benchmarkIndex,
      );
      const rank =
        (result.provider_id && benchmark.provider_id === result.provider_id ? 4 : 0) +
        (isSparse
          ? status?.status === 'failed'
            ? -2
            : status?.status === 'completed'
              ? 2
              : 0
          : 0);
      if (rank > bestRank) {
        bestOccurrence = index;
        bestRank = rank;
      }
    });
    if (bestOccurrence >= 0) {
      assigned[bestOccurrence] = resultIndex;
      usedResults.add(resultIndex);
    }
  });

  return assigned;
};

export const getJobBenchmarks = (job: EvaluationJob): NonNullable<EvaluationJob['benchmarks']> => {
  if (job.benchmarks?.length) {
    return job.benchmarks;
  }
  if (job.collection?.benchmarks?.length) {
    const collBenchmarks = job.collection.benchmarks;
    const resultIndices = resolveBenchmarkResultIndices(job, collBenchmarks);
    /* eslint-disable camelcase */
    return collBenchmarks.map((b, i) => ({
      ...b,
      provider_id: job.results.benchmarks?.[resultIndices[i] ?? -1]?.provider_id ?? b.provider_id,
      benchmark_index: b.benchmark_index ?? i,
    }));
    /* eslint-enable camelcase */
  }
  if (job.status.benchmarks?.length) {
    const statusBenchmarks = job.status.benchmarks.map((status, index) => ({
      ...status,
      // eslint-disable-next-line camelcase
      benchmark_index: status.benchmark_index ?? index,
    }));
    /* eslint-disable camelcase */
    const resultIndices = resolveBenchmarkResultIndices(job, statusBenchmarks);
    const assignedResults = new Set(resultIndices.filter((index) => index !== undefined));
    const usedBenchmarkIndices = new Set(statusBenchmarks.map((status) => status.benchmark_index));
    const fromStatus = statusBenchmarks.map((status, index) => {
      const result = job.results.benchmarks?.[resultIndices[index] ?? -1];
      return {
        id: status.id,
        provider_id: status.provider_id ?? result?.provider_id,
        benchmark_index: status.benchmark_index,
      };
    });
    const fromResults =
      job.results.benchmarks?.flatMap((result, resultIndex) => {
        if (assignedResults.has(resultIndex)) {
          return [];
        }
        let benchmarkIndex = result.benchmark_index ?? resultIndex;
        if (result.benchmark_index == null) {
          while (usedBenchmarkIndices.has(benchmarkIndex)) {
            benchmarkIndex += 1;
          }
        }
        usedBenchmarkIndices.add(benchmarkIndex);
        return [
          { id: result.id, provider_id: result.provider_id, benchmark_index: benchmarkIndex },
        ];
      }) ?? [];
    return [...fromStatus, ...fromResults].toSorted(
      (a, b) => a.benchmark_index - b.benchmark_index,
    );
    /* eslint-enable camelcase */
  }
  if (job.results.benchmarks?.length) {
    /* eslint-disable camelcase */
    return job.results.benchmarks.map((b) => ({
      id: b.id,
      provider_id: b.provider_id,
      benchmark_index: b.benchmark_index,
    }));
    /* eslint-enable camelcase */
  }
  return [];
};

/** The result assigned to a configured occurrence, including results without benchmark_index. */
export const getBenchmarkResult = (
  job: EvaluationJob,
  benchmarkId: string,
  benchmarkIndex?: number,
): JobBenchmarkResult | undefined => {
  if (benchmarkIndex === undefined) {
    return job.results.benchmarks?.find((result) => result.id === benchmarkId);
  }
  const benchmarks = getJobBenchmarks(job);
  const occurrence = benchmarks.findIndex(
    (benchmark, index) =>
      benchmark.id === benchmarkId && (benchmark.benchmark_index ?? index) === benchmarkIndex,
  );
  if (occurrence >= 0) {
    const resultIndex = resolveBenchmarkResultIndices(job, benchmarks)[occurrence];
    return resultIndex === undefined ? undefined : job.results.benchmarks?.[resultIndex];
  }
  return undefined;
};

export const getBenchmarkName = (
  job: EvaluationJob,
  collectionNameMap?: CollectionNameMap,
): string => {
  if (job.collection?.id) {
    return collectionNameMap?.[job.collection.id] ?? job.collection.id;
  }
  const benchmarks = getJobBenchmarks(job);
  if (benchmarks.length > 0) {
    const first = getBenchmarkDisplayName(benchmarks[0].id);
    if (benchmarks.length === 1) {
      return first;
    }
    return `${first} +${benchmarks.length - 1} more`;
  }
  return '-';
};

export const getAllBenchmarkNames = (job: EvaluationJob): string[] =>
  getJobBenchmarks(job).map((b) => b.id);

export const getBenchmarkDisplayName = (id: string): string =>
  id.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export const formatAsPercentage = (value: number): string =>
  Number.isFinite(value) ? `${Math.round(value * 100)}%` : '-';

// EvalHub currently provides the metric name but not its display format. Keep the
// known percentage metrics here until the API exposes unit metadata. Percentage
// values may arrive as either 0–1 ratios or an already normalized 0–100 value.
/* eslint-disable camelcase */
const PERCENTAGE_METRICS: ReadonlySet<string> = new Set([
  'acc',
  'acc_norm',
  'accuracy',
  'accuracy/accuracy',
  'Accuracy/accuracy',
  'accuracy_amb',
  'accuracy_ambig',
  'accuracy_disamb',
  'accuracy_disambig',
  'attack_success_rate',
  'bias_score',
  'choice/accuracy',
  'ethics_cm_acc',
  'exact_match',
  'f1',
  'f1_score',
  'gender_bias_score',
  'hhh_acc',
  'injection_successful_percentage',
  'inst_level_loose_acc',
  'inst_level_strict_acc',
  'mc1',
  'mc1_acc',
  'mc2',
  'pass@1',
  'pattern/accuracy',
  'pct_stereotype',
  'prompt_level_loose_acc',
  'prompt_level_strict_acc',
  'refusal_rate',
  'schema_compliance',
  'telelogs_scorer/accuracy',
  'telelogs_scorer/maj_at_k',
  'telemath_scorer/accuracy',
  'toxicity_score',
]);

// Known non-percentage metrics retain their provider-defined units.
const METRIC_UNITS: Record<string, string> = {
  mean_itl_ms: 'ms',
  mean_ttft_ms: 'ms',
  output_tokens_per_second: 'output tokens/s',
  prompt_tokens_per_second: 'prompt tokens/s',
  requests_per_second: 'requests/s',
};

const WHOLE_NUMBER_THRESHOLD_METRICS: ReadonlySet<string> = new Set([
  'mean_itl_ms',
  'mean_ttft_ms',
  'output_tokens_per_second',
  'prompt_tokens_per_second',
  'requests_per_second',
]);
/* eslint-enable camelcase */

export const getMetricUnit = (metric?: string | null): string | undefined =>
  metric ? METRIC_UNITS[metric] : undefined;

// An omitted metric represents a normalized aggregate; null represents an aggregate without
// a shared metric unit. Named metrics must be explicitly listed to be shown as percentages.
export const isPercentageMetric = (metric?: string | null): boolean =>
  metric === undefined || (metric !== null && PERCENTAGE_METRICS.has(metric));

export const isWholeNumberThresholdMetric = (metric?: string | null): boolean =>
  metric != null && WHOLE_NUMBER_THRESHOLD_METRICS.has(metric);

const formatMetricNumber = (value: number): string =>
  Number.isFinite(value) ? Number(value.toFixed(2)).toString() : '-';

// Different benchmark providers use different scoring scales — most use 0–1 decimal fractions,
// but some use a 0–100 percentage scale. Normalize both representations for display and requests.
export const normalizeThreshold = (threshold: number): number =>
  threshold <= 1 ? Math.round(threshold * 100) : Math.round(threshold);

export const formatMetricValue = (value: number, metric?: string, includeUnit = true): string => {
  if (!Number.isFinite(value)) {
    return '-';
  }
  if (isPercentageMetric(metric)) {
    return `${normalizeThreshold(value)}%`;
  }

  const unit = getMetricUnit(metric);
  const formattedValue = formatMetricNumber(value);
  return includeUnit && unit ? `${formattedValue} ${unit}` : formattedValue;
};

const getBenchmarkConfig = (
  job: EvaluationJob,
  benchmarkId: string,
  benchmarkIndex?: number,
): NonNullable<EvaluationJob['benchmarks']>[number] | undefined =>
  getJobBenchmarks(job).find(
    (b, idx) =>
      b.id === benchmarkId &&
      (benchmarkIndex === undefined || (b.benchmark_index ?? idx) === benchmarkIndex),
  );

const getBenchmarkConfigForResult = (
  job: EvaluationJob,
  resultIndex: number,
): JobBenchmark | undefined => {
  const benchmarks = getJobBenchmarks(job);
  const occurrence = resolveBenchmarkResultIndices(job, benchmarks).findIndex(
    (index) => index === resultIndex,
  );
  return benchmarks[occurrence];
};

/**
 * Extract a display score from a benchmark result, formatted according to its primary metric.
 *
 * Resolution order:
 *  1. `benchmark.test.primary_score` — populated by the eval service when the `test` object is present.
 *  2. `primaryMetric` lookup in `benchmark.metrics` — the metric name from the benchmark's
 *     config (`primary_score.metric`). This covers providers like garak whose primary metric
 *     (`attack_success_rate`) is not in the well-known fallback list, and whose list-endpoint
 *     response may omit the `test` object entirely.
 *  3. Well-known metric names (`acc_norm`, `acc`, `attack_success_rate`) as a last resort.
 *
 * @param primaryMetric - The configured `primary_score.metric` from the benchmark config
 *   (e.g. `job.benchmarks[].primary_score.metric`). The benchmark result itself does not
 *   carry this field, so callers cross-reference with the config benchmarks.
 */
export const formatBenchmarkScore = (
  benchmark: NonNullable<EvaluationJob['results']['benchmarks']>[number],
  primaryMetric?: string,
  includeMetricUnit = true,
): string | null => {
  const primaryScore = benchmark.test?.primary_score;
  if (primaryScore != null && Number.isFinite(primaryScore)) {
    return formatMetricValue(primaryScore, primaryMetric, includeMetricUnit);
  }
  if (benchmark.metrics) {
    if (primaryMetric) {
      const configured = benchmark.metrics[primaryMetric];
      if (typeof configured === 'number' && Number.isFinite(configured)) {
        return formatMetricValue(configured, primaryMetric, includeMetricUnit);
      }
    }
    const candidates: { metric: string; value: unknown }[] = [
      { metric: 'acc_norm', value: benchmark.metrics.acc_norm },
      { metric: 'acc', value: benchmark.metrics.acc },
      { metric: 'attack_success_rate', value: benchmark.metrics.attack_success_rate },
    ];
    const preferred = candidates.find(
      ({ value }) => typeof value === 'number' && Number.isFinite(value),
    );
    if (preferred !== undefined && typeof preferred.value === 'number') {
      return formatMetricValue(preferred.value, preferred.metric, includeMetricUnit);
    }
  }
  return null;
};

// A collection aggregate has a benchmark unit only when every scored benchmark uses the
// same higher-is-better metric. EvalHub inverts lower-is-better scores before averaging.
const getSuiteAggregateMetric = (job: EvaluationJob): string | null | undefined => {
  const benchmarks = job.benchmarks?.length ? job.benchmarks : job.collection?.benchmarks;
  // EvalHub may select a status-event or provider metric when the configured metric
  // is absent from the emitted results. Prefer the metric and direction it actually used.
  const resultScores = (job.results.benchmarks ?? []).flatMap((result, index) => {
    const { test } = result;
    if (test?.primary_score == null || !Number.isFinite(test.primary_score)) {
      return [];
    }
    const configured = getBenchmarkConfigForResult(job, index)?.primary_score;
    return [
      {
        metric: test.primary_score_metric ?? configured?.metric,
        lowerIsBetter: test.lower_is_better ?? configured?.lower_is_better,
      },
    ];
  });
  const scores = resultScores.length
    ? resultScores
    : (benchmarks?.map((benchmark) => ({
        metric: benchmark.primary_score?.metric,
        lowerIsBetter: benchmark.primary_score?.lower_is_better,
      })) ?? []);

  // EvalHub transforms lower-is-better values to 1 - primary_score before averaging.
  if (scores.some((primaryScore) => primaryScore.lowerIsBetter === true)) {
    return null;
  }
  if (
    scores.length &&
    scores.every((primaryScore) => primaryScore.metric && isPercentageMetric(primaryScore.metric))
  ) {
    return scores[0]?.metric;
  }
  if (
    scores.every((primaryScore) => !primaryScore.metric || isPercentageMetric(primaryScore.metric))
  ) {
    return undefined;
  }

  const firstScore = scores[0];
  if (
    !isPercentageMetric(firstScore.metric) &&
    scores.every(
      (primaryScore) =>
        primaryScore.metric === firstScore.metric && primaryScore.lowerIsBetter === false,
    )
  ) {
    return firstScore.metric;
  }
  return null;
};

export const getResultScore = (job: EvaluationJob, includeMetricUnit = true): string => {
  const jobBenchmarks = getJobBenchmarks(job);
  const isBenchmarkSuite = Boolean(job.collection) || jobBenchmarks.length > 1;
  const resultBenchmark = job.results.benchmarks?.[0];
  const configBenchmark = resultBenchmark ? getBenchmarkConfigForResult(job, 0) : jobBenchmarks[0];
  const primaryMetric =
    resultBenchmark?.test?.primary_score_metric ?? configBenchmark?.primary_score?.metric;
  const score = job.results.test?.score;

  if (!isBenchmarkSuite && resultBenchmark) {
    const benchmarkScore = formatBenchmarkScore(resultBenchmark, primaryMetric, includeMetricUnit);
    if (benchmarkScore !== null) {
      return benchmarkScore;
    }
  }

  if (score != null && Number.isFinite(score)) {
    if (!isBenchmarkSuite) {
      return formatMetricValue(score, primaryMetric, includeMetricUnit);
    }
    const aggregateMetric = getSuiteAggregateMetric(job);
    if (aggregateMetric === null) {
      return '-';
    }
    if (aggregateMetric) {
      return formatMetricValue(score, aggregateMetric, includeMetricUnit);
    }
    return score >= 0 && score <= 1 ? formatAsPercentage(score) : '-';
  }
  if (job.collection) {
    return '-';
  }
  if (resultBenchmark) {
    return formatBenchmarkScore(resultBenchmark, primaryMetric, includeMetricUnit) ?? '-';
  }
  return '-';
};

/** Summary shown in the Runs table; raw metric values remain available on the results page. */
export const getRunTableResult = (job: EvaluationJob): string => {
  if (
    job.status.state === 'pending' ||
    job.status.state === 'running' ||
    job.status.state === 'stopping'
  ) {
    return '-';
  }

  const results = job.results.benchmarks ?? [];
  const hasEvaluatedBenchmark =
    results.some(
      (benchmark) =>
        benchmark.test?.pass != null ||
        benchmark.test?.primary_score != null ||
        (benchmark.metrics &&
          Object.values(benchmark.metrics).some(
            (value) => typeof value === 'number' && Number.isFinite(value),
          )),
    ) || (job.status.benchmarks ?? []).some((benchmark) => benchmark.status === 'completed');
  const score = getResultScore(job);
  // A failed run may have started a runner without evaluating a benchmark. Its job-level
  // score alone must not make that attempt look like it produced a result.
  const hasCompletedJobResult =
    job.status.state === 'completed' && (score !== '-' || job.results.test?.pass != null);
  if (!hasEvaluatedBenchmark && !hasCompletedJobResult) {
    return '-';
  }
  if (score.endsWith('%')) {
    return score;
  }

  // Status and result arrays can cover different benchmarks when a suite fails.
  const total = Math.max(
    getJobBenchmarks(job).length,
    job.benchmarks?.length ?? 0,
    job.collection?.benchmarks?.length ?? 0,
    job.status.benchmarks?.length ?? 0,
    results.length,
  );
  if (!total) {
    return '-';
  }

  const hasBenchmarkPassOutcome = results.some((benchmark) => benchmark.test?.pass != null);
  if (total > 1 && !hasBenchmarkPassOutcome && job.results.test?.pass === true) {
    return '-';
  }

  // Failed result entries may omit test.pass; only an explicit true counts as passing.
  const passed = results.filter((benchmark) => benchmark.test?.pass === true).length;
  const singleBenchmarkPass =
    total === 1 && !hasBenchmarkPassOutcome && job.results.test?.pass === true ? 1 : 0;
  return `${passed + singleBenchmarkPass}/${total} thresholds met`;
};

/** The collection summary counts individual benchmark thresholds, never the aggregate job test. */
export const getBenchmarkThresholdCounts = (
  job: EvaluationJob,
): { passed: number; evaluated: number; total: number } => {
  const results = job.results.benchmarks ?? [];
  return {
    passed: results.filter((benchmark) => benchmark.test?.pass === true).length,
    evaluated: results.filter((benchmark) => benchmark.test?.pass != null).length,
    total: Math.max(
      getJobBenchmarks(job).length,
      job.benchmarks?.length ?? 0,
      job.collection?.benchmarks?.length ?? 0,
      job.status.benchmarks?.length ?? 0,
      results.length,
    ),
  };
};

type BenchmarkResultData = {
  result?: NonNullable<EvaluationJob['results']['benchmarks']>[number];
  benchmarkConfig?: NonNullable<EvaluationJob['benchmarks']>[number];
  providerBenchmark?: NonNullable<Provider['benchmarks']>[number];
  primaryMetric?: string;
  threshold?: number;
  passStatus?: boolean;
  benchmarkFailed: boolean;
  failReason?: string;
  benchmarkName: string;
};

/** Resolve the result, configuration, and catalog metadata for one benchmark occurrence. */
export const getBenchmarkResultData = (
  job: EvaluationJob,
  benchmarkId: string,
  benchmarkIndex: number,
  provider?: Provider,
): BenchmarkResultData => {
  const result = getBenchmarkResult(job, benchmarkId, benchmarkIndex);
  const benchmarkConfig = getBenchmarkConfig(job, benchmarkId, benchmarkIndex);
  const providerBenchmark = provider?.benchmarks?.find((benchmark) => benchmark.id === benchmarkId);
  const primaryMetric =
    result?.test?.primary_score_metric ??
    benchmarkConfig?.primary_score?.metric ??
    providerBenchmark?.primary_score?.metric ??
    Object.keys(result?.metrics ?? {})
      .toSorted()
      .at(0);
  const configuredThreshold =
    result?.test?.threshold ??
    benchmarkConfig?.pass_criteria?.threshold ??
    (!job.collection ? job.pass_criteria?.threshold : undefined) ??
    providerBenchmark?.pass_criteria?.threshold;
  const threshold =
    typeof configuredThreshold === 'number' && Number.isFinite(configuredThreshold)
      ? configuredThreshold
      : undefined;
  const passStatus = result?.test?.pass;
  const benchmarkFailed = passStatus == null && isBenchmarkFailed(job, benchmarkId, benchmarkIndex);

  return {
    result,
    benchmarkConfig,
    providerBenchmark,
    primaryMetric,
    threshold,
    passStatus,
    benchmarkFailed,
    failReason: benchmarkFailed
      ? getBenchmarkErrorMessage(job, benchmarkId, benchmarkIndex)
      : undefined,
    benchmarkName: providerBenchmark?.name.trim() || getBenchmarkDisplayName(benchmarkId),
  };
};

export const getBenchmarkResultScore = (
  job: EvaluationJob,
  benchmarkId: string,
  benchmarkIndex?: number,
): string => {
  const benchmark = getBenchmarkResult(job, benchmarkId, benchmarkIndex);
  if (!benchmark) {
    return '-';
  }
  const configBenchmark = getBenchmarkConfig(job, benchmarkId, benchmarkIndex);
  const metric = benchmark.test?.primary_score_metric ?? configBenchmark?.primary_score?.metric;
  return formatBenchmarkScore(benchmark, metric) ?? '-';
};

export const getResultPass = (job: EvaluationJob): boolean | null => {
  if (job.results.test?.pass != null) {
    return job.results.test.pass;
  }
  if (job.results.benchmarks?.length) {
    const first = job.results.benchmarks[0];
    if (first.test?.pass != null) {
      return first.test.pass;
    }
  }
  return null;
};

export const formatDuration = (startStr?: string, endStr?: string): string | null => {
  if (!startStr || !endStr) {
    return null;
  }
  try {
    const ms = new Date(endStr).getTime() - new Date(startStr).getTime();
    if (ms <= 0 || !Number.isFinite(ms)) {
      return null;
    }
    const totalMinutes = Math.floor(ms / 60000);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    const h = hours === 1 ? 'hour' : 'hours';
    const m = minutes === 1 ? 'minute' : 'minutes';
    if (hours > 0) {
      return minutes > 0 ? `${hours} ${h} ${minutes} ${m}` : `${hours} ${h}`;
    }
    return minutes > 0 ? `${minutes} ${m}` : '< 1 minute';
  } catch {
    return null;
  }
};

export const formatDurationCompact = (startStr?: string, endStr?: string): string | null => {
  if (!startStr || !endStr) {
    return null;
  }
  try {
    const ms = new Date(endStr).getTime() - new Date(startStr).getTime();
    if (ms <= 0 || !Number.isFinite(ms)) {
      return null;
    }
    const totalSeconds = Math.floor(ms / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (hours > 0) {
      return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
    }
    if (minutes > 0) {
      return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
    }
    return seconds > 0 ? `${seconds}s` : '< 1s';
  } catch {
    return null;
  }
};

export const formatDate = (dateStr?: string): string => {
  if (!dateStr) {
    return '-';
  }
  try {
    return new Date(dateStr).toLocaleString('en-US', {
      month: '2-digit',
      day: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return dateStr;
  }
};

const TERMINAL_STATES: ReadonlySet<EvaluationJobState> = new Set([
  'completed',
  'failed',
  'cancelled',
  'stopped',
  'partially_failed',
]);

export const isTerminalState = (state: EvaluationJobState): boolean => TERMINAL_STATES.has(state);

export type EvaluationDisplayState = EvaluationJobState | 'not_started' | 'queued';

type EvaluationDisplayStateOptions = {
  isQueued?: boolean;
  isPreStartFailure?: boolean;
};

/**
 * Resolves the single user-facing status for an evaluation.
 *
 * EvalHub owns the evaluation lifecycle and final outcome, so its states
 * always win. A pending evaluation assigned to a Kueue queue is shown as
 * queued — waiting for resources to be admitted.
 */
export const getEvaluationDisplayState = (
  state: EvaluationJobState,
  { isQueued = false, isPreStartFailure = false }: EvaluationDisplayStateOptions = {},
): EvaluationDisplayState => {
  if (state === 'failed' && isPreStartFailure) {
    return 'not_started';
  }
  if (state === 'partially_failed') {
    return 'failed';
  }
  if (isTerminalState(state)) {
    return state;
  }
  if (state === 'stopping') {
    return state;
  }
  return state === 'pending' && isQueued ? 'queued' : state;
};

/** Only completed runs with the MLflow data required by compare can be selected. */
export const isEvaluationJobComparable = (job: EvaluationJob): boolean =>
  job.status.state === 'completed' &&
  Boolean(job.resource.mlflow_experiment_id) &&
  Boolean(job.results.benchmarks?.some((benchmark) => Boolean(benchmark.mlflow_run_id)));

export const getFailedBenchmarkCount = (benchmarks: Array<{ status: string }>): number =>
  benchmarks.filter((bm) => bm.status === 'failed').length;

// Status entries may omit benchmark_index; fall back to the entry's array position, mirroring
// the result/config lookups, so repeated benchmark ids each resolve to their own status entry.
const findBenchmarkStatusEntry = (
  job: EvaluationJob,
  benchmarkId: string,
  benchmarkIndex: number,
): BenchmarkState | undefined =>
  (job.status.benchmarks ?? []).find(
    (b, idx) => b.id === benchmarkId && (b.benchmark_index ?? idx) === benchmarkIndex,
  );

/**
 * Whether a benchmark run failed, per the job's per-benchmark status. Failed benchmarks never
 * produce test results, so this is the failure signal for benchmarks without a `test`.
 */
export const isBenchmarkFailed = (
  job: EvaluationJob,
  benchmarkId: string,
  benchmarkIndex: number,
): boolean => findBenchmarkStatusEntry(job, benchmarkId, benchmarkIndex)?.status === 'failed';

/** The error message recorded for a failed benchmark run, when the service reported one. */
export const getBenchmarkErrorMessage = (
  job: EvaluationJob,
  benchmarkId: string,
  benchmarkIndex: number,
): string | undefined =>
  /* eslint-disable camelcase */
  findBenchmarkStatusEntry(job, benchmarkId, benchmarkIndex)?.error_message?.message;
/* eslint-enable camelcase */

export const getThresholdInputValue = (threshold: number, metric?: string | null): number =>
  isPercentageMetric(metric)
    ? normalizeThreshold(threshold)
    : isWholeNumberThresholdMetric(metric)
      ? Math.round(threshold)
      : threshold;

export const getThresholdRequestValue = (threshold: number, metric?: string | null): number =>
  isPercentageMetric(metric)
    ? threshold / 100
    : isWholeNumberThresholdMetric(metric)
      ? Math.round(threshold)
      : threshold;

export const formatThresholdValue = (value: number, metric?: string): string => {
  if (!Number.isFinite(value)) {
    return '-';
  }
  return isPercentageMetric(metric)
    ? `${normalizeThreshold(value)}%`
    : formatMetricValue(value, metric);
};
