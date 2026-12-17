import { DeploymentMode, useModularArchContext, useNamespaceSelector } from 'mod-arch-core';
import { useMemo } from 'react';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';

export const useGuardrailsNamespace = (): ReturnType<typeof useNamespaceSelector> => {
  const { config } = useModularArchContext();
  const isHostProjectSelectorEnabled = config.deploymentMode === DeploymentMode.Federated;
  const legacy = useNamespaceSelector({ storeLastNamespace: !isHostProjectSelectorEnabled });
  const { projects, activeProject, status } = useWorkingProject();
  const namespaces = useMemo(
    () =>
      isHostProjectSelectorEnabled
        ? projects.map(({ name, displayName }) => ({ name, displayName: displayName ?? name }))
        : legacy.namespaces,
    [isHostProjectSelectorEnabled, legacy.namespaces, projects],
  );

  return isHostProjectSelectorEnabled
    ? {
        ...legacy,
        namespaces,
        namespacesLoaded: status !== WorkingProjectStatusValue.Loading,
        namespacesLoadError: undefined,
        initializationError: undefined,
        preferredNamespace: namespaces.find(({ name }) => name === activeProject?.name),
      }
    : legacy;
};
