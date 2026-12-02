import React from 'react';
import {
  type K8sModelCommon,
  type K8sResourceCommon,
  type WatchK8sResource,
  type WebSocketOptions,
  useK8sWatchResource,
} from '@openshift/dynamic-plugin-sdk-utils';
import { isK8sStatus, K8sStatusError, type K8sWatchResult } from '@odh-dashboard/k8s-core';
import { useDeepCompareMemoize } from './useDeepCompareMemoize';

export type K8sListWatchAdapter = {
  supports: (model: K8sModelCommon, resource: WatchK8sResource) => boolean;
  watch: (
    model: K8sModelCommon,
    resource: WatchK8sResource,
    signal: AbortSignal,
    onChange: (result: K8sWatchResult<K8sResourceCommon[]>) => void,
  ) => Promise<void>;
  generation?: number;
};

export const K8sListWatchContext = React.createContext<K8sListWatchAdapter | undefined>(undefined);
const empty: K8sResourceCommon[] = [];
type WatchOptions = Partial<
  WebSocketOptions & RequestInit & { wsPrefix?: string; pathPrefix?: string }
>;

/**
 * Watches a Kubernetes resource list while normalizing list and error semantics for consumers.
 * The hook always sets `isList: true`, preserves native errors, converts Kubernetes status
 * responses to `K8sStatusError`, and returns a memoized empty list while the SDK has no data.
 *
 * @param initResource - Resource watch configuration, or `null` to disable the watch.
 * @param initModel - Optional Kubernetes model used by the SDK watch.
 * @param options - Optional WebSocket and request options passed to the SDK watch.
 * @returns Watched list data, its loaded state, and any normalized load error.
 */
function useK8sWatchResourceList<T extends K8sResourceCommon[]>(
  initResource: WatchK8sResource | null,
  initModel?: K8sModelCommon,
  options?: WatchOptions,
): K8sWatchResult<T>;
function useK8sWatchResourceList(
  initResource: WatchK8sResource | null,
  initModel?: K8sModelCommon,
  options?: WatchOptions,
): K8sWatchResult<K8sResourceCommon[]> {
  const adapter = React.useContext(K8sListWatchContext);
  const hostWatch =
    adapter && initResource && initModel && adapter.supports(initModel, initResource)
      ? adapter
      : undefined;
  const target = useDeepCompareMemoize({ resource: initResource, model: initModel });
  const signal = options?.signal;
  const request = React.useMemo(() => ({ target, hostWatch, signal }), [target, hostWatch, signal]);
  const [hostState, setHostState] = React.useState<{
    request: typeof request;
    result: K8sWatchResult<K8sResourceCommon[]>;
  }>();

  React.useEffect(() => {
    const {
      target: { resource, model },
      hostWatch: transport,
      signal: parent,
    } = request;
    if (!transport || !resource || !model || parent?.aborted) {
      return undefined;
    }
    const controller = new AbortController();
    const abort = () => controller.abort(parent?.reason);
    parent?.addEventListener('abort', abort, { once: true });
    void transport.watch(model, resource, controller.signal, (result) => {
      setHostState({ request, result });
    });
    return () => {
      parent?.removeEventListener('abort', abort);
      controller.abort();
    };
  }, [request]);

  const initListResource = React.useMemo(
    () => (initResource != null && !hostWatch ? { ...initResource, isList: true } : null),
    [initResource, hostWatch],
  );

  const [data, loaded, error] = useK8sWatchResource<K8sResourceCommon[]>(
    initListResource,
    initModel,
    options,
  );

  const loadError = React.useMemo(() => {
    if (error instanceof Error) {
      return error;
    }

    if (!error) {
      return undefined;
    }

    if (isK8sStatus(error)) {
      return new K8sStatusError(error);
    }

    return new Error('Unknown error occured');
  }, [error]);

  // disable as data can be `undefined` by the type in the SDK is incorrect
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  const sdkData = React.useMemo(() => data ?? [], [data]);
  if (hostWatch) {
    return hostState?.request === request ? hostState.result : [empty, false, undefined];
  }
  return [sdkData, loaded, loadError];
}

export default useK8sWatchResourceList;
