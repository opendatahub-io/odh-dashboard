import { DeploymentMode, useModularArchContext, useNamespaceSelector } from 'mod-arch-core';
import { useMemo } from 'react';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';

export const useGuardrailsNamespace = (): ReturnType<typeof useNamespaceSelector> => {
  const { config } = useModularArchContext();
  const enabled = useIsAreaAvailable(SupportedArea.UNIFIED_PROJECT_SELECTOR).status;
  const isUnifiedProjectSelectorEnabled =
    config.deploymentMode === DeploymentMode.Federated && enabled;
  const legacy = useNamespaceSelector({ storeLastNamespace: !isUnifiedProjectSelectorEnabled });
  const { projects, activeProject, status } = useWorkingProject();
  const namespaces = useMemo(
    () =>
      isUnifiedProjectSelectorEnabled
        ? projects.map(({ name, displayName }) => ({ name, displayName: displayName ?? name }))
        : legacy.namespaces,
    [isUnifiedProjectSelectorEnabled, legacy.namespaces, projects],
  );

  return isUnifiedProjectSelectorEnabled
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
