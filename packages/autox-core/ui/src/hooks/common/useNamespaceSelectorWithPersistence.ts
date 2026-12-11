import { useNamespaceSelector } from 'mod-arch-core';
import { useMemo } from 'react';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';

/**
 * Wraps `useNamespaceSelector` with the persistence options used across AutoX products so
 * namespace-selection updates stay aligned.
 */
export function useNamespaceSelectorWithPersistence(): ReturnType<typeof useNamespaceSelector> {
  const selector = useNamespaceSelector({ storeLastNamespace: false });
  const { projects, activeProject, status } = useWorkingProject();
  const namespaces = useMemo(
    () => projects.map(({ name, displayName }) => ({ name, displayName: displayName ?? name })),
    [projects],
  );

  return {
    ...selector,
    namespaces,
    namespacesLoaded: status !== WorkingProjectStatusValue.Loading,
    namespacesLoadError: undefined,
    initializationError: undefined,
    preferredNamespace: namespaces.find(({ name }) => name === activeProject?.name),
  };
}
