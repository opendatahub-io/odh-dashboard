import { useCallback, useEffect, useState } from 'react';
import { DASHBOARD_NAMESPACE_TIMEOUT_MS, fetchBootstrapStatus } from './DashboardNamespaceContext';
import { fetchServingCapabilities, type ServingDiscoveryResult } from './fetchServingCapabilities';

export type BootstrapState = ServingDiscoveryResult & {
  namespace: string;
  userName: string | undefined;
};

export type AppBootstrap = {
  state: BootstrapState | null;
  error: Error | null;
  reload: () => void;
};

const toBootstrapError = (error: unknown): Error => {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return new Error('The server did not respond in time.');
  }
  return error instanceof Error ? error : new Error('Bootstrap failed.');
};

/** The status and capability fetches share one timeout and abort signal. */
export const useAppBootstrap = (): AppBootstrap => {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<BootstrapState | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DASHBOARD_NAMESPACE_TIMEOUT_MS);

    setState(null);
    setError(null);
    void Promise.all([
      fetchBootstrapStatus(controller.signal),
      fetchServingCapabilities(controller.signal),
    ])
      .then(([status, discovery]) => {
        if (!cancelled) {
          setState({ ...status, ...discovery });
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(toBootstrapError(cause));
        }
      })
      .finally(() => {
        clearTimeout(timer);
        controller.abort();
      });

    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [attempt]);

  const reload = useCallback(() => setAttempt((a) => a + 1), []);

  return { state, error, reload };
};
