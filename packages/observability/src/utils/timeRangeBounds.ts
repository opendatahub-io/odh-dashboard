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

export type TimeRangeAdjustmentReason = 'too-long' | 'end-in-future';
export type TimeRangeRejectionReason = 'invalid-range';

export type TimeRangeNormalization =
  | { outcome: 'unchanged'; value: TimeRangeValue }
  | { outcome: 'adjusted'; value: TimeRangeValue; reason: TimeRangeAdjustmentReason }
  | { outcome: 'rejected'; reason: TimeRangeRejectionReason };

export type TimeRangeBounds = {
  /**
   * Longest absolute span a dashboard may request. Omit for no span limit, which
   * is the right default for Prometheus/Thanos-backed dashboards: they accept
   * long lookbacks, and clamping them would silently drop user selections.
   */
  maxAbsoluteRange?: DurationString;
  /** Clamp an absolute end that lies in the future back to now. */
  clampFutureEnd?: boolean;
  /** Injectable clock for tests. */
  now?: Date;
};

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

const isUsableDate = (value: Date | null | undefined): value is Date =>
  value instanceof Date && !Number.isNaN(value.getTime());

/**
 * Makes a time range safe to hand to Perses.
 *
 * A range that cannot be queried (unparsable URL params, `end` before `start`)
 * turns every panel on the page into an error alert, and the dashboard only
 * recovers once the whole provider remounts. Rejecting such a range here lets
 * the caller fall back to the dashboard default instead, so a bad range can
 * never leave the page in a state that needs a reload.
 *
 * Relative durations are returned untouched: they are anchored to "now" and come
 * from a fixed preset list.
 */
export const normalizeTimeRange = (
  value: TimeRangeValue,
  { maxAbsoluteRange, clampFutureEnd = false, now = new Date() }: TimeRangeBounds = {},
): TimeRangeNormalization => {
  if (isRelativeTimeRange(value)) {
    return { outcome: 'unchanged', value };
  }

  const { start, end } = value;
  if (!isUsableDate(start) || !isUsableDate(end) || end.getTime() <= start.getTime()) {
    return { outcome: 'rejected', reason: 'invalid-range' };
  }

  let adjustedStart = start;
  let adjustedEnd = end;
  let reason: TimeRangeAdjustmentReason | undefined;

  if (clampFutureEnd && end.getTime() > now.getTime()) {
    adjustedEnd = now;
    reason = 'end-in-future';
  }

  if (maxAbsoluteRange) {
    const maxSpanMs = durationStringToMs(maxAbsoluteRange);
    const spanMs = adjustedEnd.getTime() - adjustedStart.getTime();
    if (spanMs > maxSpanMs) {
      // Keep the end the user asked for and move the start forward, so the most
      // recent data stays visible.
      adjustedStart = new Date(adjustedEnd.getTime() - maxSpanMs);
      reason = 'too-long';
    }
  }

  // Clamping can invalidate a range that was valid on input (for example a
  // wholly future range whose end is pulled back to now). Never hand Perses an
  // empty or inverted range after having promised to guard it.
  if (adjustedEnd.getTime() <= adjustedStart.getTime()) {
    return { outcome: 'rejected', reason: 'invalid-range' };
  }

  if (!reason) {
    return { outcome: 'unchanged', value };
  }

  return {
    outcome: 'adjusted',
    value: { start: adjustedStart, end: adjustedEnd },
    reason,
  };
};
