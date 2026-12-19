import * as React from 'react';
import type { DurationString, TimeRangeValue } from '@perses-dev/core';
import { TimeRangeContext, useTimeRangeContext, type TimeRange } from '@perses-dev/plugin-system';
import {
  normalizeTimeRange,
  type TimeRangeAdjustmentReason,
  type TimeRangeRejectionReason,
} from '../../utils/timeRangeBounds';

export type TimeRangeBoundsProps = {
  /** Longest absolute span allowed; omit for no span limit. */
  maxAbsoluteRange?: DurationString;
  /** Clamp an absolute end in the future back to now. */
  clampFutureEnd?: boolean;
  /**
   * Called when a range had to be shortened before it reached Perses, so the
   * host can tell the user why the charts show a different window.
   */
  onTimeRangeAdjusted?: (
    requested: TimeRangeValue,
    adjusted: TimeRangeValue,
    reason: TimeRangeAdjustmentReason,
  ) => void;
  /** Called when a range could not be queried at all and was ignored. */
  onTimeRangeRejected?: (requested: TimeRangeValue, reason: TimeRangeRejectionReason) => void;
  children: React.ReactNode;
};

/**
 * Re-provides the Perses time-range context with a guarded `setTimeRange`.
 *
 * Perses keeps the range that panels actually query (`absoluteTimeRange`) in
 * provider state and mirrors whatever `setTimeRange` receives, so a range that
 * a datasource cannot answer turns every panel on the page into an error alert
 * and stays that way until the provider remounts. Guarding the setter is the
 * only place we can stop such a range from becoming the queried range.
 *
 * Must be rendered inside a Perses `TimeRangeProvider`.
 */
export const TimeRangeBounds: React.FC<TimeRangeBoundsProps> = ({
  maxAbsoluteRange,
  clampFutureEnd = false,
  onTimeRangeAdjusted,
  onTimeRangeRejected,
  children,
}) => {
  const timeRangeContext = useTimeRangeContext();

  const handleSetTimeRange = React.useCallback(
    (requested: TimeRangeValue) => {
      const result = normalizeTimeRange(requested, { maxAbsoluteRange, clampFutureEnd });

      if (result.outcome === 'rejected') {
        onTimeRangeRejected?.(requested, result.reason);
        return;
      }

      if (result.outcome === 'adjusted') {
        onTimeRangeAdjusted?.(requested, result.value, result.reason);
      }

      timeRangeContext.setTimeRange(result.value);
    },
    [clampFutureEnd, maxAbsoluteRange, onTimeRangeAdjusted, onTimeRangeRejected, timeRangeContext],
  );

  const value: TimeRange = React.useMemo(
    () => ({ ...timeRangeContext, setTimeRange: handleSetTimeRange }),
    [handleSetTimeRange, timeRangeContext],
  );

  return <TimeRangeContext.Provider value={value}>{children}</TimeRangeContext.Provider>;
};

export default TimeRangeBounds;
