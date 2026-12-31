import {
  filterEnabledConnectionTypes,
  isModelServingCompatible,
  ModelServingCompatibleTypes,
  toConnectionTypeConfigMapObj,
  type ConnectionTypeConfigMap,
  type ConnectionTypeConfigMapObj,
} from '@odh-dashboard/k8s-core';
import type { HostApiServices } from '@odh-dashboard/plugin-core/host-api';
import useFetchState, {
  type FetchStateCallbackPromise,
} from '@odh-dashboard/ui-core/hooks/useFetchState';

const fetchUriConnectionType: FetchStateCallbackPromise<ConnectionTypeConfigMapObj[]> = async ({
  signal,
}) => {
  const response = await fetch('/api/connection-types/uri-v1', { signal });
  if (response.status === 404) {
    return [];
  }
  if (!response.ok) {
    throw new Error(`Unable to load the URI connection type (HTTP ${response.status}).`);
  }

  const configMap: ConnectionTypeConfigMap = await response.json();
  const connectionType = toConnectionTypeConfigMapObj(configMap);
  return isModelServingCompatible(connectionType, ModelServingCompatibleTypes.URI)
    ? filterEnabledConnectionTypes([connectionType])
    : [];
};

export const useRhaiiConnectionTypes: HostApiServices['useWatchConnectionTypes'] = () =>
  useFetchState(fetchUriConnectionType, []);
