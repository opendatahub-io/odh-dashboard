import type { ProjectKind } from '@odh-dashboard/k8s-core';

import {
  WorkingProjectStatusValue,
  type WorkingProjectStatus,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';

export const isWorkingProjectRouteSelectionPending = (
  enabled: boolean,
  routeProjectName: string | undefined,
  activeProjectName: string | undefined,
  status: WorkingProjectStatus,
): boolean =>
  enabled &&
  Boolean(routeProjectName) &&
  activeProjectName !== routeProjectName &&
  (status === WorkingProjectStatusValue.Loading ||
    status === WorkingProjectStatusValue.NoProjectSelected);

export const getWorkingProjectLoadError = (
  enabled: boolean,
  status: WorkingProjectStatus,
): Error | undefined =>
  enabled && status === WorkingProjectStatusValue.ProjectSourceError
    ? new Error('Unable to load projects')
    : undefined;

export const isInvalidWorkingProjectRoute = (
  enabled: boolean,
  routeProjectName: string | undefined,
  projectNames: readonly string[],
  status: WorkingProjectStatus,
): boolean =>
  enabled &&
  Boolean(routeProjectName) &&
  (status === WorkingProjectStatusValue.Listed ||
    status === WorkingProjectStatusValue.RouteInvalid) &&
  !projectNames.includes(routeProjectName ?? '');

export const getProjectsByName = (
  projects: readonly ProjectKind[],
  routeProjects: readonly { name: string }[],
): Map<string, ProjectKind> => {
  const routeProjectNames = new Set(routeProjects.map(({ name }) => name));

  return new Map(
    projects
      .filter((project) => routeProjectNames.has(project.metadata.name))
      .map((project) => [project.metadata.name, project]),
  );
};

export const getSelectedWorkingProject = (
  namespace: string | undefined,
  activeProjectName: string | undefined,
  routeProjects: readonly { name: string }[],
  projectsByName: ReadonlyMap<string, ProjectKind>,
): ProjectKind[] => {
  const selectedProjectName = namespace ?? activeProjectName;
  const selectedRouteProject = selectedProjectName
    ? routeProjects.find((project) => project.name === selectedProjectName)
    : undefined;
  const selectedProject = selectedRouteProject
    ? projectsByName.get(selectedRouteProject.name)
    : undefined;

  return selectedProject ? [selectedProject] : [];
};
