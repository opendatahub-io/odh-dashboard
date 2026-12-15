import { useCallback, useEffect, useState } from 'react';
import { fetchBootstrapStatus, type BootstrapStatus } from './fetchBootstrapStatus';

export const DASHBOARD_NAMESPACE_TIMEOUT_MS = 30_000;

export type AppBootstrap = {
  state: BootstrapStatus | null;
  error: Error | null;
  reload: () => void;
};

const toBootstrapError = (error: unknown): Error => {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return new Error('The server did not respond in time.');
  }
  return error instanceof Error ? error : new Error('Bootstrap failed.');
};

export const useAppBootstrap = (): AppBootstrap => {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<BootstrapStatus | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DASHBOARD_NAMESPACE_TIMEOUT_MS);

    setState(null);
    setError(null);
    void fetchBootstrapStatus(controller.signal)
      .then((status) => {
        if (!cancelled) {
          setState(status);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(toBootstrapError(cause));
        }
      })
      .finally(() => clearTimeout(timer));

    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [attempt]);

  const reload = useCallback(() => setAttempt((a) => a + 1), []);

  return { state, error, reload };
};
