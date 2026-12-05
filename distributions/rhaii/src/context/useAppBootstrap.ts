import { useCallback, useEffect, useState } from 'react';
import {
  DASHBOARD_NAMESPACE_TIMEOUT_MS,
  fetchBootstrapStatus,
  type BootstrapStatus,
} from './DashboardNamespaceContext';
import { fetchServingCapabilities, type ServingDiscoveryResult } from './fetchServingCapabilities';

export type BootstrapState = BootstrapStatus &
  ServingDiscoveryResult & {
    initialDiscoveryPending: boolean;
  };

const pendingDiscovery: ServingDiscoveryResult = {
  capabilities: { kServe: false, llmdServing: false },
  unverifiedPlatforms: [],
};

export type AppBootstrap = {
  state: BootstrapState | null;
  error: Error | null;
  reload: () => void;
  retryDiscovery: () => void;
  retryingDiscovery: boolean;
};

const toBootstrapError = (error: unknown): Error => {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return new Error('The server did not respond in time.');
  }
  return error instanceof Error ? error : new Error('Bootstrap failed.');
};

/** Status unlocks the shell while serving discovery continues under the same deadline. */
export const useAppBootstrap = (): AppBootstrap => {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<BootstrapState | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [discoveryToRetry, setDiscoveryToRetry] = useState<ServingDiscoveryResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    let status: BootstrapStatus | undefined;
    let discovery = pendingDiscovery;
    let initialDiscoveryPending = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DASHBOARD_NAMESPACE_TIMEOUT_MS);

    const publish = () => {
      if (!cancelled && status) {
        setState({
          ...status,
          ...discovery,
          initialDiscoveryPending,
        });
      }
    };

    setState(null);
    setError(null);
    void Promise.all([
      fetchBootstrapStatus(controller.signal).then((result) => {
        status = result;
        publish();
      }),
      fetchServingCapabilities(controller.signal, undefined, (result) => {
        discovery = result;
        publish();
      }).then((result) => {
        discovery = result;
        initialDiscoveryPending = false;
        publish();
      }),
    ])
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

  const retryDiscovery = useCallback(() => {
    if (!state) {
      return;
    }
    const initialDiscoveryFinished = !state.initialDiscoveryPending;
    const hasUnavailablePlatform = !state.capabilities.kServe || !state.capabilities.llmdServing;
    if (initialDiscoveryFinished && hasUnavailablePlatform) {
      setDiscoveryToRetry((pending) => pending ?? state);
    }
  }, [state]);

  useEffect(() => {
    if (!discoveryToRetry) {
      return undefined;
    }
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DASHBOARD_NAMESPACE_TIMEOUT_MS);
    const publish = (discovery: ServingDiscoveryResult) => {
      if (!cancelled) {
        setState((current) => (current ? { ...current, ...discovery } : current));
      }
    };
    void fetchServingCapabilities(controller.signal, discoveryToRetry, publish)
      .then((result) => {
        if (!cancelled) {
          publish(result);
          setDiscoveryToRetry(null);
        }
      })
      .finally(() => clearTimeout(timer));

    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [discoveryToRetry]);

  return { state, error, reload, retryDiscovery, retryingDiscovery: discoveryToRetry !== null };
};
