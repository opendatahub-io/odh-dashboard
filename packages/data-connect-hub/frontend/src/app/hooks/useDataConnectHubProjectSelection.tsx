import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import ProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/ProjectSelector';
import { useNamespaceSelector, type UseNamespaceSelectorArgs } from 'mod-arch-core';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';

const PERSISTENCE_OPTIONS = {
  storeLastNamespace: true,
} satisfies UseNamespaceSelectorArgs;

const PROJECT_QUERY_PARAM = 'project';

export const useDataConnectHubProjectSelection = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    namespaces,
    preferredNamespace,
    updatePreferredNamespace,
    namespacesLoaded,
    namespacesLoadError,
    initializationError,
  } = useNamespaceSelector(PERSISTENCE_OPTIONS);
  const namespaceError = namespacesLoadError ?? initializationError;
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const {
    activeProject,
    projects: workingProjects,
    status: workingProjectStatus,
  } = useWorkingProject();

  const requestedProject = searchParams.get(PROJECT_QUERY_PARAM);
  const projectNamespaces = React.useMemo(
    () =>
      namespaces.map((namespace) => ({
        ...namespace,
        displayName: namespace.displayName ?? namespace.name,
      })),
    [namespaces],
  );
  const validPreferredNamespace = projectNamespaces.find(
    (namespace) => namespace.name === preferredNamespace?.name,
  );
  const legacySelectedProject =
    projectNamespaces.find((namespace) => namespace.name === requestedProject)?.name ??
    validPreferredNamespace?.name ??
    projectNamespaces[0]?.name ??
    '';
  const requestedWorkingProject = workingProjects.find(
    (project) => project.name === requestedProject,
  );
  const selectedProject = isUnifiedProjectSelectorEnabled
    ? (requestedWorkingProject?.name ?? activeProject?.name ?? '')
    : legacySelectedProject;
  const availableProjects = isUnifiedProjectSelectorEnabled ? workingProjects : namespaces;
  const projectsLoaded = isUnifiedProjectSelectorEnabled
    ? workingProjectStatus !== WorkingProjectStatusValue.Loading
    : namespacesLoaded;
  const projectsError = isUnifiedProjectSelectorEnabled
    ? workingProjectStatus === WorkingProjectStatusValue.ProjectSourceError
      ? new Error('Project information is unavailable')
      : undefined
    : namespaceError;

  React.useEffect(() => {
    if (!selectedProject || isUnifiedProjectSelectorEnabled) {
      return;
    }

    const selectedNamespace = projectNamespaces.find(
      (namespace) => namespace.name === selectedProject,
    );
    if (selectedNamespace && selectedNamespace.name !== preferredNamespace?.name) {
      updatePreferredNamespace(selectedNamespace);
    }

    if (requestedProject !== selectedProject) {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.set(PROJECT_QUERY_PARAM, selectedProject);
          return next;
        },
        { replace: true },
      );
    }
  }, [
    projectNamespaces,
    preferredNamespace,
    requestedProject,
    selectedProject,
    setSearchParams,
    isUnifiedProjectSelectorEnabled,
    updatePreferredNamespace,
  ]);

  const projectSelector =
    !isUnifiedProjectSelectorEnabled &&
    projectsLoaded &&
    !projectsError &&
    availableProjects.length > 0 ? (
      <ProjectSelector
        namespace={selectedProject}
        onSelection={(projectName) => {
          const namespace = projectNamespaces.find((item) => item.name === projectName);
          if (namespace) {
            updatePreferredNamespace(namespace);
          }
          setSearchParams(
            (previous) => {
              const next = new URLSearchParams(previous);
              next.set(PROJECT_QUERY_PARAM, projectName);
              return next;
            },
            { replace: true },
          );
        }}
        showTitle
        namespacesOverride={projectNamespaces}
      />
    ) : null;

  return { selectedProject, availableProjects, projectsLoaded, projectsError, projectSelector };
};
