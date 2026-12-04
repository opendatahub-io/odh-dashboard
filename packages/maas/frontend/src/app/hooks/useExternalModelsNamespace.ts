import * as React from 'react';
import { useParams } from 'react-router-dom';
import { useNamespaceSelector } from 'mod-arch-core';
import { ProjectsContext } from '@odh-dashboard/ui-core';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';

export type UseExternalModelsNamespaceResult = {
  /** Raw `:namespace` segment from the URL, if present. */
  urlNamespace: string | undefined;
  /** Namespace to use for API calls and UI — valid URL param, or preferred/first project. */
  resolvedNamespace: string | undefined;
  /** True once namespaces have loaded and the user has none. */
  noProjects: boolean;
  namespacesLoaded: boolean;
  namespacesLoadError: Error | undefined;
  /** True when URL namespace is missing or invalid and we should redirect to canonical path. */
  shouldRedirect: boolean;
  noProjectSelected: boolean;
  isRouteInvalid: boolean;
};

/**
 * Resolves the active external-models namespace.
 *
 * Prefers host {@link ProjectsContext} when provided (federated / ODH dashboard): that list is
 * K8s-watched, so creating a project updates `noProjects` without a full page reload.
 * Falls back to ModularArch `useNamespaceSelector` for standalone / when the host provider is absent.
 */
export function useExternalModelsNamespace(
  isUnifiedProjectSelectorEnabled = false,
): UseExternalModelsNamespaceResult {
  const params = useParams<{ namespace?: string }>();
  const urlNamespace = params.namespace;

  const {
    projects,
    preferredProject,
    updatePreferredProject,
    loaded: projectsLoaded,
    loadError: projectsLoadError,
  } = React.useContext(ProjectsContext);

  const {
    namespaces,
    namespacesLoaded: modArchLoaded,
    preferredNamespace,
    namespacesLoadError: modArchError,
  } = useNamespaceSelector();
  const { activeProject, status: workingProjectStatus } = useWorkingProject();

  React.useEffect(() => {
    if (!isUnifiedProjectSelectorEnabled || !projectsLoaded || projectsLoadError || !urlNamespace) {
      return;
    }
    const routeProject = projects.find((project) => project.metadata.name === urlNamespace);
    if (routeProject && preferredProject?.metadata.name !== routeProject.metadata.name) {
      updatePreferredProject(routeProject);
    }
  }, [
    isUnifiedProjectSelectorEnabled,
    preferredProject?.metadata.name,
    projects,
    projectsLoaded,
    projectsLoadError,
    updatePreferredProject,
    urlNamespace,
  ]);

  if (isUnifiedProjectSelectorEnabled) {
    const isLoading = workingProjectStatus === WorkingProjectStatusValue.Loading;
    const noProjects = workingProjectStatus === WorkingProjectStatusValue.EmptyList;
    const noProjectSelected = workingProjectStatus === WorkingProjectStatusValue.NoProjectSelected;
    const isRouteInvalid = workingProjectStatus === WorkingProjectStatusValue.RouteInvalid;
    const routeNamespace = urlNamespace ?? activeProject?.name;

    return {
      urlNamespace,
      // The route is the source of truth when a project is present in the URL. The
      // working-project selector is only the fallback for routes without a project.
      resolvedNamespace: isRouteInvalid ? undefined : routeNamespace,
      noProjects,
      noProjectSelected,
      namespacesLoaded: !isLoading,
      namespacesLoadError:
        workingProjectStatus === WorkingProjectStatusValue.ProjectSourceError
          ? new Error('Unable to load projects')
          : undefined,
      shouldRedirect: false,
      isRouteInvalid,
    };
  }

  // Default context value uses this when no host ProjectsContext.Provider is mounted.
  const hostProjectsAvailable =
    projectsLoadError?.message !== 'Not in project provider' &&
    (projectsLoaded || projectsLoadError !== undefined);

  if (hostProjectsAvailable) {
    const noProjects = projectsLoaded && projects.length === 0;

    const validUrlNamespace =
      urlNamespace && projects.some((p) => p.metadata.name === urlNamespace)
        ? urlNamespace
        : undefined;

    const fallbackNamespace = preferredProject?.metadata.name ?? projects[0]?.metadata.name;
    const resolvedNamespace = validUrlNamespace ?? fallbackNamespace;

    const shouldRedirect =
      projectsLoaded && !noProjects && !!resolvedNamespace && resolvedNamespace !== urlNamespace;

    return {
      urlNamespace,
      resolvedNamespace,
      noProjects,
      noProjectSelected: false,
      namespacesLoaded: projectsLoaded,
      namespacesLoadError: projectsLoadError,
      shouldRedirect,
      isRouteInvalid: false,
    };
  }

  const noProjects = modArchLoaded && namespaces.length === 0;

  const validUrlNamespace =
    urlNamespace && namespaces.some((ns) => ns.name === urlNamespace) ? urlNamespace : undefined;

  const fallbackNamespace = preferredNamespace?.name ?? namespaces[0]?.name;
  const resolvedNamespace = validUrlNamespace ?? fallbackNamespace;

  const shouldRedirect =
    modArchLoaded && !noProjects && !!resolvedNamespace && resolvedNamespace !== urlNamespace;

  return {
    urlNamespace,
    resolvedNamespace,
    noProjects,
    noProjectSelected: false,
    namespacesLoaded: modArchLoaded,
    namespacesLoadError: modArchError,
    shouldRedirect,
    isRouteInvalid: false,
  };
}
