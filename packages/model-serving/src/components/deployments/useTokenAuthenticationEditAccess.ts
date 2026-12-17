import React from 'react';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import { checkAccess } from '@odh-dashboard/k8s-core/api/accessReview';
import useFetch, { type FetchStateCallbackPromise } from '@odh-dashboard/ui-core/hooks/useFetch';
import type {
  TokenAuthenticationFieldData,
  TokenAuthenticationPermissions,
} from '../deploymentWizard/fields/TokenAuthenticationField';

const noPermissions: TokenAuthenticationPermissions = {
  create: false,
  update: new Set(),
  delete: new Set(),
};

export const useTokenAuthenticationEditAccess = (
  namespace: string,
  existingTokens: TokenAuthenticationFieldData | undefined,
  enabled: boolean,
): {
  permissions: TokenAuthenticationPermissions;
  allowed: boolean;
  checking: boolean;
  error?: Error;
} => {
  const reviewAccess = React.useCallback<FetchStateCallbackPromise<TokenAuthenticationPermissions>>(
    async (options) => {
      if (!enabled) {
        return noPermissions;
      }

      const checkSecretAccess = (verb: AccessReviewResourceAttributes['verb'], name?: string) =>
        checkAccess(
          { group: '', resource: 'secrets', verb, namespace, ...(name ? { name } : {}) },
          { ...options, failureMode: 'reject' },
        );
      const names = (existingTokens ?? []).flatMap(({ k8sName }) => (k8sName ? [k8sName] : []));
      const [create, ...existing] = await Promise.all([
        checkSecretAccess('create'),
        ...names.map(async (name) => {
          const [update, remove] = await Promise.all([
            checkSecretAccess('update', name),
            checkSecretAccess('delete', name),
          ]);
          return { name, update, remove };
        }),
      ]);
      // The save dry run checks ServiceAccount and RBAC setup only when needed.
      return {
        create,
        update: new Set(existing.filter(({ update }) => update).map(({ name }) => name)),
        delete: new Set(existing.filter(({ remove }) => remove).map(({ name }) => name)),
      };
    },
    [enabled, existingTokens, namespace],
  );
  const { data, loaded, error } = useFetch(reviewAccess, noPermissions, {
    initialPromisePurity: true,
  });
  const permissions = enabled && loaded && !error ? data : noPermissions;

  return {
    permissions,
    allowed: permissions.create || permissions.update.size > 0 || permissions.delete.size > 0,
    checking: enabled && !loaded && !error,
    error,
  };
};
