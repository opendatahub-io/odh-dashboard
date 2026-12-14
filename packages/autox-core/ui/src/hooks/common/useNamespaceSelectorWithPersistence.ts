import { useNamespaceSelector } from 'mod-arch-core';
import { useMemo } from 'react';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';

/**
 * Wraps `useNamespaceSelector` with the persistence options used across AutoX products so
 * namespace-selection updates stay aligned.
 */
export function useNamespaceSelectorWithPersistence(): ReturnType<typeof useNamespaceSelector> {
  const enabled = useIsAreaAvailable(SupportedArea.UNIFIED_PROJECT_SELECTOR).status;
  const legacy = useNamespaceSelector({ storeLastNamespace: !enabled });
  const { projects, activeProject, status } = useWorkingProject();
  const namespaces = useMemo(
    () =>
      enabled
        ? projects.map(({ name, displayName }) => ({ name, displayName: displayName ?? name }))
        : legacy.namespaces,
    [enabled, legacy.namespaces, projects],
  );

  return enabled
    ? {
        ...legacy,
        namespaces,
        namespacesLoaded: status !== WorkingProjectStatusValue.Loading,
        namespacesLoadError: undefined,
        initializationError: undefined,
        preferredNamespace: namespaces.find(({ name }) => name === activeProject?.name),
      }
    : legacy;
}
