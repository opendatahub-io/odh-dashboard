import React from 'react';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import { checkAccess } from '@odh-dashboard/k8s-core/api/accessReview';
import useFetch, { type FetchStateCallbackPromise } from '@odh-dashboard/ui-core/hooks/useFetch';
import { getTokenNames } from '../../concepts/auth';

export const useTokenAuthenticationEditAccess = (
  name: string,
  namespace: string,
  enabled: boolean,
): { allowed: boolean; checking: boolean; error?: Error } => {
  const reviewAccess = React.useCallback<FetchStateCallbackPromise<boolean>>(
    async (options) => {
      if (!enabled) {
        return false;
      }

      const { serviceAccountName, roleName, roleBindingName } = getTokenNames(name, namespace);
      const rbacGroup = 'rbac.authorization.k8s.io';
      const reviews: AccessReviewResourceAttributes[] = [
        { group: '', resource: 'secrets', verb: 'create' },
        { group: '', resource: 'secrets', verb: 'update' },
        { group: '', resource: 'secrets', verb: 'delete' },
        { group: '', resource: 'serviceaccounts', verb: 'get', name: serviceAccountName },
        { group: '', resource: 'serviceaccounts', verb: 'create' },
        { group: rbacGroup, resource: 'roles', verb: 'get', name: roleName },
        { group: rbacGroup, resource: 'roles', verb: 'create' },
        { group: rbacGroup, resource: 'rolebindings', verb: 'get', name: roleBindingName },
        { group: rbacGroup, resource: 'rolebindings', verb: 'create' },
      ];
      const results = await Promise.all(
        reviews.map((review) =>
          checkAccess({ ...review, namespace }, { ...options, failureMode: 'reject' }),
        ),
      );
      return results.every((allowed) => allowed);
    },
    [enabled, name, namespace],
  );
  const { data, loaded, error } = useFetch(reviewAccess, false, { initialPromisePurity: true });

  return {
    allowed: enabled && loaded && !error && data,
    checking: enabled && !loaded && !error,
    error,
  };
};
