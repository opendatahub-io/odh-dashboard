import React from 'react';
import { NotReadyError, useFetchState, type FetchStateCallbackPromise } from 'mod-arch-core';
import { is403Error } from '~/app/api/dataRegistry';
import { getRegistryAccess, type RegistryPermissions } from '~/app/api/k8s';

// Rename, move, and inline collection edit still infer write access from read errors.
// Those actions landed separately from the registry permission response.
export const hasDataRegistryWriteAccess = (...errors: Array<Error | undefined>): boolean =>
  !errors.some((error) => is403Error(error));

export const CHECKING_ACCESS_MESSAGE = 'Checking access…';
export const UNABLE_TO_CHECK_PERMISSIONS_MESSAGE = 'Unable to check permissions';

export type RegistryAccess = RegistryPermissions & {
  loaded: boolean;
  error?: Error;
  refresh: () => void;
};

const EMPTY_PERMISSIONS: RegistryPermissions = {
  create: false,
  patch: false,
  delete: false,
};

export const registryPermissionTooltip = (action: string, subject: string): string =>
  `To ${action} ${subject}, contact your administrator.`;

export const registryPermissionDeniedMessage = (action: string, subject: string): string =>
  `You don’t have permission to ${action} ${subject} in this project. Contact your administrator for access.`;

export const registryAccessBlockReason = (
  access: RegistryAccess,
  allowed: boolean,
  deniedTooltip: string,
): string | undefined => {
  if (access.error) {
    return UNABLE_TO_CHECK_PERMISSIONS_MESSAGE;
  }
  if (!access.loaded) {
    return CHECKING_ACCESS_MESSAGE;
  }
  return allowed ? undefined : deniedTooltip;
};

export const canManageRegistryResources = (access: RegistryAccess): boolean =>
  access.loaded && !access.error && (access.create || access.delete);

export const grantedRegistryAccess = (refresh: () => void = () => undefined): RegistryAccess => ({
  create: true,
  patch: true,
  delete: true,
  loaded: true,
  refresh,
});

export const useDataRegistryAccess = (project?: string): RegistryAccess => {
  const callback = React.useCallback<FetchStateCallbackPromise<RegistryPermissions>>(
    (opts) => {
      if (!project) {
        return Promise.reject(new NotReadyError('No project selected'));
      }
      return getRegistryAccess('')(opts, project);
    },
    [project],
  );
  const [permissions, loaded, error, refresh] = useFetchState(callback, EMPTY_PERMISSIONS, {
    initialPromisePurity: true,
  });

  return {
    create: permissions.create,
    patch: permissions.patch,
    delete: permissions.delete,
    loaded: Boolean(loaded) && !error,
    error,
    refresh,
  };
};
