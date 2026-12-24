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
  const { projects, activeProject, status } = useWorkingProject();
  // Without a working-project provider the module is standalone and mod-arch-core owns both the
  // namespace list and the stored preference.
  const isStandaloneMode = status === WorkingProjectStatusValue.ProviderAbsent;
  const selector = useNamespaceSelector({ storeLastNamespace: isStandaloneMode });
  const namespaces = useMemo(
    () => projects.map(({ name, displayName }) => ({ name, displayName: displayName ?? name })),
    [projects],
  );

  if (isStandaloneMode) {
    return selector;
  }

  return {
    ...selector,
    namespaces,
    namespacesLoaded: status !== WorkingProjectStatusValue.Loading,
    namespacesLoadError: undefined,
    initializationError: undefined,
    preferredNamespace: namespaces.find(({ name }) => name === activeProject?.name),
  };
}
