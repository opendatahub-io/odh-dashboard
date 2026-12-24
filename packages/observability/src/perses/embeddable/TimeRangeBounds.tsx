import * as React from 'react';
import type { DurationString, TimeRangeValue } from '@perses-dev/core';
import { TimeRangeContext, useTimeRangeContext, type TimeRange } from '@perses-dev/plugin-system';
import { normalizeTimeRange } from '../../utils/timeRangeBounds';

type TimeRangeBoundsProps = {
  /** Longest absolute span allowed; omit for no span limit. */
  maxAbsoluteRange?: DurationString;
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
const TimeRangeBounds: React.FC<TimeRangeBoundsProps> = ({ maxAbsoluteRange, children }) => {
  const timeRangeContext = useTimeRangeContext();

  const handleSetTimeRange = React.useCallback(
    (requested: TimeRangeValue) => {
      const result = normalizeTimeRange(requested, { maxAbsoluteRange });
      timeRangeContext.setTimeRange(result.value);
    },
    [maxAbsoluteRange, timeRangeContext],
  );

  const value: TimeRange = React.useMemo(
    () => ({ ...timeRangeContext, setTimeRange: handleSetTimeRange }),
    [handleSetTimeRange, timeRangeContext],
  );

  return <TimeRangeContext.Provider value={value}>{children}</TimeRangeContext.Provider>;
};

export default TimeRangeBounds;
