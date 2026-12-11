import { useMemo } from 'react';
import { useNamespaceSelector } from 'mod-arch-core';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';

export function useNamespaceSelectorWithPersistence(): ReturnType<typeof useNamespaceSelector> {
  // The host owns the preference; do not restore or write a second stored namespace.
  const selector = useNamespaceSelector({ storeLastNamespace: false });
  const { projects, activeProject, status } = useWorkingProject();
  const namespaces = useMemo(
    () => projects.map(({ name, displayName }) => ({ name, displayName: displayName ?? name })),
    [projects],
  );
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
