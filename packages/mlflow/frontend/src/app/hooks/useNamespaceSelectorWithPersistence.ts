import { useNamespaceSelector } from 'mod-arch-core';
import React from 'react';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';

export function useNamespaceSelectorWithPersistence(): ReturnType<typeof useNamespaceSelector> {
  const legacy = useNamespaceSelector({ storeLastNamespace: false });
  const { projects, activeProject, status } = useWorkingProject();
  const namespaces = React.useMemo(
    () =>
      projects.map(({ name, displayName }) => ({
        name,
        displayName: displayName ?? name,
      })),
    [projects],
  );

  return {
    ...legacy,
    namespaces,
    namespacesLoaded: status !== WorkingProjectStatusValue.Loading,
    namespacesLoadError: undefined,
    initializationError: undefined,
    preferredNamespace: namespaces.find(({ name }) => name === activeProject?.name),
  };
}
