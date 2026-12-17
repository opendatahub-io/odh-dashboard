import * as React from 'react';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { getDisplayNameFromK8sResource, byName } from '@odh-dashboard/k8s-core';
import {
  ProjectsContext,
  type ProjectsContextType,
} from '@odh-dashboard/ui-core/context/ProjectsContext';
import {
  getStoredPreferredProject,
  PREFERRED_NAMESPACE_STORAGE_KEY,
} from '@odh-dashboard/ui-core/context/getStoredPreferredProject';
import { persistWorkingProject } from '@odh-dashboard/ui-core/context/workingProjectStorage';
import { getProjects, useProjects } from '#~/api';
import { useDashboardNamespace } from '#~/redux/selectors';
import RhoaiWorkingProjectAdapter from './RhoaiWorkingProjectAdapter';
import { isAvailableProject } from './utils';

// Re-export shared definitions for backward compatibility
// eslint-disable-next-line @odh-dashboard/no-restricted-imports -- re-exporting shared context
export { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
// eslint-disable-next-line @odh-dashboard/no-restricted-imports -- re-exporting shared utility
export { byName } from '@odh-dashboard/k8s-core';

const projectSorter = (projectA: ProjectKind, projectB: ProjectKind) =>
  getDisplayNameFromK8sResource(projectA).localeCompare(getDisplayNameFromK8sResource(projectB));

const isActiveProject = (project: ProjectKind): boolean => project.status?.phase === 'Active';
const isTerminatingProject = (project: ProjectKind): boolean =>
  project.status?.phase === 'Terminating';
const PROJECT_REFETCH_INTERVAL_MS = 1000;

type ProjectsProviderProps = {
  children: React.ReactNode;
};

const ProjectsContextProvider: React.FC<ProjectsProviderProps> = ({ children }) => {
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const [preferredProject, setPreferredProject] =
    React.useState<ProjectsContextType['preferredProject']>(null);
  const initializedFromStorage = React.useRef(false);
  const [projectData, loaded, loadError] = useProjects();
  const { dashboardNamespace } = useDashboardNamespace();

  // The projects list is watch-backed. If a watch update is delayed or missed, callers relying on
  // `waitForProject` would otherwise hang indefinitely after creating a project, so keep a direct
  // list response around until the watch catches up for those projects.
  const [refetchedProjects, setRefetchedProjects] = React.useState<ProjectKind[]>([]);
  const watchedProjectsRef = React.useRef(projectData);
  watchedProjectsRef.current = projectData;
  const watchedProjectNamesRef = React.useRef(
    new Set(projectData.map(({ metadata }) => metadata.name)),
  );
  const removedWatchedProjectNamesRef = React.useRef<Set<string>>(new Set());

  React.useEffect(() => {
    if (loaded && !loadError) {
      const watchedNames = new Set(projectData.map(({ metadata }) => metadata.name));
      watchedNames.forEach((name) => removedWatchedProjectNamesRef.current.delete(name));
      watchedProjectNamesRef.current.forEach((name) => {
        if (!watchedNames.has(name)) {
          removedWatchedProjectNamesRef.current.add(name);
        }
      });
      watchedProjectNamesRef.current = watchedNames;
    }
    setRefetchedProjects((current) => {
      if (current.length === 0) {
        return current;
      }
      const watchedByName = new Map(projectData.map((project) => [project.metadata.name, project]));
      const next = current.filter((refetchedProject) => {
        if (removedWatchedProjectNamesRef.current.has(refetchedProject.metadata.name)) {
          return false;
        }
        const watchedProject = watchedByName.get(refetchedProject.metadata.name);
        if (!watchedProject) {
          return true;
        }
        // The watch is authoritative once it reports a settled phase. Until then, an Active
        // refetched record may still be the only usable view of the project.
        return (
          !isActiveProject(watchedProject) &&
          !isTerminatingProject(watchedProject) &&
          isActiveProject(refetchedProject)
        );
      });
      return next.length === current.length ? current : next;
    });
  }, [projectData, loaded, loadError]);

  const projectList = React.useMemo(() => {
    if (refetchedProjects.length === 0) {
      return projectData;
    }
    const watchedByName = new Map(projectData.map((project) => [project.metadata.name, project]));
    const refetchedByName = new Map(
      refetchedProjects.map((project) => [project.metadata.name, project]),
    );
    const reconciledProjects = projectData.map((watchedProject) => {
      const refetchedProject = refetchedByName.get(watchedProject.metadata.name);
      return refetchedProject &&
        isActiveProject(refetchedProject) &&
        !isActiveProject(watchedProject) &&
        !isTerminatingProject(watchedProject)
        ? refetchedProject
        : watchedProject;
    });
    const missingProjects = refetchedProjects.filter(
      ({ metadata }) => !watchedByName.has(metadata.name),
    );
    if (
      missingProjects.length === 0 &&
      reconciledProjects.every((project, index) => project === projectData[index])
    ) {
      return projectData;
    }
    return [...reconciledProjects, ...missingProjects];
  }, [projectData, refetchedProjects]);

  const { projects, modelServingProjects, nonActiveProjects } = React.useMemo(
    () =>
      projectList.reduce<{
        projects: ProjectKind[];
        modelServingProjects: ProjectKind[];
        nonActiveProjects: ProjectKind[];
      }>(
        (states, project) => {
          if (isAvailableProject(project.metadata.name, dashboardNamespace)) {
            if (project.status?.phase === 'Active') {
              // Project that is active
              states.projects.push(project);
              states.modelServingProjects.push(project);
            } else {
              // Non 'Active' -- aka terminating
              states.nonActiveProjects.push(project);
            }
          }

          return states;
        },
        { projects: [], modelServingProjects: [], nonActiveProjects: [] },
      ),
    [projectList, dashboardNamespace],
  );

  const projectsRef = React.useRef(projects);
  projectsRef.current = projects;

  const updateUnifiedPreferredProject = React.useCallback(
    (project: ProjectKind | null) => {
      // A legacy route consumer may clear its route-specific preference; UPS keeps
      // the working project until a provider-known replacement is committed.
      if (project === null) {
        return;
      }
      const knownProject =
        loaded && !loadError
          ? projects.find(({ metadata }) => metadata.name === project.metadata.name)
          : undefined;
      if (!knownProject) {
        return;
      }
      setPreferredProject(knownProject);
      try {
        persistWorkingProject(
          localStorage,
          { name: knownProject.metadata.name },
          projects.map(({ metadata }) => ({ name: metadata.name })),
        );
      } catch {
        // Accessing localStorage itself can throw; selection must still succeed.
      }
    },
    [loaded, loadError, projects],
  );

  const updateLegacyPreferredProject = React.useCallback((project: ProjectKind | null) => {
    setPreferredProject(project);
    try {
      if (project?.metadata.name) {
        localStorage.setItem(
          PREFERRED_NAMESPACE_STORAGE_KEY,
          JSON.stringify(project.metadata.name),
        );
      } else {
        localStorage.removeItem(PREFERRED_NAMESPACE_STORAGE_KEY);
      }
    } catch {
      // Persistence must not block in-memory selection or navigation.
    }
  }, []);
  const updatePreferredProject = unifiedProjectSelectorEnabled
    ? updateUnifiedPreferredProject
    : updateLegacyPreferredProject;

  React.useEffect(() => {
    if (
      unifiedProjectSelectorEnabled ||
      !loaded ||
      projects.length === 0 ||
      initializedFromStorage.current
    ) {
      return;
    }
    initializedFromStorage.current = true;
    const match = getStoredPreferredProject(projects);
    if (match) {
      setPreferredProject(match);
    }
  }, [loaded, projects, unifiedProjectSelectorEnabled]);

  const isMounted = React.useRef(true);
  React.useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);
  // The ability to wait for a project to be present is still necessary even with web sockets
  // so long as we continue to rely on a single context to own all  project data.
  const waitForProject = React.useCallback<ProjectsContextType['waitForProject']>(
    (projectName) =>
      new Promise((resolve) => {
        let lastRefetchAt = Date.now();
        let refetchInFlight = false;
        // Projects take a moment to appear in K8s due to their shell version of Namespaces
        const doCheckAgain = () => {
          setTimeout(() => {
            if (projectsRef.current.find(byName(projectName))) {
              resolve();
              return;
            }
            if (!refetchInFlight && Date.now() - lastRefetchAt >= PROJECT_REFETCH_INTERVAL_MS) {
              // Fall back to repeated direct list requests so a stale/missed watch or a lagging
              // list response cannot block the caller (e.g. the "Create project" modal) forever.
              refetchInFlight = true;
              lastRefetchAt = Date.now();
              const watchedNamesAtRequest = new Set(
                watchedProjectsRef.current.map(({ metadata }) => metadata.name),
              );
              getProjects()
                .then((refetched) => {
                  if (!isMounted.current) {
                    return;
                  }
                  const watchedNamesNow = new Set(
                    watchedProjectsRef.current.map(({ metadata }) => metadata.name),
                  );
                  const watchedByNameNow = new Map(
                    watchedProjectsRef.current.map((project) => [project.metadata.name, project]),
                  );
                  const canRecoverProject = (name: string): boolean => {
                    if (removedWatchedProjectNamesRef.current.has(name)) {
                      return false;
                    }
                    const watchedProject = watchedByNameNow.get(name);
                    return (
                      !watchedProject ||
                      (!isActiveProject(watchedProject) && !isTerminatingProject(watchedProject))
                    );
                  };
                  // Ignore projects the watch removed while the request was in flight; the watch
                  // event is newer than the list response. The poll below resolves from the
                  // filtered context list so callers only navigate once the project is available
                  // to route consumers.
                  setRefetchedProjects((current) => {
                    const nextByName = new Map<string, ProjectKind>();
                    current.forEach((project) => {
                      if (canRecoverProject(project.metadata.name)) {
                        nextByName.set(project.metadata.name, project);
                      }
                    });
                    refetched.forEach((project) => {
                      if (
                        canRecoverProject(project.metadata.name) &&
                        (!watchedNamesAtRequest.has(project.metadata.name) ||
                          watchedNamesNow.has(project.metadata.name))
                      ) {
                        nextByName.set(project.metadata.name, project);
                      }
                    });
                    const next = Array.from(nextByName.values());
                    return next.length === current.length &&
                      next.every((project, index) => project === current[index])
                      ? current
                      : next;
                  });
                })
                .catch(() => undefined)
                .finally(() => {
                  refetchInFlight = false;
                });
            }
            if (isMounted.current) {
              doCheckAgain();
            }
          }, 200);
        };
        doCheckAgain();
      }),
    [],
  );

  const contextValue = React.useMemo(
    () => ({
      projects: projects.toSorted(projectSorter),
      modelServingProjects: modelServingProjects.toSorted(projectSorter),
      nonActiveProjects: nonActiveProjects.toSorted(projectSorter),
      preferredProject: unifiedProjectSelectorEnabled
        ? loaded && !loadError
          ? projects.find(byName(preferredProject?.metadata.name)) ?? null
          : null
        : preferredProject,
      updatePreferredProject,
      loaded,
      loadError,
      waitForProject,
    }),
    [
      projects,
      modelServingProjects,
      nonActiveProjects,
      preferredProject,
      unifiedProjectSelectorEnabled,
      updatePreferredProject,
      loaded,
      loadError,
      waitForProject,
    ],
  );

  return (
    <ProjectsContext.Provider value={contextValue}>
      {unifiedProjectSelectorEnabled ? (
        <RhoaiWorkingProjectAdapter>{children}</RhoaiWorkingProjectAdapter>
      ) : (
        children
      )}
    </ProjectsContext.Provider>
  );
};

export default ProjectsContextProvider;
