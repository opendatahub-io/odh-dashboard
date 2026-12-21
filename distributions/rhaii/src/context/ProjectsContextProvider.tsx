import * as React from 'react';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { ProjectsContext, type ProjectsContextType } from '@odh-dashboard/ui-core';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import {
  byName,
  getDisplayNameFromK8sResource,
  isAvailableProject,
  isAiProject,
  NamespacePhase,
} from '@odh-dashboard/k8s-core';
import { useBrowserStorage } from '@odh-dashboard/ui-core/hooks/useBrowserStorage';
import { PREFERRED_NAMESPACE_STORAGE_KEY } from '@odh-dashboard/ui-core/context/getStoredPreferredProject';
import { useRecentProjects } from '@odh-dashboard/ui-core/hooks/useRecentProjects';
import {
  WorkingProjectProvider,
  type ProjectIdentity,
  type WorkingProjectContextType,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import type { RouteProjectInput } from '@odh-dashboard/foundation';
import { useWorkingProjectSynchronization } from '@odh-dashboard/ui-core/hooks/useWorkingProjectSynchronization';
import fetchNamespaces, {
  FETCH_TIMEOUT_MS,
  NamespaceListUnavailableError,
  NamespaceUnavailableError,
  fetchNamespaceByName,
} from './fetchNamespaces';
import { DashboardNamespaceContext } from './DashboardNamespaceContext';

const WAIT_FOR_PROJECT_TIMEOUT_MS = 30_000;
const WAIT_FOR_PROJECT_POLL_MS = 2_000;
const RECENT_NAMESPACES_KEY = 'rhaii-recent-namespaces';

type ProjectsContextProviderProps = {
  children: React.ReactNode;
};

/**
 * Host-side ProjectsContext for RHAII / xKS.
 * Loads namespaces via Core BFF and exposes them as ProjectKind-shaped values
 * so model-serving (and other packages) can consume ProjectsContext without
 * the OpenShift Project watch used by the main ODH frontend.
 */
const ProjectsContextProvider: React.FC<ProjectsContextProviderProps> = ({ children }) => {
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const dashboardNamespace = React.useContext(DashboardNamespaceContext);
  const [projectData, setProjectData] = React.useState<ProjectKind[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [loadError, setLoadError] = React.useState<Error | undefined>(undefined);
  const [listingUnavailable, setListingUnavailable] = React.useState(false);
  const [storedPreferredName, setStoredPreferredName] = useBrowserStorage<string>(
    PREFERRED_NAMESPACE_STORAGE_KEY,
    '',
  );
  const [preferredProject, setPreferredProject] =
    React.useState<ProjectsContextType['preferredProject']>(null);
  const initializedFromStorage = React.useRef(false);
  const routeSyncs = React.useRef(new Map<symbol, RouteProjectInput>());
  const [, setRouteSyncVersion] = React.useState(0);

  const registerProjectRouteSync = React.useCallback<
    NonNullable<WorkingProjectContextType['registerProjectRouteSync']>
  >((route) => {
    const owner = Symbol('rhaii-project-route-sync');
    if (route !== undefined) {
      routeSyncs.current.set(owner, route);
      setRouteSyncVersion((version) => version + 1);
    }
    return () => {
      routeSyncs.current.delete(owner);
      if (route !== undefined) {
        setRouteSyncVersion((version) => version + 1);
      }
    };
  }, []);

  // Fetch once on mount. The BFF exposes a REST endpoint (not a watch),
  // so there is no streaming refresh. waitForProject handles the case
  // where a newly-created namespace needs to appear.
  React.useEffect(() => {
    let unmounted = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    const load = async (): Promise<void> => {
      try {
        const projects = await fetchNamespaces(controller.signal);
        if (!unmounted) {
          setProjectData(projects);
          setLoadError(undefined);
          setListingUnavailable(false);
        }
      } catch (err) {
        if (!unmounted) {
          setProjectData([]);
          const isListingUnavailable =
            unifiedProjectSelectorEnabled || err instanceof NamespaceListUnavailableError;
          setListingUnavailable(isListingUnavailable);
          setLoadError(
            isListingUnavailable ? undefined : err instanceof Error ? err : new Error(String(err)),
          );
        }
      } finally {
        clearTimeout(timer);
        if (!unmounted) {
          setLoaded(true);
        }
      }
    };

    setLoaded(false);
    void load();

    return () => {
      unmounted = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [unifiedProjectSelectorEnabled]);

  const updatePreferredProject = React.useCallback(
    (project: ProjectKind | null) => {
      setPreferredProject(project);
      if (project) {
        setStoredPreferredName(project.metadata.name);
      } else if (!unifiedProjectSelectorEnabled) {
        setStoredPreferredName('');
      }
    },
    [setStoredPreferredName, unifiedProjectSelectorEnabled],
  );

  const { projects, modelServingProjects, nonActiveProjects } = React.useMemo(() => {
    const active: ProjectKind[] = [];
    const terminating: ProjectKind[] = [];
    for (const project of projectData) {
      if (!isAvailableProject(project.metadata.name, dashboardNamespace)) {
        continue;
      }
      if (project.status?.phase === NamespacePhase.Active) {
        active.push(project);
      } else {
        terminating.push(project);
      }
    }
    const sorted = active.toSorted((a, b) => a.metadata.name.localeCompare(b.metadata.name));
    return {
      projects: sorted,
      // On xKS every available namespace is a valid deployment target.
      modelServingProjects: sorted,
      nonActiveProjects: terminating.toSorted((a, b) =>
        a.metadata.name.localeCompare(b.metadata.name),
      ),
    };
  }, [dashboardNamespace, projectData]);

  React.useEffect(() => {
    if (
      !loaded ||
      (listingUnavailable && unifiedProjectSelectorEnabled) ||
      loadError ||
      projects.length === 0 ||
      initializedFromStorage.current
    ) {
      return;
    }
    initializedFromStorage.current = true;
    const storedProject = projects.find(byName(storedPreferredName));
    if (storedProject) {
      setPreferredProject(storedProject);
    } else if (unifiedProjectSelectorEnabled) {
      // A fallback is not an explicit choice; retain the saved preference for a later load.
      setPreferredProject(projects.find(isAiProject) ?? projects[0]);
    }
  }, [
    loaded,
    listingUnavailable,
    unifiedProjectSelectorEnabled,
    loadError,
    projects,
    storedPreferredName,
  ]);

  const waitControllerRef = React.useRef<AbortController | null>(null);
  const waitTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const waitRejectRef = React.useRef<((reason: Error) => void) | null>(null);

  const cancelActiveWait = React.useCallback(() => {
    waitRejectRef.current?.(new DOMException('The operation was aborted.', 'AbortError'));
    waitRejectRef.current = null;
    waitControllerRef.current?.abort();
    waitControllerRef.current = null;
    if (waitTimerRef.current != null) {
      clearTimeout(waitTimerRef.current);
      waitTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => () => cancelActiveWait(), [cancelActiveWait]);

  const waitForProject = React.useCallback<ProjectsContextType['waitForProject']>(
    (projectName) =>
      new Promise((resolve, reject) => {
        cancelActiveWait();
        const controller = new AbortController();
        waitControllerRef.current = controller;
        waitRejectRef.current = reject;

        const timer = setTimeout(() => {
          waitRejectRef.current = null;
          controller.abort();
          reject(new Error(`Timed out waiting for project "${projectName}"`));
        }, WAIT_FOR_PROJECT_TIMEOUT_MS);
        waitTimerRef.current = timer;

        const poll = async (): Promise<void> => {
          if (controller.signal.aborted) {
            return;
          }
          try {
            const fresh = await fetchNamespaces(controller.signal);
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- signal may change during await
            if (controller.signal.aborted) {
              return;
            }
            if (fresh.find(byName(projectName))) {
              clearTimeout(timer);
              waitRejectRef.current = null;
              setProjectData(fresh);
              resolve();
              return;
            }
          } catch {
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- signal may change during await
            if (controller.signal.aborted) {
              return;
            }
          }
          setTimeout(() => void poll(), WAIT_FOR_PROJECT_POLL_MS);
        };
        void poll();
      }),
    [cancelActiveWait],
  );

  const addProject = React.useCallback(
    (project: ProjectKind) => {
      const { name } = project.metadata;
      if (
        !isAvailableProject(name, dashboardNamespace) ||
        project.status?.phase !== NamespacePhase.Active
      ) {
        return;
      }
      setProjectData((previous) => [...previous.filter((p) => p.metadata.name !== name), project]);
    },
    [dashboardNamespace],
  );

  const validateProject = React.useCallback(
    async (name: string, signal?: AbortSignal) => {
      const project = await fetchNamespaceByName(name, signal);
      if (signal?.aborted) {
        throw new DOMException('The operation was aborted.', 'AbortError');
      }
      if (!isAvailableProject(project.metadata.name, dashboardNamespace)) {
        throw new Error('No access to that project, or it does not exist.');
      }
      return project;
    },
    [dashboardNamespace],
  );

  const discoverProject = React.useCallback(
    async (name: string, signal: AbortSignal) => {
      const project = await validateProject(name, signal);
      return { name, displayName: getDisplayNameFromK8sResource(project) };
    },
    [validateProject],
  );

  const restoreRecentProject = React.useCallback(
    async (name: string, signal: AbortSignal) => {
      try {
        return await validateProject(name, signal);
      } catch (error) {
        if (error instanceof NamespaceUnavailableError) {
          return null;
        }
        throw error;
      }
    },
    [validateProject],
  );
  const rememberRecentProject = useRecentProjects({
    storageKey: RECENT_NAMESPACES_KEY,
    enabled: unifiedProjectSelectorEnabled && loaded && !loadError && listingUnavailable,
    validateProject: restoreRecentProject,
    onProjectRestored: addProject,
  });

  const rememberProject = React.useCallback(
    async (name: string, signal: AbortSignal) => {
      const project = await validateProject(name, signal);
      addProject(project);
      rememberRecentProject(name);
      if (listingUnavailable && projects.length === 0 && !preferredProject) {
        updatePreferredProject(project);
      }
    },
    [
      addProject,
      validateProject,
      rememberRecentProject,
      listingUnavailable,
      projects.length,
      preferredProject,
      updatePreferredProject,
    ],
  );

  const status = !loaded
    ? 'loading'
    : loadError
    ? 'project-source-error'
    : listingUnavailable
    ? 'listing-unavailable'
    : 'listed';
  const identities = React.useMemo(
    () =>
      projects.map((project) => ({
        project,
        name: project.metadata.name,
        displayName: getDisplayNameFromK8sResource(project),
      })),
    [projects],
  );
  const selectProject = React.useCallback(
    (identity: { name: string }) => {
      const project = projects.find(byName(identity.name));
      if (project && !loadError && loaded) {
        const routeEntry = Array.from(routeSyncs.current.entries()).at(-1);
        const route = routeEntry?.[1];
        if (route?.kind === 'invalid') {
          if (routeEntry) {
            routeSyncs.current.delete(routeEntry[0]);
            setRouteSyncVersion((version) => version + 1);
          }
          updatePreferredProject(project);
          route.recover?.(project.metadata.name);
          return;
        }
        updatePreferredProject(project);
      }
    },
    [projects, loaded, loadError, updatePreferredProject],
  );

  // The sync hook passes the exact validated identity to onProjectValidated.
  // Keep each request's resource separate, even for concurrent lookups of the same name.
  const validatedProjects = React.useRef(new WeakMap<ProjectIdentity, ProjectKind>());
  const onProjectValidated = React.useCallback(
    (identity: ProjectIdentity) => {
      const project = validatedProjects.current.get(identity);
      if (project) {
        addProject(project);
        validatedProjects.current.delete(identity);
      }
    },
    [addProject],
  );
  useWorkingProjectSynchronization({
    projects: identities,
    activeProject: preferredProject ? { name: preferredProject.metadata.name } : null,
    status: unifiedProjectSelectorEnabled ? status : 'project-source-error',
    onProjectChange: selectProject,
    validateCandidate: async (name, signal) => {
      try {
        const project = await validateProject(name, signal);
        const identity = { name, displayName: getDisplayNameFromK8sResource(project) };
        validatedProjects.current.set(identity, project);
        return identity;
      } catch {
        return null;
      }
    },
    onProjectValidated,
  });

  const changeWorkingProject = React.useCallback(
    (identity: { name: string }) => {
      if (status !== 'listing-unavailable') {
        selectProject(identity);
        return;
      }
      return validateProject(identity.name).then((project) => {
        addProject(project);
        const routeEntry = Array.from(routeSyncs.current.entries()).at(-1);
        const route = routeEntry?.[1];
        if (route?.kind === 'invalid' && routeEntry) {
          routeSyncs.current.delete(routeEntry[0]);
          setRouteSyncVersion((version) => version + 1);
          updatePreferredProject(project);
          route.recover?.(project.metadata.name);
        } else {
          updatePreferredProject(project);
        }
      });
    },
    [status, validateProject, addProject, updatePreferredProject, selectProject],
  );

  const contextValue = React.useMemo<ProjectsContextType>(
    () => ({
      projects,
      modelServingProjects,
      nonActiveProjects,
      preferredProject:
        loaded && !loadError
          ? projects.find(byName(preferredProject?.metadata.name)) ?? null
          : null,
      updatePreferredProject,
      loaded,
      loadError,
      listingUnavailable,
      waitForProject,
    }),
    [
      projects,
      modelServingProjects,
      nonActiveProjects,
      preferredProject,
      updatePreferredProject,
      loaded,
      loadError,
      listingUnavailable,
      waitForProject,
    ],
  );

  return (
    <ProjectsContext.Provider value={contextValue}>
      {unifiedProjectSelectorEnabled ? (
        <WorkingProjectProvider
          status={status}
          sourceError={loadError}
          projects={identities}
          activeProject={preferredProject ? { name: preferredProject.metadata.name } : null}
          onProjectChange={changeWorkingProject}
          discoverProject={status === 'listing-unavailable' ? discoverProject : undefined}
          rememberProject={status === 'listing-unavailable' ? rememberProject : undefined}
          registerProjectRouteSync={registerProjectRouteSync}
        >
          {children}
        </WorkingProjectProvider>
      ) : (
        children
      )}
    </ProjectsContext.Provider>
  );
};

export default ProjectsContextProvider;
