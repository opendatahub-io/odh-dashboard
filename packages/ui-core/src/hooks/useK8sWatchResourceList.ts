import React from 'react';
import {
  type K8sModelCommon,
  type K8sResourceCommon,
  type WatchK8sResource,
  useK8sModel,
  useK8sWatchResource,
} from '@openshift/dynamic-plugin-sdk-utils';
import { isK8sStatus, K8sStatusError, type K8sWatchResult } from '@odh-dashboard/k8s-core';
import { useDeepCompareMemoize } from './useDeepCompareMemoize';
import {
  getWatchLeaseKey,
  supportsWatch,
  WatchLeaseContext,
  WatchRetentionStatusValue,
  type K8sWatchOptions,
  type WatchLeaseRequest,
} from '../watch/watchLeaseRegistry';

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

// The SDK can return undefined while discovery is pending or when no model matches.
const useOptionalK8sModel: (
  reference: Parameters<typeof useK8sModel>[0],
) => [K8sModelCommon | undefined, boolean] = useK8sModel;

const useWatchHandoffEffect =
  typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect;

const useK8sWatchResourceListRaw = <T extends K8sResourceCommon[]>(
  initResource: WatchK8sResource | null,
  initModel?: K8sModelCommon,
  options?: K8sWatchOptions,
): K8sWatchResult<T> => {
  const initListResource = React.useMemo(
    () => (initResource != null ? { ...initResource, isList: true } : null),
    [initResource],
  );

  const [data, loaded, error] = useK8sWatchResource<T>(initListResource, initModel, options);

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
  return [React.useMemo(() => data ?? [], [data]), loaded, loadError];
};

const useK8sWatchResourceListWithRetention = <T extends K8sResourceCommon[]>(
  resource: WatchK8sResource | null,
  initModel?: K8sModelCommon,
  options?: K8sWatchOptions,
): K8sWatchResult<T> => {
  const registry = React.useContext(WatchLeaseContext);
  const retentionStatus = React.useSyncExternalStore(
    React.useCallback(
      (listener: () => void) => registry?.subscribe(listener) ?? (() => undefined),
      [registry],
    ),
    React.useCallback(
      () => registry?.getRetentionStatus() ?? WatchRetentionStatusValue.Disabled,
      [registry],
    ),
    () => WatchRetentionStatusValue.Disabled,
  );
  const modelReference =
    registry && !initModel ? resource?.groupVersionKind || resource?.kind : undefined;
  const [discoveredModel] = useOptionalK8sModel(modelReference ?? '');
  const resolvedModel = initModel ?? discoveredModel;
  // The SDK watch ID omits transport options, metadata mode, and the model's plural and verbs.
  const request = resource == null ? undefined : { resource, model: resolvedModel };
  const hasWatchRequest = request !== undefined;
  const hasExplicitTransportOptions = options !== undefined;
  const requestsPartialMetadata = resource?.partialMetadata === true;
  const hasResolvedModel = resolvedModel !== undefined;
  const conflictsWithResolvedModel = ({ model: retainedModel }: WatchLeaseRequest): boolean => {
    if (!hasResolvedModel || retainedModel === undefined) {
      return false;
    }

    const hasDifferentPlural = retainedModel.plural !== resolvedModel.plural;
    const hasDifferentWatchSupport = supportsWatch(retainedModel) !== supportsWatch(resolvedModel);
    return hasDifferentPlural || hasDifferentWatchSupport;
  };
  const hasConflictingWatchModel =
    hasWatchRequest &&
    hasResolvedModel &&
    registry?.hasMatchingWatch(request, conflictsWithResolvedModel) === true;
  const requiresUnretainedWatch =
    hasWatchRequest &&
    (hasExplicitTransportOptions || requestsPartialMetadata || hasConflictingWatchModel);
  useWatchHandoffEffect(() => {
    // Disable retention before sibling consumers can acquire leases in their effects.
    if (requiresUnretainedWatch) {
      registry?.stopRetaining();
    }
  }, [registry, requiresUnretainedWatch]);

  const requestKey = React.useMemo(
    () => (registry && resource != null ? getWatchLeaseKey(resource, resolvedModel) : undefined),
    [registry, resource, resolvedModel],
  );
  const leaseKey =
    retentionStatus === WatchRetentionStatusValue.Enabled &&
    resolvedModel &&
    !requiresUnretainedWatch
      ? requestKey
      : undefined;
  const [committedLeaseKey, setCommittedLeaseKey] = React.useState<string>();
  const subscribed = React.useRef<{ key: string; options?: K8sWatchOptions }>();
  const alreadySubscribed =
    subscribed.current !== undefined &&
    subscribed.current.key === requestKey &&
    subscribed.current.options === options;
  // Give a sibling's layout effect a chance to request a handoff before joining a retained watch.
  const waitingForHandoff =
    !alreadySubscribed &&
    (requiresUnretainedWatch ||
      retentionStatus === WatchRetentionStatusValue.Draining ||
      leaseKey !== committedLeaseKey) &&
    request !== undefined &&
    registry?.hasMatchingWatch(request) === true;
  const [data, loaded, error] = useK8sWatchResourceListRaw<T>(
    waitingForHandoff ? null : resource,
    initModel,
    options,
  );

  React.useEffect(() => {
    subscribed.current =
      !waitingForHandoff && requestKey ? { key: requestKey, options } : undefined;
  }, [waitingForHandoff, requestKey, options]);

  React.useEffect(() => {
    setCommittedLeaseKey(leaseKey);
    if (!registry || !leaseKey || resource == null) {
      return undefined;
    }
    registry.acquire(leaseKey, { resource, model: resolvedModel });
    return () => registry.release(leaseKey);
  }, [registry, leaseKey, resource, resolvedModel]);

  return [data, !waitingForHandoff && loaded, error];
};

