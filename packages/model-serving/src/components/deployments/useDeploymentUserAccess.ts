import React from 'react';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import type { SortableData } from '@odh-dashboard/ui-core';
import { userAccessColumn } from '@odh-dashboard/ui-core/components/ModelUserAccess';
import type { ResolvedExtension } from '@openshift/dynamic-plugin-sdk';
import {
  isModelServingDeploymentUserAccess,
  type Deployment,
  type ModelServingDeploymentUserAccess,
} from '../../../extension-points';

export const useDeploymentUserAccess = (): {
  column: SortableData<Deployment> | undefined;
  getUserAccess: (
    deployment: Deployment,
  ) => ResolvedExtension<ModelServingDeploymentUserAccess>['properties'] | undefined;
} => {
  const [extensions] = useResolvedExtensions(isModelServingDeploymentUserAccess);
  const getUserAccess = React.useCallback(
    (deployment: Deployment) =>
      extensions.find(({ properties }) => properties.platform === deployment.modelServingPlatformId)
        ?.properties,
    [extensions],
  );
  const showUserAccess = extensions.length > 0;
  const column = React.useMemo(
    () =>
      showUserAccess
        ? {
            ...userAccessColumn,
            sortable: (a: Deployment, b: Deployment) =>
              Number(getUserAccess(a)?.isSubscribed(a) ?? false) -
              Number(getUserAccess(b)?.isSubscribed(b) ?? false),
          }
        : undefined,
    [getUserAccess, showUserAccess],
  );

  return { column, getUserAccess };
};
