import {
  type DurationString,
  type TimeRangeValue,
  isRelativeTimeRange,
  parseDurationString,
} from '@perses-dev/core';

const ONE_SECOND_IN_MS = 1000;
const ONE_MINUTE_IN_MS = 60 * ONE_SECOND_IN_MS;
const ONE_HOUR_IN_MS = 60 * ONE_MINUTE_IN_MS;
const ONE_DAY_IN_MS = 24 * ONE_HOUR_IN_MS;
// Matches @perses-dev/spec, which treats a year as 365 days.
const ONE_YEAR_IN_MS = 365 * ONE_DAY_IN_MS;

/**
 * Longest absolute span the MaaS usage dashboards can query. Their panels read
 * Loki through the maas-api tenancy proxy, and Loki rejects read ranges longer
 * than `limits_config.max_query_length`, which defaults to 30d1h. The bound
 * leaves an hour of headroom for clock skew between the browser and the server.
 */
export const LOKI_MAX_QUERY_RANGE: DurationString = '30d';

export type TimeRangeBounds = {
  /**
   * Longest absolute span a dashboard may request. Omit for no span limit, which
   * is the right default for Prometheus/Thanos-backed dashboards: they accept
   * long lookbacks, and clamping them would silently drop user selections.
   */
  maxAbsoluteRange?: DurationString;
};

export type TimeRangeNormalization =
  | { outcome: 'unchanged'; value: TimeRangeValue }
  | { outcome: 'adjusted'; value: TimeRangeValue };

/** Converts a Perses duration string (`1h30m`, `30d`, ...) to milliseconds. */
export const durationStringToMs = (duration: DurationString): number => {
  const parsed = parseDurationString(duration);
  return (
    (parsed.years ?? 0) * ONE_YEAR_IN_MS +
    (parsed.weeks ?? 0) * 7 * ONE_DAY_IN_MS +
    (parsed.days ?? 0) * ONE_DAY_IN_MS +
    (parsed.hours ?? 0) * ONE_HOUR_IN_MS +
    (parsed.minutes ?? 0) * ONE_MINUTE_IN_MS +
    (parsed.seconds ?? 0) * ONE_SECOND_IN_MS
  );
};

/**
 * Shortens an absolute range that exceeds the configured maximum, keeping the
 * requested end so the most recent data stays visible. Relative ranges come
 * from a fixed preset list and are returned untouched.
 */
export const normalizeTimeRange = (
  value: TimeRangeValue,
  { maxAbsoluteRange }: TimeRangeBounds = {},
): TimeRangeNormalization => {
  if (isRelativeTimeRange(value) || !maxAbsoluteRange) {
    return { outcome: 'unchanged', value };
  }

  const { start, end } = value;
  const maxSpanMs = durationStringToMs(maxAbsoluteRange);
  const spanMs = end.getTime() - start.getTime();
  if (!(spanMs > maxSpanMs)) {
    return { outcome: 'unchanged', value };
  }

  return {
    outcome: 'adjusted',
    value: { start: new Date(end.getTime() - maxSpanMs), end },
  };
};
