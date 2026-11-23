/* eslint-disable camelcase */
import {
  isRunCompleted,
  isRunTerminatable,
  isRunInProgress,
  isRunRetryable,
  isRunDeletable,
  formatMetricName,
  formatMetricValue,
  toNumericMetric,
  toRankableMetric,
  normalizeMetricKey,
  getOptimizedMetricForTask,
  resolveEvalMetric,
  compareOptimizedMetricValues,
  computeRankMap,
  getRankFallbackReason,
  findEquivalentMetric,
  findTrainingTaskPrefix,
  resolveTrainingTaskPrefix,
  resolveUniqueTrainingTaskPrefix,
  resolveUniqueUuidPrefix,
  generateReconfigureName,
  getBestModelFromStageMap,
  orderModelsByLeaderboardRank,
  resolveBestModelKey,
  resolveModelDisplayName,
  truncateLabel,
  getMetricDescription,
  findMetricValue,
  normalizePipelineRunState,
} from '~/app/utilities/utils';
import type { ComponentStageMap } from '~/app/hooks/useComponentStageMap';

describe('normalizePipelineRunState', () => {
  it('returns canonical runtime state for valid strings', () => {
    expect(normalizePipelineRunState('succeeded')).toBe('SUCCEEDED');
    expect(normalizePipelineRunState(' RUNNING ')).toBe('RUNNING');
  });

  it('returns undefined for non-string or unknown values', () => {
    expect(normalizePipelineRunState(0)).toBeUndefined();
    expect(normalizePipelineRunState('not-a-state')).toBeUndefined();
    expect(normalizePipelineRunState('')).toBeUndefined();
  });
});

describe('isRunCompleted', () => {
  it('should return true for SUCCEEDED', () => {
    expect(isRunCompleted('SUCCEEDED')).toBe(true);
  });

  it('should be case-insensitive', () => {
    expect(isRunCompleted('succeeded')).toBe(true);
    expect(isRunCompleted('Succeeded')).toBe(true);
  });

  it('should return false for other terminal states', () => {
    expect(isRunCompleted('FAILED')).toBe(false);
    expect(isRunCompleted('CANCELED')).toBe(false);
    expect(isRunCompleted('SKIPPED')).toBe(false);
    expect(isRunCompleted('CACHED')).toBe(false);
  });

  it('should return false for active states', () => {
    expect(isRunCompleted('RUNNING')).toBe(false);
    expect(isRunCompleted('PENDING')).toBe(false);
  });

  it('should return false for undefined or empty state', () => {
    expect(isRunCompleted(undefined)).toBe(false);
    expect(isRunCompleted('')).toBe(false);
  });
});

describe('isRunTerminatable', () => {
  it('should return true for active states', () => {
    expect(isRunTerminatable('RUNNING')).toBe(true);
    expect(isRunTerminatable('PENDING')).toBe(true);
    expect(isRunTerminatable('PAUSED')).toBe(true);
  });

  it('should be case-insensitive', () => {
    expect(isRunTerminatable('running')).toBe(true);
    expect(isRunTerminatable('Running')).toBe(true);
    expect(isRunTerminatable('pending')).toBe(true);
  });

  it('should return false for terminal states', () => {
    expect(isRunTerminatable('SUCCEEDED')).toBe(false);
    expect(isRunTerminatable('FAILED')).toBe(false);
    expect(isRunTerminatable('CANCELED')).toBe(false);
    expect(isRunTerminatable('CANCELING')).toBe(false);
  });

  it('should return false for undefined or empty state', () => {
    expect(isRunTerminatable(undefined)).toBe(false);
    expect(isRunTerminatable('')).toBe(false);
  });
});

describe('isRunInProgress', () => {
  it('should return true for in-progress states including CANCELING', () => {
    expect(isRunInProgress('RUNNING')).toBe(true);
    expect(isRunInProgress('PENDING')).toBe(true);
    expect(isRunInProgress('CANCELING')).toBe(true);
  });

  it('should be case-insensitive', () => {
    expect(isRunInProgress('running')).toBe(true);
    expect(isRunInProgress('canceling')).toBe(true);
  });

  it('should return false for terminal and non-active states', () => {
    expect(isRunInProgress('SUCCEEDED')).toBe(false);
    expect(isRunInProgress('FAILED')).toBe(false);
    expect(isRunInProgress('CANCELED')).toBe(false);
    expect(isRunInProgress('PAUSED')).toBe(false);
  });

  it('should return false for undefined or empty state', () => {
    expect(isRunInProgress(undefined)).toBe(false);
    expect(isRunInProgress('')).toBe(false);
  });
});

describe('isRunRetryable', () => {
  it('should return true for retryable states', () => {
    expect(isRunRetryable('FAILED')).toBe(true);
    expect(isRunRetryable('CANCELED')).toBe(true);
  });

  it('should be case-insensitive', () => {
    expect(isRunRetryable('failed')).toBe(true);
    expect(isRunRetryable('Failed')).toBe(true);
    expect(isRunRetryable('canceled')).toBe(true);
  });

  it('should return false for non-retryable states', () => {
    expect(isRunRetryable('RUNNING')).toBe(false);
    expect(isRunRetryable('SUCCEEDED')).toBe(false);
    expect(isRunRetryable('PENDING')).toBe(false);
  });

  it('should return false for undefined or empty state', () => {
    expect(isRunRetryable(undefined)).toBe(false);
    expect(isRunRetryable('')).toBe(false);
  });
});

describe('isRunDeletable', () => {
  it('should return true for terminal states', () => {
    expect(isRunDeletable('SUCCEEDED')).toBe(true);
    expect(isRunDeletable('FAILED')).toBe(true);
    expect(isRunDeletable('CANCELED')).toBe(true);
  });

  it('should be case-insensitive', () => {
    expect(isRunDeletable('succeeded')).toBe(true);
    expect(isRunDeletable('Succeeded')).toBe(true);
    expect(isRunDeletable('failed')).toBe(true);
    expect(isRunDeletable('canceled')).toBe(true);
  });

  it('should return false for active states', () => {
    expect(isRunDeletable('RUNNING')).toBe(false);
    expect(isRunDeletable('PENDING')).toBe(false);
    expect(isRunDeletable('PAUSED')).toBe(false);
    expect(isRunDeletable('CANCELING')).toBe(false);
  });

  it('should return false for undefined or empty state', () => {
    expect(isRunDeletable(undefined)).toBe(false);
    expect(isRunDeletable('')).toBe(false);
  });
});

