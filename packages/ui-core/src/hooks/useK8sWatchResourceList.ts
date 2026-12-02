import React from 'react';
import {
  type K8sModelCommon,
  type K8sResourceCommon,
  type WatchK8sResource,
  useK8sWatchResource,
} from '@openshift/dynamic-plugin-sdk-utils';
import { isK8sStatus, K8sStatusError, type K8sWatchResult } from '@odh-dashboard/k8s-core';
import {
  getWatchLeaseKey,
  WatchLeaseContext,
  type K8sWatchOptions,
} from '../watch/watchLeaseRegistry';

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

const sortKeys = (value: object) =>
  Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => a.localeCompare(b)));

/**
 * Watches a Kubernetes resource list and normalizes Kubernetes status responses to errors.
 * Reuses watches across remounts when a SharedWatchProvider retains them.
 *
 * @param initResource - Resource watch configuration, or `null` to disable the watch.
 * @param initModel - Optional Kubernetes model used by the SDK watch.
 * @param options - Optional WebSocket and request options passed to the SDK watch.
 * @returns Watched list data (empty before data arrives), its loaded state, and any load error.
 */
const useK8sWatchResourceList = <T extends K8sResourceCommon[]>(
  initResource: WatchK8sResource | null,
  initModel?: K8sModelCommon,
  options?: K8sWatchOptions,
): K8sWatchResult<T> => {
  const registry = React.useContext(WatchLeaseContext);
  const retentionStatus = React.useSyncExternalStore(
    React.useCallback(
      (listener: () => void) => registry?.subscribe(listener) ?? (() => undefined),
      [registry],
    ),
    React.useCallback(() => registry?.getRetentionStatus() ?? 'disabled', [registry]),
  );
  // The SDK shares a watch ID across transport options and metadata modes.
  const requiresUnretainedWatch =
    initResource != null && (options !== undefined || initResource.partialMetadata === true);
  React.useLayoutEffect(() => {
    // Disable retention before sibling consumers can acquire leases in their effects.
    if (requiresUnretainedWatch) {
      registry?.stopRetaining();
    }
  }, [registry, requiresUnretainedWatch]);

  const resource = React.useMemo(() => {
    const selector = initResource?.selector;
    if (!registry || !initResource || !selector) {
      return initResource;
    }
    // Selector key order affects the SDK watch ID.
    return {
      ...initResource,
      selector: sortKeys({
        ...selector,
        ...(selector.matchLabels && { matchLabels: sortKeys(selector.matchLabels) }),
        ...(selector.matchExpressions && {
          matchExpressions: selector.matchExpressions.map(({ key, operator, value, values }) => ({
            key,
            operator,
            value,
            values,
          })),
        }),
      }),
    };
  }, [registry, initResource]);
  const leaseKey = React.useMemo(
    () =>
      retentionStatus === 'enabled' && !requiresUnretainedWatch && resource != null
        ? getWatchLeaseKey(resource, initModel)
        : undefined,
    [retentionStatus, requiresUnretainedWatch, resource, initModel],
  );
  const [committedLeaseKey, setCommittedLeaseKey] = React.useState<string>();
  // Give a sibling's layout effect a chance to request a handoff before joining a retained watch.
  const waitingForHandoff =
    (requiresUnretainedWatch || retentionStatus === 'draining' || leaseKey !== committedLeaseKey) &&
    resource != null &&
    registry?.hasMatchingWatch({ resource, model: initModel }) === true;
  const [data, loaded, error] = useK8sWatchResourceListRaw<T>(
    waitingForHandoff ? null : resource,
    initModel,
    options,
  );

  React.useEffect(() => {
    setCommittedLeaseKey(leaseKey);
    if (!registry || !leaseKey || resource == null) {
      return undefined;
    }
    registry.acquire(leaseKey, { resource, model: initModel });
    return () => registry.release(leaseKey);
  }, [registry, leaseKey, resource, initModel]);

  return [data, !waitingForHandoff && loaded, error];
};

export { useK8sWatchResourceListRaw };
export type { K8sWatchOptions };
export default useK8sWatchResourceList;
