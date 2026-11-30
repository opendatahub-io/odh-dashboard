import { useCallback, useEffect, useState } from 'react';
import { DASHBOARD_NAMESPACE_TIMEOUT_MS, fetchBootstrapStatus } from './DashboardNamespaceContext';
import { fetchServingCapabilities, type ServingCapabilities } from './fetchServingCapabilities';

export type BootstrapState = {
  namespace: string;
  userName: string | undefined;
  capabilities: ServingCapabilities;
  /** True when serving capabilities are degraded because discovery failed (not because
   * the APIs are absent). Consumers can surface a retry notice when this is set. */
  capabilitiesDegraded: boolean;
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
    let capabilitiesDegraded = false;
    void Promise.all([
      fetchBootstrapStatus(controller.signal),
      // Degrade serving-discovery failures to capabilities-disabled rather than
      // killing the whole shell: a transient 500 from the discovery endpoint should
      // not blank the masthead/nav. Only /api/status failures are fatal.
      fetchServingCapabilities(controller.signal).catch(() => {
        capabilitiesDegraded = true;
        return { llmdServing: false, kServe: false };
      }),
    ])
      .then(([{ namespace, userName }, capabilities]) => {
        if (!cancelled) {
          setState({ namespace, userName, capabilities, capabilitiesDegraded });
        }
      })
      .catch((e: unknown) => {
        // Stop the surviving discovery requests; their results are discarded anyway.
        controller.abort();
        if (!cancelled) {
          setError(toBootstrapError(e));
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
