import * as React from 'react';
import { useParams } from 'react-router-dom';
import { useNamespaceSelector } from 'mod-arch-core';
import { ProjectsContext } from '@odh-dashboard/ui-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  requiresWorkingProjectSelection,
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

type UnifiedNamespaceSources = {
  urlNamespace: string | undefined;
  activeProject: { name: string } | null | undefined;
  workingProjects: readonly { name: string }[];
  workingProjectStatus: Parameters<typeof requiresWorkingProjectSelection>[0];
};

type LegacyNamespaceSources = {
  projects: { metadata: { name: string } }[];
  preferredProject: { metadata: { name: string } } | null | undefined;
  projectsLoaded: boolean;
  projectsLoadError: Error | undefined;
  namespaces: { name: string }[];
  modArchLoaded: boolean;
  preferredNamespace: { name: string } | undefined;
  modArchError: Error | undefined;
};

type NamespaceCandidate = {
  name: string;
};

type NamespaceState = {
  namespaces: readonly NamespaceCandidate[];
  fallbackNamespace: string | undefined;
  noProjects: boolean;
  noProjectSelected: boolean;
  namespacesLoaded: boolean;
  namespacesLoadError: Error | undefined;
  shouldRedirect: boolean;
  isRouteInvalid: boolean;
  hasUnresolvedRoute: boolean;
};

function getUnifiedNamespaceState({
  urlNamespace,
  activeProject,
  workingProjects,
  workingProjectStatus,
}: UnifiedNamespaceSources): NamespaceState {
  const requiresProjectSelection = requiresWorkingProjectSelection(workingProjectStatus);
  const hasKnownUrlNamespace =
    Boolean(urlNamespace) && workingProjects.some(({ name }) => name === urlNamespace);
  const isRouteInvalid =
    workingProjectStatus === WorkingProjectStatusValue.RouteInvalid ||
    (workingProjectStatus === WorkingProjectStatusValue.Listed &&
      Boolean(urlNamespace) &&
      !hasKnownUrlNamespace);
  const hasUnresolvedRoute =
    workingProjectStatus === WorkingProjectStatusValue.ListingUnavailable &&
    Boolean(urlNamespace) &&
    !hasKnownUrlNamespace;
  const shouldRedirect =
    workingProjectStatus === WorkingProjectStatusValue.Listed &&
    !urlNamespace &&
    Boolean(activeProject?.name);
  return {
    namespaces: workingProjects,
    fallbackNamespace: activeProject?.name,
    noProjects: workingProjectStatus === WorkingProjectStatusValue.EmptyList,
    noProjectSelected: workingProjectStatus === WorkingProjectStatusValue.NoProjectSelected,
    namespacesLoaded: !requiresProjectSelection,
    namespacesLoadError:
      workingProjectStatus === WorkingProjectStatusValue.ProjectSourceError
        ? new Error('Unable to load projects')
        : undefined,
    shouldRedirect,
    isRouteInvalid,
    hasUnresolvedRoute,
  };
}

function getLegacyNamespaceState({
  projects,
  preferredProject,
  projectsLoaded,
  projectsLoadError,
  namespaces,
  modArchLoaded,
  preferredNamespace,
  modArchError,
}: LegacyNamespaceSources): NamespaceState {
  const hostProjectsAvailable =
    projectsLoadError?.message !== 'Not in project provider' &&
    (projectsLoaded || projectsLoadError !== undefined);

  if (hostProjectsAvailable) {
    return {
      namespaces: projects.map(({ metadata }) => metadata),
      fallbackNamespace: preferredProject?.metadata.name ?? projects[0]?.metadata.name,
      noProjects: projectsLoaded && projects.length === 0,
      noProjectSelected: false,
      namespacesLoaded: projectsLoaded,
      namespacesLoadError: projectsLoadError,
      shouldRedirect: projectsLoaded && projects.length > 0,
      isRouteInvalid: false,
      hasUnresolvedRoute: false,
    };
  }

  return {
    namespaces,
    fallbackNamespace: preferredNamespace?.name ?? namespaces[0]?.name,
    noProjects: modArchLoaded && namespaces.length === 0,
    noProjectSelected: false,
    namespacesLoaded: modArchLoaded,
    namespacesLoadError: modArchError,
    shouldRedirect: modArchLoaded && namespaces.length > 0,
    isRouteInvalid: false,
    hasUnresolvedRoute: false,
  };
}

function resolveNamespace(
  urlNamespace: string | undefined,
  state: NamespaceState,
): Omit<UseExternalModelsNamespaceResult, 'urlNamespace'> {
  let resolvedNamespace = state.fallbackNamespace;

  if (state.isRouteInvalid || state.hasUnresolvedRoute) {
    resolvedNamespace = undefined;
  } else if (state.namespaces.some(({ name }) => name === urlNamespace)) {
    resolvedNamespace = urlNamespace;
  }

  return {
    resolvedNamespace,
    noProjects: state.noProjects,
    noProjectSelected: state.noProjectSelected,
    namespacesLoaded: state.namespacesLoaded,
    namespacesLoadError: state.namespacesLoadError,
    shouldRedirect:
      state.shouldRedirect && Boolean(resolvedNamespace) && resolvedNamespace !== urlNamespace,
    isRouteInvalid: state.isRouteInvalid,
  };
}

/**
 * Resolves the active external-models namespace.
 *
 * Prefers host {@link ProjectsContext} when provided (federated / ODH dashboard): that list is
 * K8s-watched, so creating a project updates `noProjects` without a full page reload.
 * Falls back to ModularArch `useNamespaceSelector` for standalone / when the host provider is absent.
 */
export function useExternalModelsNamespace(): UseExternalModelsNamespaceResult {
  const params = useParams<{ namespace?: string }>();
  const urlNamespace = params.namespace;
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;

  const {
    projects,
    preferredProject,
    loaded: projectsLoaded,
    loadError: projectsLoadError,
  } = React.useContext(ProjectsContext);

  const {
    namespaces,
    namespacesLoaded: modArchLoaded,
    preferredNamespace,
    namespacesLoadError: modArchError,
  } = useNamespaceSelector();
  const {
    activeProject,
    projects: workingProjects,
    status: workingProjectStatus,
  } = useWorkingProject();

  const state = isUnifiedProjectSelectorEnabled
    ? getUnifiedNamespaceState({
        urlNamespace,
        activeProject,
        workingProjects,
        workingProjectStatus,
      })
    : getLegacyNamespaceState({
        projects,
        preferredProject,
        projectsLoaded,
        projectsLoadError,
        namespaces,
        modArchLoaded,
        preferredNamespace,
        modArchError,
      });

  return { urlNamespace, ...resolveNamespace(urlNamespace, state) };
}
