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
 * Consumer-facing variant of {@link useK8sWatchResourceListRaw}. When a
 * `SharedWatchProvider` is mounted, each watch also acquires a lease so the underlying
 * WebSocket survives this consumer's unmount/remount (navigation transitions); the
 * provider's entry components hold the actual reference. Without the provider the hook
 * behaves exactly like the raw SDK watch.
 */
const useK8sWatchResourceList = <T extends K8sResourceCommon[]>(
  initResource: WatchK8sResource | null,
  initModel?: K8sModelCommon,
  options?: K8sWatchOptions,
): K8sWatchResult<T> => {
  const registry = React.useContext(WatchLeaseContext);
  const resource = React.useMemo(() => {
    const selector = initResource?.selector;
    if (!registry || !initResource || !selector) {
      return initResource;
    }
    // The SDK serializes the selector for its watch ID before encoding it for the wire.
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
  const result = useK8sWatchResourceListRaw<T>(resource, initModel, options);

  // Content-based key: remounts of the same watch produce the same key regardless of
  // object identity (inline resource/options objects churn identity per render).
  const leaseKey = React.useMemo(
    () =>
      registry && resource != null ? getWatchLeaseKey(resource, initModel, options) : undefined,
    [registry, resource, initModel, options],
  );

  // Full deps on purpose: identity churn re-runs this effect, but the lease absorbs it —
  // the release schedules the grace-period teardown and the matching acquire in the same
  // tick cancels it, so the held watch and its entry are unaffected. No refs, no
  // render-phase writes.
  React.useEffect(() => {
    if (!registry || !leaseKey || resource == null) {
      return undefined;
    }
    registry.acquire(leaseKey, { resource, model: initModel, options });
    return () => registry.release(leaseKey);
  }, [registry, leaseKey, resource, initModel, options]);

  return result;
};

export { useK8sWatchResourceListRaw };
export type { K8sWatchOptions };
export default useK8sWatchResourceList;
