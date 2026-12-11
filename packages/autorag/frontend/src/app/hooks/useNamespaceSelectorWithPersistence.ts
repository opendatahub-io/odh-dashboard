import { useMemo } from 'react';
import { useNamespaceSelector } from 'mod-arch-core';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';

export function useNamespaceSelectorWithPersistence(): ReturnType<typeof useNamespaceSelector> {
  const { projects, activeProject, status } = useWorkingProject();
  // Standalone has no working-project provider, so mod-arch-core owns the namespace list and the
  // stored preference. The host owns the preference everywhere else.
  const isStandaloneMode = status === WorkingProjectStatusValue.ProviderAbsent;
  const selector = useNamespaceSelector({ storeLastNamespace: isStandaloneMode });
  const namespaces = useMemo(
    () => projects.map(({ name, displayName }) => ({ name, displayName: displayName ?? name })),
    [projects],
  );

  if (isStandaloneMode) {
    return selector;
  }

  // The working project source owns discovery, including individually validated projects when
  // listing is restricted. A separate namespace-list failure must not block it.
  return {
    ...selector,
    namespaces,
    namespacesLoaded: status !== WorkingProjectStatusValue.Loading,
    namespacesLoadError: undefined,
    initializationError: undefined,
    preferredNamespace: namespaces.find(({ name }) => name === activeProject?.name),
  };
}