/**
 * Watches a Kubernetes resource list using the host adapter when it supports the request.
 * SDK watches normalize Kubernetes status responses and can be retained by SharedWatchProvider.
 *
 * @param resource - Resource watch configuration, or `null` to disable the watch.
 * @param initModel - Optional Kubernetes model used by the watch.
 * @param options - An abort signal is supported by either transport. Other options use the SDK.
 * @returns Watched list data (empty before data arrives), its loaded state, and any load error.
 */
function useK8sWatchResourceList<T extends K8sResourceCommon[]>(
  resource: WatchK8sResource | null,
  initModel?: K8sModelCommon,
  options?: K8sWatchOptions,
): K8sWatchResult<T>;
function useK8sWatchResourceList(
  resource: WatchK8sResource | null,
  initModel?: K8sModelCommon,
  options?: K8sWatchOptions,
): K8sWatchResult<K8sResourceCommon[]> {
  const adapter = React.useContext(K8sListWatchContext);
  // The host adapter supports cancellation. Keep other request options on the SDK transport.
  const hasUnsupportedHostOptions =
    options && Object.keys(options).some((option) => option !== 'signal');
  const hostWatch =
    adapter &&
    resource &&
    initModel &&
    !hasUnsupportedHostOptions &&
    adapter.supports(initModel, resource)
      ? adapter
      : undefined;
  const target = useDeepCompareMemoize({ resource, model: initModel });
  const signal = options?.signal;
  const request = React.useMemo(() => ({ target, hostWatch, signal }), [target, hostWatch, signal]);
  const [hostState, setHostState] = React.useState<{
    request: typeof request;
    result: K8sWatchResult<K8sResourceCommon[]>;
  }>();

  React.useEffect(() => {
    const {
      target: { resource: watchResource, model },
      hostWatch: transport,
      signal: parent,
    } = request;
    if (!transport || !watchResource || !model || parent?.aborted) {
      return undefined;
    }
    const controller = new AbortController();
    const abort = () => controller.abort(parent?.reason);
    parent?.addEventListener('abort', abort, { once: true });
    void transport.watch(model, watchResource, controller.signal, (result) => {
      if (!controller.signal.aborted) {
        setHostState({ request, result });
      }
    });
    return () => {
      parent?.removeEventListener('abort', abort);
      controller.abort();
    };
  }, [request]);

  // Host watches do not participate in the SDK lease registry.
  const sdkResult = useK8sWatchResourceListWithRetention(
    hostWatch ? null : resource,
    initModel,
    options,
  );
  if (hostWatch) {
    return hostState?.request === request ? hostState.result : [empty, false, undefined];
  }
  return sdkResult;
}

export { useK8sWatchResourceListRaw };
export type { K8sWatchOptions };
export default useK8sWatchResourceList;
