import * as React from 'react';
import { fetchGlobalProjectDiscovery } from '~/app/api/dataRegistry';
import type { GlobalProjectDiscovery } from '~/app/api/dataRegistry';

const DISCOVERY_REFRESH_INTERVAL_MS = 30_000;

type GlobalProjectDiscoveryState = [
  GlobalProjectDiscovery | undefined,
  boolean,
  Error | undefined,
  () => Promise<void>,
];

const GlobalProjectDiscoveryContext = React.createContext<GlobalProjectDiscoveryState | undefined>(
  undefined,
);

const useGlobalProjectDiscoveryState = (enabled: boolean): GlobalProjectDiscoveryState => {
  const [discovery, setDiscovery] = React.useState<GlobalProjectDiscovery>();
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<Error>();
  const activeRequest = React.useRef(0);
  const discoveryRef = React.useRef<GlobalProjectDiscovery>();
  const pendingRequest = React.useRef<Promise<void>>();

  const refresh = React.useCallback((): Promise<void> => {
    if (pendingRequest.current) {
      return pendingRequest.current;
    }
    const requestId = activeRequest.current + 1;
    activeRequest.current = requestId;
    if (!discoveryRef.current) {
      setLoaded(false);
    }
    const request = (async () => {
      try {
        const result = await fetchGlobalProjectDiscovery();
        if (activeRequest.current === requestId) {
          discoveryRef.current = result;
          setDiscovery(result);
          setError(undefined);
        }
      } catch (reason) {
        if (activeRequest.current === requestId) {
          setError(
            reason instanceof Error ? reason : new Error('Unable to discover global assets.'),
          );
        }
      } finally {
        if (activeRequest.current === requestId) {
          setLoaded(true);
        }
        if (activeRequest.current === requestId) {
          pendingRequest.current = undefined;
        }
      }
    })();
    pendingRequest.current = request;
    return request;
  }, []);

  React.useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    void refresh();
    const intervalId = window.setInterval(() => void refresh(), DISCOVERY_REFRESH_INTERVAL_MS);
    const handleFocus = () => void refresh();
    window.addEventListener('focus', handleFocus);
    return () => {
      activeRequest.current += 1;
      pendingRequest.current = undefined;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleFocus);
    };
  }, [enabled, refresh]);

  return [discovery, loaded, error, refresh];
};

export const GlobalProjectDiscoveryProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const state = useGlobalProjectDiscoveryState(true);
  return React.createElement(GlobalProjectDiscoveryContext.Provider, { value: state }, children);
};

export const useGlobalProjectDiscovery = (): GlobalProjectDiscoveryState => {
  const sharedState = React.useContext(GlobalProjectDiscoveryContext);
  const localState = useGlobalProjectDiscoveryState(!sharedState);
  return sharedState ?? localState;
};