describe('formatMetricName', () => {
  it('should return special-cased acronyms as-is', () => {
    expect(formatMetricName('roc_auc')).toBe('ROC AUC');
    expect(formatMetricName('mcc')).toBe('MCC');
    expect(formatMetricName('f1')).toBe('F₁');
    expect(formatMetricName('r2')).toBe('R²');
    expect(formatMetricName('mean_absolute_error')).toBe('MAE');
    expect(formatMetricName('mean_squared_error')).toBe('MSE');
    expect(formatMetricName('root_mean_squared_error')).toBe('RMSE');
    expect(formatMetricName('mean_absolute_percentage_error')).toBe('MAPE');
    expect(formatMetricName('mean_absolute_scaled_error')).toBe('MASE');
    expect(formatMetricName('symmetric_mean_absolute_percentage_error')).toBe('SMAPE');
    expect(formatMetricName('root_mean_squared_logarithmic_error')).toBe('RMSLE');
    expect(formatMetricName('root_mean_squared_scaled_error')).toBe('RMSSE');
    expect(formatMetricName('weighted_absolute_percentage_error')).toBe('WAPE');
    expect(formatMetricName('weighted_quantile_loss')).toBe('WQL');
    expect(formatMetricName('scaled_quantile_loss')).toBe('SQL');
  });

  it('should convert snake_case to Title Case', () => {
    expect(formatMetricName('balanced_accuracy')).toBe('Balanced Accuracy');
    expect(formatMetricName('some_unknown_metric')).toBe('Some Unknown Metric');
  });

  it('should title-case a single-word key not in the display names map', () => {
    expect(formatMetricName('accuracy')).toBe('Accuracy');
    expect(formatMetricName('precision')).toBe('Precision');
  });

  it('should handle empty string', () => {
    expect(formatMetricName('')).toBe('');
  });

  it('should resolve case-insensitive matches for known display names', () => {
    expect(formatMetricName('ROOT_MEAN_SQUARED_ERROR')).toBe('RMSE');
    expect(formatMetricName('Mean_Absolute_Error')).toBe('MAE');
  });
});

describe('formatMetricValue', () => {
  it('should format normal values with 4 decimal places', () => {
    expect(formatMetricValue(0.12345)).toBe('0.1235');
    expect(formatMetricValue(0.8)).toBe('0.8000');
    expect(formatMetricValue(1.5678)).toBe('1.5678');
    expect(formatMetricValue(0.3785)).toBe('0.3785');
  });

  it('should use scientific notation for non-zero values that round to 0.0000', () => {
    expect(formatMetricValue(0.00001)).toBe('1.0000e-5');
    expect(formatMetricValue(0.00001234)).toBe('1.2340e-5');
    expect(formatMetricValue(0.0000001)).toBe('1.0000e-7');
    // Just below the 4-decimal rounding cutoff (toFixed(4) → 0.0000)
    expect(formatMetricValue(0.000049)).toBe('4.9000e-5');
  });

  it('should display values that remain non-zero at 4 decimals without scientific notation', () => {
    expect(formatMetricValue(0.0001)).toBe('0.0001');
    // Just above the 4-decimal rounding cutoff (toFixed(4) → 0.0001)
    expect(formatMetricValue(0.00005)).toBe('0.0001');
  });

  it('should display zero as 0.0000 (not scientific notation)', () => {
    expect(formatMetricValue(0)).toBe('0.0000');
  });

  it('should use scientific notation for negative non-zero values that round to -0.0000', () => {
    expect(formatMetricValue(-0.00001)).toBe('-1.0000e-5');
    expect(formatMetricValue(-0.00001234)).toBe('-1.2340e-5');
    expect(formatMetricValue(-0.000049)).toBe('-4.9000e-5');
  });

  it('should format negative values normally if they do not round to -0.0000', () => {
    expect(formatMetricValue(-0.123)).toBe('-0.1230');
    expect(formatMetricValue(-1.5678)).toBe('-1.5678');
    expect(formatMetricValue(-0.00005)).toBe('-0.0001');
  });

  it('should return string values as-is', () => {
    expect(formatMetricValue('N/A')).toBe('N/A');
    expect(formatMetricValue('invalid')).toBe('invalid');
  });
});

