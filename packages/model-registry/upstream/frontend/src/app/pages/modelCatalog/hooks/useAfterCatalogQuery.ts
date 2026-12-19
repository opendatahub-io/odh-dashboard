import React from 'react';

/** Wait for a real loading cycle, then run `onReady` after the catalog query settles. */
export const useAfterCatalogQuery = (
  pending: unknown,
  loaded: boolean,
  loadError: Error | undefined,
  onReady: () => void,
  onSkip: () => void,
  deps: React.DependencyList,
  /** When bumped while pending+loaded, settle without waiting for a loading cycle. */
  settleWithoutLoadingKey = 0,
): void => {
  const hasSeenLoadingRef = React.useRef(false);
  const lastSettleKeyRef = React.useRef(0);

  React.useEffect(() => {
    if (!pending) {
      hasSeenLoadingRef.current = false;
      return;
    }
    if (!loaded) {
      hasSeenLoadingRef.current = true;
      return;
    }
    if (settleWithoutLoadingKey !== 0 && settleWithoutLoadingKey !== lastSettleKeyRef.current) {
      hasSeenLoadingRef.current = true;
      lastSettleKeyRef.current = settleWithoutLoadingKey;
    }
  }, [pending, loaded, settleWithoutLoadingKey]);

  React.useEffect(() => {
    if (!pending || !hasSeenLoadingRef.current) {
      return;
    }
    if (loadError) {
      onSkip();
      return;
    }
    if (!loaded) {
      return;
    }

    // Defer so useCatalogModelsBySources can sync size before we read it.
    const timeoutId = window.setTimeout(onReady, 0);
    return () => window.clearTimeout(timeoutId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onReady/onSkip close over caller deps
  }, [pending, loaded, loadError, settleWithoutLoadingKey, ...deps]);
};
