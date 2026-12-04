import * as React from 'react';
import { POLL_INTERVAL } from '#~/utilities/const';

/**
 * Schedule the next refresh after the current request settles.
 * useFetch's refreshRate aborts the in-flight call, which drops a multi-page walk
 * that is still running when the interval elapses.
 */
const useRefreshAfterSettle = (
  refresh: () => void,
  enabled: boolean,
  settled: boolean,
  watch: unknown,
): void => {
  const refreshRef = React.useRef(refresh);
  refreshRef.current = refresh;

  React.useEffect(() => {
    if (!enabled || !settled) {
      return undefined;
    }
    const timer = setTimeout(() => {
      refreshRef.current();
    }, POLL_INTERVAL);
    return () => clearTimeout(timer);
  }, [enabled, settled, watch]);
};

export default useRefreshAfterSettle;