describe('toNumericMetric', () => {
  it('should return number values as-is', () => {
    expect(toNumericMetric(0.85)).toBe(0.85);
    expect(toNumericMetric(-0.123)).toBe(-0.123);
    expect(toNumericMetric(0)).toBe(0);
  });

  it('should parse numeric strings', () => {
    expect(toNumericMetric('0.85')).toBe(0.85);
    expect(toNumericMetric('-0.123')).toBe(-0.123);
    expect(toNumericMetric('42')).toBe(42);
  });

  it('should return 0 for non-numeric strings', () => {
    expect(toNumericMetric('not-a-number')).toBe(0);
    expect(toNumericMetric('0.9junk')).toBe(0);
    expect(toNumericMetric('N/A')).toBe(0);
    expect(toNumericMetric('')).toBe(0);
  });

  it('should return 0 for null, undefined, and other types', () => {
    expect(toNumericMetric(null)).toBe(0);
    expect(toNumericMetric(undefined)).toBe(0);
    expect(toNumericMetric(true)).toBe(0);
    expect(toNumericMetric({})).toBe(0);
    expect(toNumericMetric([])).toBe(0);
  });

  it('should return 0 for non-finite numbers', () => {
    expect(toNumericMetric(Number.NaN)).toBe(0);
    expect(toNumericMetric(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('toRankableMetric', () => {
  it('should accept finite numbers', () => {
    expect(toRankableMetric(0.85)).toBe(0.85);
    expect(toRankableMetric(0)).toBe(0);
    expect(toRankableMetric(-0.123)).toBe(-0.123);
  });

  it('should reject numeric strings', () => {
    expect(toRankableMetric('0.85')).toBe(Number.NEGATIVE_INFINITY);
    expect(toRankableMetric('-0.123')).toBe(Number.NEGATIVE_INFINITY);
  });

  it('should reject malformed or unavailable values', () => {
    expect(toRankableMetric('N/A')).toBe(Number.NEGATIVE_INFINITY);
    expect(toRankableMetric('0.9junk')).toBe(Number.NEGATIVE_INFINITY);
    expect(toRankableMetric('not-a-number')).toBe(Number.NEGATIVE_INFINITY);
    expect(toRankableMetric(null)).toBe(Number.NEGATIVE_INFINITY);
    expect(toRankableMetric(Number.NaN)).toBe(Number.NEGATIVE_INFINITY);
  });
});

describe('normalizeMetricKey', () => {
  it('should normalize uppercase timeseries aliases to snake_case', () => {
    expect(normalizeMetricKey('MASE')).toBe('mean_absolute_scaled_error');
    expect(normalizeMetricKey('RMSE')).toBe('root_mean_squared_error');
    expect(normalizeMetricKey('MAE')).toBe('mean_absolute_error');
  });

  it('should normalize lowercase timeseries keys via toUpperCase lookup', () => {
    expect(normalizeMetricKey('mase')).toBe('mean_absolute_scaled_error');
    expect(normalizeMetricKey('rmse')).toBe('root_mean_squared_error');
  });

  it('should pass through tabular metrics unchanged', () => {
    expect(normalizeMetricKey('accuracy')).toBe('accuracy');
    expect(normalizeMetricKey('f1')).toBe('f1');
    expect(normalizeMetricKey('r2')).toBe('r2');
  });
});

describe('getOptimizedMetricForTask', () => {
  it('should return accuracy for binary and multiclass', () => {
    expect(getOptimizedMetricForTask('binary')).toBe('accuracy');
    expect(getOptimizedMetricForTask('multiclass')).toBe('accuracy');
  });

  it('should return r2 for regression', () => {
    expect(getOptimizedMetricForTask('regression')).toBe('r2');
  });

  it('should return mean_absolute_scaled_error for timeseries', () => {
    expect(getOptimizedMetricForTask('timeseries')).toBe('mean_absolute_scaled_error');
  });

  it('should return Unknown metric for unknown task types', () => {
    expect(getOptimizedMetricForTask('unknown')).toBe('Unknown metric');
    expect(getOptimizedMetricForTask('')).toBe('Unknown metric');
  });
});

describe('resolveEvalMetric', () => {
  it('should normalize and return the provided eval metric', () => {
    expect(resolveEvalMetric('MSE', 'regression')).toBe('mean_squared_error');
  });

  it('should fall back to the task-type default when eval metric is undefined', () => {
    expect(resolveEvalMetric(undefined, 'binary')).toBe('accuracy');
    expect(resolveEvalMetric(undefined, 'regression')).toBe('r2');
  });

  it('should fall back to the task-type default when eval metric is empty', () => {
    expect(resolveEvalMetric('', 'binary')).toBe('accuracy');
  });
});

describe('findEquivalentMetric', () => {
  it('should return the same metric when it exists in the target task type', () => {
    expect(findEquivalentMetric('accuracy', 'binary')).toBe('accuracy');
    expect(findEquivalentMetric('r2', 'regression')).toBe('r2');
    expect(findEquivalentMetric('MASE', 'timeseries')).toBe('MASE');
  });

  it('should return undefined for metrics not supported by the target task type', () => {
    expect(findEquivalentMetric('accuracy', 'regression')).toBeUndefined();
    expect(findEquivalentMetric('r2', 'binary')).toBeUndefined();
  });

  it('should cast regression snake_case to timeseries acronym', () => {
    expect(findEquivalentMetric('mean_absolute_error', 'timeseries')).toBe('MAE');
    expect(findEquivalentMetric('mean_squared_error', 'timeseries')).toBe('MSE');
    expect(findEquivalentMetric('root_mean_squared_error', 'timeseries')).toBe('RMSE');
    expect(findEquivalentMetric('symmetric_mean_absolute_percentage_error', 'timeseries')).toBe(
      'SMAPE',
    );
  });

  it('should cast timeseries acronym to regression snake_case', () => {
    expect(findEquivalentMetric('MAE', 'regression')).toBe('mean_absolute_error');
    expect(findEquivalentMetric('MSE', 'regression')).toBe('mean_squared_error');
    expect(findEquivalentMetric('RMSE', 'regression')).toBe('root_mean_squared_error');
    expect(findEquivalentMetric('SMAPE', 'regression')).toBe(
      'symmetric_mean_absolute_percentage_error',
    );
  });

  it('should return undefined for timeseries-only metrics against regression', () => {
    expect(findEquivalentMetric('MASE', 'regression')).toBeUndefined();
    expect(findEquivalentMetric('SQL', 'regression')).toBeUndefined();
    expect(findEquivalentMetric('WQL', 'regression')).toBeUndefined();
  });

  it('should return undefined when metric is undefined', () => {
    expect(findEquivalentMetric(undefined, 'regression')).toBeUndefined();
  });

  it('should return undefined for unknown task type', () => {
    expect(findEquivalentMetric('accuracy', 'unknown')).toBeUndefined();
  });
});

describe('computeRankMap', () => {
  const buildModel = (metricValue: number, metricName = 'accuracy') => ({
    // eslint-disable-next-line camelcase
    metrics: { test_data: { [metricName]: metricValue } },
  });

  it('should rank models by accuracy descending for classification tasks', () => {
    const models = {
      ModelA: buildModel(0.75),
      ModelB: buildModel(0.9),
      ModelC: buildModel(0.82),
    };

    const rankMap = computeRankMap(models, 'multiclass');

    expect(rankMap).toEqual({
      ModelB: 1,
      ModelC: 2,
      ModelA: 3,
    });
  });

  it('should use complete backend ranks even when metric order differs', () => {
    const models = {
      ModelA: { ...buildModel(0.95), rank: 2 },
      ModelB: { ...buildModel(0.9), rank: 1 },
    };

    expect(computeRankMap(models, 'binary')).toEqual({ ModelA: 2, ModelB: 1 });
  });

  it('should fall back to metric order when backend ranks are incomplete', () => {
    const models = {
      ModelA: { ...buildModel(0.9), rank: 2 },
      ModelB: buildModel(0.95),
    };

    expect(computeRankMap(models, 'binary')).toEqual({ ModelB: 1, ModelA: 2 });
    expect(getRankFallbackReason(models)).toBe('invalid');
  });

  it('should identify rankless legacy artifacts separately from invalid rank metadata', () => {
    expect(getRankFallbackReason({ ModelA: buildModel(0.9) })).toBe('legacy');
    expect(
      getRankFallbackReason({
        ModelA: { ...buildModel(0.9), rank: null },
      }),
    ).toBe('invalid');
  });

  it('should rank natural-sign time-series errors from lower to higher', () => {
    const models = {
      ModelA: {
        ...buildModel(0.4, 'mean_absolute_scaled_error'),
        metrics_convention: 'natural_v1' as const,
      },
      ModelB: {
        ...buildModel(0.2, 'mean_absolute_scaled_error'),
        metrics_convention: 'natural_v1' as const,
      },
    };

    expect(computeRankMap(models, 'timeseries')).toEqual({ ModelB: 1, ModelA: 2 });
  });

  it('should avoid applying natural-sign direction to mixed conventions', () => {
    const models = {
      NaturalModel: {
        ...buildModel(0.2, 'mean_absolute_scaled_error'),
        metrics_convention: 'natural_v1' as const,
      },
      LegacyModel: buildModel(0.1, 'mean_absolute_scaled_error'),
    };

    expect(computeRankMap(models, 'timeseries')).toEqual({
      NaturalModel: 1,
      LegacyModel: 2,
    });
  });

  it('should rank models by r2 descending for regression (higher is better)', () => {
    const models = {
      ModelA: buildModel(0.084, 'r2'),
      ModelB: buildModel(0.325, 'r2'),
      ModelC: buildModel(0.19, 'r2'),
    };

    const rankMap = computeRankMap(models, 'regression');

    expect(rankMap).toEqual({
      ModelB: 1,
      ModelC: 2,
      ModelA: 3,
    });
  });

  it('should rank models by negated mean_absolute_scaled_error descending for timeseries (higher is better)', () => {
    const models = {
      ModelA: buildModel(-0.15, 'mean_absolute_scaled_error'),
      ModelB: buildModel(-0.05, 'mean_absolute_scaled_error'),
      ModelC: buildModel(-0.1, 'mean_absolute_scaled_error'),
    };

    const rankMap = computeRankMap(models, 'timeseries');

    // -0.05 > -0.10 > -0.15, so ModelB (closest to 0) is best
    expect(rankMap).toEqual({
      ModelB: 1,
      ModelC: 2,
      ModelA: 3,
    });
  });

  it('should rank by raw value for non-error metrics like r2', () => {
    const models = {
      ModelA: buildModel(-0.097, 'r2'),
      ModelB: buildModel(-0.084, 'r2'),
    };

    const rankMap = computeRankMap(models, 'regression');

    // -0.084 > -0.097, so ModelB is better
    expect(rankMap).toEqual({
      ModelB: 1,
      ModelA: 2,
    });
  });

  it('should handle a single model', () => {
    const models = {
      OnlyModel: buildModel(0.95),
    };

    const rankMap = computeRankMap(models, 'binary');

    expect(rankMap).toEqual({ OnlyModel: 1 });
  });

  it('should handle empty models', () => {
    const rankMap = computeRankMap({}, 'binary');
    expect(rankMap).toEqual({});
  });

  it('should rank models with missing metrics last for higher-is-better metrics', () => {
    const models = {
      ModelA: buildModel(0.85),
      ModelB: { metrics: { test_data: {} } }, // missing accuracy
      ModelC: buildModel(0.7),
    };

    const rankMap = computeRankMap(models, 'binary');

    expect(rankMap).toEqual({
      ModelA: 1,
      ModelC: 2,
      ModelB: 3,
    });
  });

  it('should rank models with malformed metric values last', () => {
    const models = {
      ModelA: buildModel(0.85),
      ModelB: { metrics: { test_data: { accuracy: 'N/A' } } },
      ModelC: { metrics: { test_data: { accuracy: '0.9junk' } } },
    };

    expect(computeRankMap(models, 'binary')).toEqual({
      ModelA: 1,
      ModelB: 2,
      ModelC: 3,
    });
  });

  it('should order tied invalid metric values deterministically', () => {
    const tiedInvalid = Number.NEGATIVE_INFINITY;
    expect(compareOptimizedMetricValues(tiedInvalid, tiedInvalid)).toBe(0);
    expect(compareOptimizedMetricValues(Number.NaN, Number.NaN)).toBe(0);
    expect(compareOptimizedMetricValues(Number.NaN, 0.85)).toBe(1);
    expect(compareOptimizedMetricValues(0.85, Number.NaN)).toBe(-1);
    expect(compareOptimizedMetricValues(Number.NaN, tiedInvalid)).toBe(1);
    expect(compareOptimizedMetricValues(tiedInvalid, Number.NaN)).toBe(-1);

    const models = {
      ModelA: { metrics: { test_data: { accuracy: 'N/A' } } },
      ModelB: { metrics: { test_data: { accuracy: 'bad' } } },
    };

    expect(computeRankMap(models, 'binary')).toEqual({ ModelA: 1, ModelB: 2 });
  });

  it('should rank models with missing metrics last for negated error metrics', () => {
    const models = {
      ModelA: buildModel(-0.15, 'mean_absolute_scaled_error'),
      ModelB: { metrics: { test_data: {} } }, // missing mean_absolute_scaled_error
      ModelC: buildModel(-0.05, 'mean_absolute_scaled_error'),
    };

    const rankMap = computeRankMap(models, 'timeseries');

    // -0.05 > -0.15 > -Infinity (missing), so ModelC is best
    expect(rankMap).toEqual({
      ModelC: 1,
      ModelA: 2,
      ModelB: 3,
    });
  });

  it('should use evalMetric override instead of task-type default', () => {
    const models = {
      ModelA: buildModel(0.75),
      ModelB: buildModel(0.9),
    };
    // Both models have accuracy but we rank by f1 via override
    const modelsWithF1 = {
      ModelA: { metrics: { test_data: { accuracy: 0.75, f1: 0.88 } } },
      ModelB: { metrics: { test_data: { accuracy: 0.9, f1: 0.82 } } },
    };

    // Without override: ranks by accuracy (task default)
    expect(computeRankMap(models, 'binary')).toEqual({ ModelB: 1, ModelA: 2 });

    // With override: ranks by f1
    expect(computeRankMap(modelsWithF1, 'binary', 'f1')).toEqual({ ModelA: 1, ModelB: 2 });
  });

  it('should normalize evalMetric override for timeseries', () => {
    const models = {
      ModelA: { metrics: { test_data: { mean_absolute_scaled_error: -0.15 } } },
      ModelB: { metrics: { test_data: { mean_absolute_scaled_error: -0.05 } } },
    };

    // 'MASE' normalizes to 'mean_absolute_scaled_error'
    expect(computeRankMap(models, 'timeseries', 'MASE')).toEqual({ ModelB: 1, ModelA: 2 });
  });

  it('should match test_data metric keys case-insensitively', () => {
    const models = {
      ModelA: { metrics: { test_data: { Accuracy: 0.75 } } },
      ModelB: { metrics: { test_data: { ACCURACY: 0.9 } } },
    };

    expect(computeRankMap(models, 'binary')).toEqual({ ModelB: 1, ModelA: 2 });
    expect(computeRankMap(models, 'binary', 'accuracy')).toEqual({ ModelB: 1, ModelA: 2 });
  });

  it('should use the last case-insensitive metric match like AutomlLeaderboard', () => {
    const testData = { accuracy: 0.1, Accuracy: 0.9 };
    // Mirrors AutomlLeaderboard's Object.fromEntries normalized lookup (last wins).
    const leaderboardLookup = Object.fromEntries(
      Object.entries(testData).map(([key, value]) => [key.toLowerCase(), value]),
    );
    expect(leaderboardLookup.accuracy).toBe(0.9);

    const models = {
      ModelA: { metrics: { test_data: testData } },
      ModelB: { metrics: { test_data: { accuracy: 0.5 } } },
    };

    // First-match would rank ModelA at 0.1 (below ModelB); last-match uses 0.9.
    expect(computeRankMap(models, 'binary', 'accuracy')).toEqual({ ModelA: 1, ModelB: 2 });
  });

  it('should rank models with undefined test_data last', () => {
    const models = {
      ModelA: buildModel(0.9),
      ModelB: { metrics: {} }, // undefined test_data
    };

    const rankMap = computeRankMap(models, 'binary');

    expect(rankMap).toEqual({
      ModelA: 1,
      ModelB: 2,
    });
  });

  it('should rank models with missing or null model records last', () => {
    const models = {
      ModelA: buildModel(0.9),
      ModelB: undefined as unknown as ReturnType<typeof buildModel>,
      ModelC: { metrics: null as unknown as { test_data: Record<string, number> } },
    };

    expect(computeRankMap(models, 'binary')).toEqual({
      ModelA: 1,
      ModelB: 2,
      ModelC: 3,
    });
  });

  it('should assign insertion-order ranking for unknown task types', () => {
    const models = {
      ModelA: buildModel(0.7),
      ModelB: buildModel(0.85),
    };

    // Unknown task types map to 'Unknown metric', which no model has,
    // so all models tie and receive insertion-order ranking.
    const rankMap = computeRankMap(models, 'unknown');

    expect(rankMap).toEqual({
      ModelA: 1,
      ModelB: 2,
    });
  });
});

describe('getBestModelFromStageMap', () => {
  const stageMapWithBestModel: ComponentStageMap = {
    pipeline_id: 'pipeline',
    description: '',
    kfp_run_id: 'run-1',
    published_at: '2026-01-01T00:00:00Z',
    components: [
      {
        id: 'leaderboard_evaluation',
        description: '',
        stages: [
          {
            id: 'build_leaderboard',
            description: 'Build leaderboard',
            status: 'completed',
            timestamp: '2026-01-01T00:00:00Z',
            best_model: 'LightGBM_BAG_L2',
          },
        ],
      },
    ],
  };

  it('returns best_model from the build_leaderboard stage', () => {
    expect(getBestModelFromStageMap(stageMapWithBestModel)).toBe('LightGBM_BAG_L2');
  });

  it('returns undefined when stage map is missing', () => {
    expect(getBestModelFromStageMap(undefined)).toBeUndefined();
  });

  it('returns undefined when build_leaderboard stage has no best_model', () => {
    const stageMap: ComponentStageMap = {
      ...stageMapWithBestModel,
      components: [
        {
          id: 'leaderboard_evaluation',
          description: '',
          stages: [
            {
              id: 'build_leaderboard',
              description: 'Build leaderboard',
              status: 'completed',
              timestamp: '2026-01-01T00:00:00Z',
            },
          ],
        },
      ],
    };
    expect(getBestModelFromStageMap(stageMap)).toBeUndefined();
  });

  it('returns best_model nested in stage metadata', () => {
    const stageMap: ComponentStageMap = {
      ...stageMapWithBestModel,
      components: [
        {
          id: 'leaderboard_evaluation',
          description: '',
          stages: [
            {
              id: 'build_leaderboard',
              description: 'Build leaderboard',
              status: 'completed',
              metadata: { best_model: 'LightGBM_BAG_L2' },
            },
          ],
        },
      ],
    };
    expect(getBestModelFromStageMap(stageMap)).toBe('LightGBM_BAG_L2');
  });

  it('returns best_model nested in component metadata', () => {
    const stageMap: ComponentStageMap = {
      ...stageMapWithBestModel,
      components: [
        {
          id: 'leaderboard_evaluation',
          description: '',
          stages: [
            { id: 'build_leaderboard', description: 'Build leaderboard', status: 'completed' },
          ],
          metadata: { best_model: 'LightGBM_BAG_L2' },
        },
      ],
    };
    expect(getBestModelFromStageMap(stageMap)).toBe('LightGBM_BAG_L2');
  });

  it('returns undefined for whitespace-only best_model values', () => {
    const stageMap: ComponentStageMap = {
      ...stageMapWithBestModel,
      components: [
        {
          id: 'leaderboard_evaluation',
          description: '',
          stages: [
            {
              id: 'build_leaderboard',
              description: 'Build leaderboard',
              status: 'completed',
              timestamp: '2026-01-01T00:00:00Z',
              best_model: '   ',
            },
          ],
        },
      ],
    };
    expect(getBestModelFromStageMap(stageMap)).toBeUndefined();
  });

  it('falls back to nested metadata when top-level best_model is invalid', () => {
    const stageMap: ComponentStageMap = {
      ...stageMapWithBestModel,
      components: [
        {
          id: 'leaderboard_evaluation',
          description: '',
          stages: [
            {
              id: 'build_leaderboard',
              description: 'Build leaderboard',
              status: 'completed',
              timestamp: '2026-01-01T00:00:00Z',
              best_model: 0,
              metadata: { best_model: 'LightGBM_BAG_L2' },
            },
          ],
        },
      ],
    };
    expect(getBestModelFromStageMap(stageMap)).toBe('LightGBM_BAG_L2');
  });

  it('trims surrounding whitespace from best_model values', () => {
    const stageMap: ComponentStageMap = {
      ...stageMapWithBestModel,
      components: [
        {
          id: 'leaderboard_evaluation',
          description: '',
          stages: [
            {
              id: 'build_leaderboard',
              description: 'Build leaderboard',
              status: 'completed',
              timestamp: '2026-01-01T00:00:00Z',
              best_model: ' LightGBM_BAG_L2 ',
            },
          ],
        },
      ],
    };
    expect(getBestModelFromStageMap(stageMap)).toBe('LightGBM_BAG_L2');
  });

  it('returns undefined when components is not an array', () => {
    const stageMap = {
      ...stageMapWithBestModel,
      components: null,
    } as unknown as ComponentStageMap;

    expect(getBestModelFromStageMap(stageMap)).toBeUndefined();
  });

  it('skips malformed stages while preserving component and root fallback order', () => {
    const stageMap = {
      pipeline_id: 'pipeline',
      description: '',
      kfp_run_id: 'run-1',
      published_at: '2026-01-01T00:00:00Z',
      components: [
        {
          id: 'leaderboard_evaluation',
          description: '',
          stages: null,
          best_model: 'ShouldNotWin',
        },
        {
          id: 'autogluon_models_training',
          description: '',
          stages: [
            {
              id: 'build_leaderboard',
              description: 'Build leaderboard',
              status: 'completed',
              best_model: 'LightGBM_BAG_L2',
            },
          ],
        },
      ],
    } as unknown as ComponentStageMap;

    expect(getBestModelFromStageMap(stageMap)).toBe('LightGBM_BAG_L2');
  });

  it('falls back to root best_model when components and stages are malformed', () => {
    const stageMap = {
      ...stageMapWithBestModel,
      best_model: 'RootModel_BAG_L1',
      components: undefined,
    } as unknown as ComponentStageMap;

    expect(getBestModelFromStageMap(stageMap)).toBe('RootModel_BAG_L1');
  });

  it('skips null and invalid component or stage entries while finding best_model', () => {
    const stageMap = {
      pipeline_id: 'pipeline',
      description: '',
      kfp_run_id: 'run-1',
      published_at: '2026-01-01T00:00:00Z',
      components: [
        null,
        undefined,
        'not-a-component',
        {
          id: 'leaderboard_evaluation',
          description: '',
          stages: [null, undefined, 42, { id: 'other_stage' }],
        },
        {
          id: 'autogluon_models_training',
          description: '',
          stages: [
            null,
            {
              id: 'build_leaderboard',
              description: 'Build leaderboard',
              status: 'completed',
              best_model: 'LightGBM_BAG_L2',
            },
          ],
        },
      ],
    } as unknown as ComponentStageMap;

    expect(getBestModelFromStageMap(stageMap)).toBe('LightGBM_BAG_L2');
  });
});

describe('resolveBestModelKey', () => {
  const models = {
    model_0: { name: 'ExtraTreesGini_BAG_L2' },
    LightGBM_BAG_L2: { name: 'LightGBM_BAG_L2' },
  };

  it('returns the key when best_model matches a record key', () => {
    expect(resolveBestModelKey(models, 'LightGBM_BAG_L2')).toBe('LightGBM_BAG_L2');
  });

  it('returns the key when best_model matches model.name', () => {
    expect(resolveBestModelKey(models, 'ExtraTreesGini_BAG_L2')).toBe('model_0');
  });

  it('matches normalized model keys and names', () => {
    expect(resolveBestModelKey({ model_one: { name: 'Other Model' } }, 'Model One')).toBe(
      'model_one',
    );
    expect(resolveBestModelKey({ generated: { name: 'Model One' } }, 'model_one')).toBe(
      'generated',
    );
  });

  it('matches a model identifier to a unique delimiter-suffixed record', () => {
    expect(
      resolveBestModelKey(
        { XGBoost_BAG_L1_FULL: { name: 'XGBoost_BAG_L1_FULL' } },
        'XGBoost_BAG_L1',
      ),
    ).toBe('XGBoost_BAG_L1_FULL');
  });

  it('matches a short model identifier when the suffix is delimiter-separated', () => {
    expect(resolveBestModelKey({ Theta_FULL: { name: 'Theta_FULL' } }, 'Theta')).toBe('Theta_FULL');
  });

  it('does not match a model record without the required FULL suffix', () => {
    expect(
      resolveBestModelKey({ model_a: { name: 'XGBoost_BAG_L1_V2' } }, 'XGBoost_BAG_L1'),
    ).toBeUndefined();
  });

  it('prefers the required FULL record over other suffixed records', () => {
    expect(
      resolveBestModelKey(
        {
          model_a: { name: 'XGBoost_BAG_L1_FULL' },
          model_b: { name: 'XGBoost_BAG_L1_V2' },
        },
        'XGBoost_BAG_L1',
      ),
    ).toBe('model_a');
  });

  it('prefers the FULL record over an exact base-name record', () => {
    expect(
      resolveBestModelKey(
        {
          base: { name: 'XGBoost_BAG_L1' },
          full: { name: 'XGBoost_BAG_L1_FULL' },
        },
        'XGBoost_BAG_L1',
      ),
    ).toBe('full');
  });

  it('ignores null FULL records when resolving a non-null alias', () => {
    expect(
      resolveBestModelKey(
        {
          XGBoost_BAG_L1_FULL: null,
          alias: { name: 'XGBoost_BAG_L1_FULL' },
        },
        'XGBoost_BAG_L1',
      ),
    ).toBe('alias');
  });

  it('matches the FULL suffix case-insensitively', () => {
    expect(
      resolveBestModelKey(
        { xgboost_bag_l1_full: { name: 'xgboost_bag_l1_full' } },
        'XGBoost_BAG_L1',
      ),
    ).toBe('xgboost_bag_l1_full');
  });

  it('does not normalize a malformed FULL suffix to the canonical record', () => {
    expect(
      resolveBestModelKey({ full: { name: 'XGBoost_BAG_L1_FULL' } }, 'XGBoost_BAG_L1FULL'),
    ).toBeUndefined();
  });

  it('prefers a unique exact model name before normalized matching', () => {
    expect(
      resolveBestModelKey(
        { model_one: { name: 'Other Model' }, generated: { name: 'Model One' } },
        'Model One',
      ),
    ).toBe('generated');
  });

  it('leaves normalized key-to-name collisions unresolved', () => {
    expect(
      resolveBestModelKey(
        { model_one: { name: 'Other Model' }, other: { name: 'Model One' } },
        'ModelOne',
      ),
    ).toBeUndefined();
  });

  it('returns undefined when best_model matches more than one model.name', () => {
    const ambiguousModels = {
      model_a: { name: 'SharedName' },
      model_b: { name: 'SharedName' },
    };

    expect(resolveBestModelKey(ambiguousModels, 'SharedName')).toBeUndefined();
  });

  it('returns undefined when best_model is missing or unmatched', () => {
    expect(resolveBestModelKey(models, undefined)).toBeUndefined();
    expect(resolveBestModelKey(models, 'UnknownModel')).toBeUndefined();
  });

  it('ignores inherited prototype keys when resolving by record key', () => {
    const inheritedModels = Object.create({ inherited_key: { name: 'InheritedModel' } });
    inheritedModels.own_key = { name: 'OwnModel' };

    expect(resolveBestModelKey(inheritedModels, 'inherited_key')).toBeUndefined();
    expect(resolveBestModelKey(inheritedModels, 'own_key')).toBe('own_key');
  });

  it('does not select a null record by key and falls back to name lookup', () => {
    const modelsWithNullKey = {
      LightGBM_BAG_L2: null,
      model_0: { name: 'LightGBM_BAG_L2' },
    };

    expect(resolveBestModelKey(modelsWithNullKey, 'LightGBM_BAG_L2')).toBe('model_0');
  });

  it('returns undefined when best_model targets only a null record', () => {
    expect(resolveBestModelKey({ LightGBM_BAG_L2: null }, 'LightGBM_BAG_L2')).toBeUndefined();
  });
});

describe('resolveModelDisplayName', () => {
  const models = {
    model_0: { name: 'LightGBM_BAG_L2' },
    LightGBM_BAG_L2: { name: 'LightGBM_BAG_L2' },
  };

  it('returns model.name when the record key differs from the display name', () => {
    expect(resolveModelDisplayName(models, 'model_0')).toBe('LightGBM_BAG_L2');
  });

  it('falls back to the key when model.name is missing', () => {
    expect(resolveModelDisplayName({ model_a: {} }, 'model_a')).toBe('model_a');
  });

  it('falls back to the key when the own record is null or undefined', () => {
    expect(resolveModelDisplayName({ model_a: null }, 'model_a')).toBe('model_a');
    expect(resolveModelDisplayName({ model_a: undefined }, 'model_a')).toBe('model_a');
  });

  it('returns undefined when modelKey is missing', () => {
    expect(resolveModelDisplayName(models, undefined)).toBeUndefined();
  });

  it('ignores inherited prototype keys and falls back to the key', () => {
    const inheritedModels = Object.create({ inherited_key: { name: 'InheritedModel' } });

    expect(resolveModelDisplayName(inheritedModels, 'inherited_key')).toBe('inherited_key');
  });
});

describe('orderModelsByLeaderboardRank', () => {
  it('keeps stable input order when metric values tie', () => {
    const keys = ['ModelA', 'ModelB'];
    const getValue = () => 0.9;

    expect(orderModelsByLeaderboardRank(keys, getValue)).toEqual(['ModelA', 'ModelB']);
    expect(orderModelsByLeaderboardRank(keys, getValue)).toEqual(['ModelA', 'ModelB']);
  });
});

describe('computeRankMap with legacy winner metadata', () => {
  const buildModel = (metricValue: number, metricName = 'accuracy') => ({
    metrics: { test_data: { [metricName]: metricValue } },
  });

  it('does not let best_model override deterministic metric order', () => {
    const models = {
      ModelA: buildModel(0.9),
      ModelB: buildModel(0.9),
    };

    expect(computeRankMap(models, 'binary')).toEqual({ ModelA: 1, ModelB: 2 });
    expect(computeRankMap(models, 'binary')).toEqual({ ModelA: 1, ModelB: 2 });
  });

  it('keeps the higher metric first when best_model disagrees', () => {
    const models = {
      ModelA: buildModel(0.95),
      ModelB: buildModel(0.9),
    };

    expect(computeRankMap(models, 'binary')).toEqual({ ModelA: 1, ModelB: 2 });
  });
});

describe('generateReconfigureName', () => {
  it('should append " - 1" to a name without a suffix', () => {
    expect(generateReconfigureName('my-run')).toBe('my-run - 1');
  });

  it('should increment an existing numeric suffix', () => {
    expect(generateReconfigureName('my-run - 1')).toBe('my-run - 2');
  });

  it('should handle multiple increments', () => {
    expect(generateReconfigureName('my-run - 99')).toBe('my-run - 100');
  });

  it('should handle a name that ends with a number but not the suffix pattern', () => {
    expect(generateReconfigureName('experiment-42')).toBe('experiment-42 - 1');
  });

  it('should handle an empty string', () => {
    expect(generateReconfigureName('')).toBe(' - 1');
  });

  it('should handle a name with spaces and a suffix', () => {
    expect(generateReconfigureName('my experiment run - 5')).toBe('my experiment run - 6');
  });

  it('should not truncate a name that fits exactly at the 250-char limit', () => {
    // " - 1" is 4 chars, so a 246-char base + " - 1" = 250 total
    const base = 'a'.repeat(246);
    const result = generateReconfigureName(base);
    expect(result).toBe(`${base} - 1`);
    expect(Array.from(result).length).toBe(250);
  });

  it('should truncate and add ellipsis when the result would exceed 250 chars', () => {
    // 248-char base + " - 1" (4 chars) = 252, exceeds 250
    const base = 'a'.repeat(248);
    const result = generateReconfigureName(base);
    // max base = 250 - 4 (" - 1") - 3 ("...") = 243
    expect(result).toBe(`${'a'.repeat(243)}... - 1`);
    expect(Array.from(result).length).toBe(250);
  });

  it('should truncate when incrementing a suffix would exceed the limit', () => {
    // Build a name that is exactly 250 chars: base(245) + " - 9" (4) + " - 1" → nope
    // Let's make: base(244) + " - 99" = 249 chars. Incrementing → base(244) + " - 100" = 250.
    const base = 'b'.repeat(244);
    const original = `${base} - 99`;
    expect(Array.from(original).length).toBe(249);
    const result = generateReconfigureName(original);
    // " - 100" is 6 chars, base(244) + " - 100" = 250 → fits
    expect(result).toBe(`${base} - 100`);
    expect(Array.from(result).length).toBe(250);
  });

  it('should truncate when incrementing from 2 to 3 digit suffix pushes past the limit', () => {
    // base(245) + " - 99" = 250 chars. Incrementing → base(245) + " - 100" = 251 → truncate
    const base = 'c'.repeat(245);
    const original = `${base} - 99`;
    expect(Array.from(original).length).toBe(250);
    const result = generateReconfigureName(original);
    // suffix " - 100" is 6 chars, max base = 250 - 6 - 3 = 241
    expect(result).toBe(`${'c'.repeat(241)}... - 100`);
    expect(Array.from(result).length).toBe(250);
  });

  it('should handle truncation with multi-byte unicode characters', () => {
    // Each emoji is 1 code point but multiple UTF-16 code units
    const base = '\u{1F600}'.repeat(248); // 248 code points of emoji
    const result = generateReconfigureName(base);
    // " - 1" is 4 chars, "..." is 3, max base = 250 - 4 - 3 = 243 code points
    expect(result).toBe(`${'\u{1F600}'.repeat(243)}... - 1`);
    expect(Array.from(result).length).toBe(250);
  });

  it('should correctly increment very large suffix numbers beyond Number.MAX_SAFE_INTEGER', () => {
    const bigNum = '9999999999999999999999999999999999';
    const expected = '10000000000000000000000000000000000';
    const result = generateReconfigureName(`run - ${bigNum}`);
    expect(result).toBe(`run - ${expected}`);
  });

  it('should truncate when a very large suffix number causes overflow', () => {
    // base(210) + " - " + 34-digit number = 247 chars, fits.
    // After increment the number grows to 35 digits → 248, still fits.
    // But with a 246-char base + " - " + 35-digit number = 284 → truncate.
    const bigNum = '9999999999999999999999999999999999'; // 34 digits
    const expected = '10000000000000000000000000000000000'; // 35 digits
    const base = 'x'.repeat(246);
    const result = generateReconfigureName(`${base} - ${bigNum}`);
    // suffix " - 10000000000000000000000000000000000" is 38 chars
    // max base = 250 - 38 - 3 = 209
    expect(result).toBe(`${'x'.repeat(209)}... - ${expected}`);
    expect(Array.from(result).length).toBe(250);
  });

  it('should cap result at 250 chars even when suffix alone is extremely long', () => {
    // Pathological case: suffix so long that "..." + suffix > 250
    const hugeNum = '1'.repeat(260); // 260-digit number
    const result = generateReconfigureName(`run - ${hugeNum}`);
    expect(Array.from(result).length).toBeLessThanOrEqual(250);
  });
});

describe('truncateLabel', () => {
  it('should return short labels unchanged', () => {
    expect(truncateLabel('Short')).toBe('Short');
  });

  it('should return labels exactly at maxChars unchanged', () => {
    expect(truncateLabel('a'.repeat(20))).toBe('a'.repeat(20));
  });

  it('should truncate labels longer than maxChars with ellipsis', () => {
    expect(truncateLabel('a'.repeat(21))).toBe(`${'a'.repeat(20)}…`);
  });

  it('should respect custom maxChars parameter', () => {
    expect(truncateLabel('Hello World', 5)).toBe('Hello…');
  });

  it('should return empty string unchanged', () => {
    expect(truncateLabel('')).toBe('');
  });
});

describe('getMetricDescription', () => {
  it('should return description for known short-form keys', () => {
    expect(getMetricDescription('RMSE')).toContain('Root mean squared error');
    expect(getMetricDescription('MAE')).toContain('Mean absolute error');
    expect(getMetricDescription('R2')).toContain('Coefficient of determination');
  });

  it('should resolve snake_case keys via formatMetricName lookup', () => {
    expect(getMetricDescription('root_mean_squared_error')).toContain('Root mean squared error');
    expect(getMetricDescription('mean_absolute_error')).toContain('Mean absolute error');
  });

  it('should return fallback for unknown metric keys', () => {
    expect(getMetricDescription('some_custom_metric')).toBe(
      'Holdout evaluation metric reported by the model.',
    );
  });
});

describe('findMetricValue', () => {
  it('should find an exact key match', () => {
    const result = findMetricValue({ RMSE: 0.5, MAE: 0.3 }, 'RMSE');
    expect(result).toEqual({ key: 'RMSE', value: 0.5 });
  });

  it('should match case-insensitively', () => {
    const result = findMetricValue({ rmse: 0.5 }, 'RMSE');
    expect(result).toEqual({ key: 'rmse', value: 0.5 });
  });

  it('should resolve snake_case alias to acronym', () => {
    const result = findMetricValue({ root_mean_squared_error: 0.42 }, 'RMSE');
    expect(result).toEqual({ key: 'root_mean_squared_error', value: 0.42 });
  });

  it('should return undefined when no match exists', () => {
    expect(findMetricValue({ RMSE: 0.5 }, 'MAPE')).toBeUndefined();
  });

  it('should return undefined for an empty metrics object', () => {
    expect(findMetricValue({}, 'RMSE')).toBeUndefined();
  });
});

describe('findTrainingTaskPrefix', () => {
  it('should match a directory starting with the pattern', () => {
    const prefixes = [
      { prefix: 'pipeline/run-id/automl-data-loader/' },
      { prefix: 'pipeline/run-id/autogluon-models-training-2/' },
      { prefix: 'pipeline/run-id/leaderboard-evaluation-2/' },
    ];
    expect(findTrainingTaskPrefix(prefixes, 'autogluon-models-training')).toBe(
      'pipeline/run-id/autogluon-models-training-2',
    );
  });

  it('should match the exact pattern name without suffix', () => {
    const prefixes = [
      { prefix: 'pipeline/run-id/autogluon-models-training/' },
      { prefix: 'pipeline/run-id/leaderboard-evaluation/' },
    ];
    expect(findTrainingTaskPrefix(prefixes, 'autogluon-models-training')).toBe(
      'pipeline/run-id/autogluon-models-training',
    );
  });

  it('should return undefined when no directory matches', () => {
    const prefixes = [
      { prefix: 'pipeline/run-id/automl-data-loader/' },
      { prefix: 'pipeline/run-id/leaderboard-evaluation/' },
    ];
    expect(findTrainingTaskPrefix(prefixes, 'autogluon-models-training')).toBeUndefined();
  });

  it('should return undefined for an empty array', () => {
    expect(findTrainingTaskPrefix([], 'autogluon-models-training')).toBeUndefined();
  });

  it('should match timeseries training pattern', () => {
    const prefixes = [{ prefix: 'ts-pipeline/run-id/autogluon-timeseries-models-training/' }];
    expect(findTrainingTaskPrefix(prefixes, 'autogluon-timeseries-models-training')).toBe(
      'ts-pipeline/run-id/autogluon-timeseries-models-training',
    );
  });

  it('should return the first match when multiple directories match', () => {
    const prefixes = [
      { prefix: 'pipeline/run-id/autogluon-models-training/' },
      { prefix: 'pipeline/run-id/autogluon-models-training-2/' },
    ];
    expect(findTrainingTaskPrefix(prefixes, 'autogluon-models-training')).toBe(
      'pipeline/run-id/autogluon-models-training',
    );
  });

  it('should reject non-numeric sibling directory names', () => {
    const prefixes = [{ prefix: 'pipeline/run-id/autogluon-models-training-backup/' }];
    expect(findTrainingTaskPrefix(prefixes, 'autogluon-models-training')).toBeUndefined();
  });
});

describe('resolveTrainingTaskPrefix', () => {
  const allowedTaskNames = ['autogluon-models-training', 'autogluon-models-training-2'];

  it.each([
    ['tabular', 'autogluon-models-training'],
    ['time-series', 'autogluon-timeseries-models-training'],
  ])(
    'should accept only the base and -2 producer task names for %s pipelines',
    (_pipelineKind, baseTaskName) => {
      const prefixFor = (taskName: string) => [{ prefix: `pipeline/run-1/${taskName}/` }];

      expect(
        resolveTrainingTaskPrefix(prefixFor(baseTaskName), [baseTaskName, `${baseTaskName}-2`]),
      ).toBe(`pipeline/run-1/${baseTaskName}`);
      expect(
        resolveTrainingTaskPrefix(prefixFor(`${baseTaskName}-2`), [
          baseTaskName,
          `${baseTaskName}-2`,
        ]),
      ).toBe(`pipeline/run-1/${baseTaskName}-2`);
      expect(
        resolveTrainingTaskPrefix(prefixFor(`${baseTaskName}-3`), [
          baseTaskName,
          `${baseTaskName}-2`,
        ]),
      ).toBeUndefined();
      expect(
        resolveTrainingTaskPrefix(prefixFor(`${baseTaskName}-backup`), [
          baseTaskName,
          `${baseTaskName}-2`,
        ]),
      ).toBeUndefined();
    },
  );

  it('should resolve the only allowed training task directory', () => {
    expect(
      resolveTrainingTaskPrefix(
        [
          { prefix: 'pipeline/run-1/automl-data-loader/' },
          { prefix: 'pipeline/run-1/autogluon-models-training-2/' },
        ],
        allowedTaskNames,
      ),
    ).toBe('pipeline/run-1/autogluon-models-training-2');
  });

  it('should return undefined when allowed task directories are ambiguous', () => {
    expect(
      resolveTrainingTaskPrefix(
        [
          { prefix: 'pipeline/run-1/autogluon-models-training/' },
          { prefix: 'pipeline/run-1/autogluon-models-training-2/' },
        ],
        allowedTaskNames,
      ),
    ).toBeUndefined();
  });

  it('should reject invalid task suffixes', () => {
    expect(
      resolveTrainingTaskPrefix(
        [{ prefix: 'pipeline/run-1/autogluon-models-training-3/' }],
        allowedTaskNames,
      ),
    ).toBeUndefined();
  });

  it('should return undefined when no allowed task directory exists', () => {
    expect(
      resolveTrainingTaskPrefix(
        [{ prefix: 'pipeline/run-1/autogluon-models-training-backup/' }],
        allowedTaskNames,
      ),
    ).toBeUndefined();
  });
});

describe('resolveUniqueTrainingTaskPrefix', () => {
  it('should resolve a single numeric task suffix', () => {
    expect(
      resolveUniqueTrainingTaskPrefix(
        [{ prefix: 'pipeline/run-1/autogluon-models-training-3/' }],
        'autogluon-models-training',
      ),
    ).toBe('pipeline/run-1/autogluon-models-training-3');
  });

  it('should reject ambiguous task suffixes', () => {
    expect(
      resolveUniqueTrainingTaskPrefix(
        [
          { prefix: 'pipeline/run-1/autogluon-models-training/' },
          { prefix: 'pipeline/run-1/autogluon-models-training-3/' },
        ],
        'autogluon-models-training',
      ),
    ).toBeUndefined();
  });
});

describe('resolveUniqueUuidPrefix', () => {
  const basePath = 'pipeline/run-1/autogluon-models-training-2';

  it('should resolve the only UUID child directory', () => {
    expect(
      resolveUniqueUuidPrefix(
        [
          { prefix: `${basePath}/11111111-1111-1111-1111-111111111111/` },
          { prefix: 'pipeline/run-1/other-task/22222222-2222-2222-2222-222222222222/' },
        ],
        basePath,
      ),
    ).toBe(`${basePath}/11111111-1111-1111-1111-111111111111`);
  });

  it('should return undefined when the UUID child directory is missing or ambiguous', () => {
    expect(resolveUniqueUuidPrefix([], basePath)).toBeUndefined();
    expect(
      resolveUniqueUuidPrefix(
        [
          { prefix: `${basePath}/11111111-1111-1111-1111-111111111111/` },
          { prefix: `${basePath}/22222222-2222-2222-2222-222222222222/` },
        ],
        basePath,
      ),
    ).toBeUndefined();
  });
});
