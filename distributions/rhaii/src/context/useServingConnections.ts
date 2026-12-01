import { useCallback } from 'react';
import { getSecretsForNamespace, getSecretsByLabel } from '@odh-dashboard/k8s-core/api/secrets';
import {
  isConnection,
  getConnectionTypeRef,
  getModelServingCompatibility,
  KnownLabels,
  ModelServingCompatibleTypes,
  type Connection,
} from '@odh-dashboard/k8s-core';

import type { HostApiServices } from '@odh-dashboard/plugin-core/host-api';
import useFetchState, {
  type FetchStateCallbackPromise,
} from '@odh-dashboard/ui-core/hooks/useFetchState';
import { URI_CONNECTION_TYPE_NAME } from './uriConnectionType';

const DASHBOARD_LABEL_SELECTOR = `${KnownLabels.DASHBOARD_RESOURCE}=true`;
const CONNECTION_HIDDEN_ANNOTATION = 'opendatahub.io/connection-hidden';

export const useServingConnections: HostApiServices['useServingConnections'] = (
  namespace?: string,
  includeDashboardFalse?: boolean,
  skipCompatibilityCheck?: boolean,
) => {
  const fetchConnections = useCallback<FetchStateCallbackPromise<Connection[]>>(
    async (opts) => {
      if (!namespace) {
        return [];
      }
      const secrets = includeDashboardFalse
        ? await getSecretsForNamespace(namespace, opts)
        : await getSecretsByLabel(DASHBOARD_LABEL_SELECTOR, namespace, opts);
      return secrets
        .filter(isConnection)
        .filter(
          (connection) =>
            includeDashboardFalse ||
            connection.metadata.annotations[CONNECTION_HIDDEN_ANNOTATION] !== 'true',
        )
        .filter((connection) => {
          if (skipCompatibilityCheck) {
            return true;
          }
          const compatibleTypes = getModelServingCompatibility(connection);
          // The wizard resolves the explicit type first, then falls back to the first
          // compatible built-in type. RHAII only provides the URI type.
          return getConnectionTypeRef(connection) === URI_CONNECTION_TYPE_NAME
            ? compatibleTypes.includes(ModelServingCompatibleTypes.URI)
            : compatibleTypes[0] === ModelServingCompatibleTypes.URI;
        });
    },
    [namespace, includeDashboardFalse, skipCompatibilityCheck],
  );

  return useFetchState(fetchConnections, [], { initialPromisePurity: true });
};
