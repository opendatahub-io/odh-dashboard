import { useNamespaceSelector } from 'mod-arch-core';
import React from 'react';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';

export function useNamespaceSelectorWithPersistence(): ReturnType<typeof useNamespaceSelector> {
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const legacy = useNamespaceSelector({
    storeLastNamespace: !unifiedProjectSelectorEnabled,
  });
  const { projects, activeProject, status } = useWorkingProject();
  const namespaces = React.useMemo(
    () =>
      unifiedProjectSelectorEnabled
        ? projects.map(({ name, displayName }) => ({
            name,
            displayName: displayName ?? name,
          }))
        : legacy.namespaces,
    [legacy.namespaces, projects, unifiedProjectSelectorEnabled],
  );

  if (!unifiedProjectSelectorEnabled) {
    return legacy;
  }

  return {
    ...legacy,
    namespaces,
    namespacesLoaded: status !== WorkingProjectStatusValue.Loading,
    namespacesLoadError: undefined,
    initializationError: undefined,
    preferredNamespace: namespaces.find(({ name }) => name === activeProject?.name),
  };
}
