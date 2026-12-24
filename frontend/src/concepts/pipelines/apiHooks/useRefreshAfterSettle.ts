import * as React from 'react';
import { POLL_INTERVAL } from '#~/utilities/const';

/**
 * Schedule the next refresh after the current request settles.
 * useFetch's refreshRate aborts the in-flight call, which drops a multi-page walk
 * that is still running when the interval elapses.
 *
 * The returned refresh clears that timer first, so a manual retry is not aborted
 * by a poll that was already scheduled. When polling turns off, one last refresh
 * records the finished run. Opening an already finished run does not add that call.
 */
const useRefreshAfterSettle = <Type>(
  refresh: () => Promise<Type | undefined>,
  enabled: boolean,
  settled: boolean,
  watch: unknown,
): (() => Promise<Type | undefined>) => {
  const refreshRef = React.useRef(refresh);
  refreshRef.current = refresh;
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const enabledRef = React.useRef(enabled);

  const clearTimer = React.useCallback(() => {
    if (timerRef.current !== undefined) {
      clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
  }, []);

  React.useEffect(() => {
    if (enabledRef.current && !enabled) {
      void refreshRef.current();
    }
    enabledRef.current = enabled;
  }, [enabled]);

  React.useEffect(() => {
    if (!enabled || !settled) {
      return undefined;
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = undefined;
      void refreshRef.current();
    }, POLL_INTERVAL);
    return () => {
      if (timerRef.current !== undefined) {
        clearTimeout(timerRef.current);
        timerRef.current = undefined;
      }
    };
  }, [enabled, settled, watch]);

  return React.useCallback(() => {
    clearTimer();
    return refreshRef.current();
  }, [clearTimer]);
};

export default useRefreshAfterSettle;
