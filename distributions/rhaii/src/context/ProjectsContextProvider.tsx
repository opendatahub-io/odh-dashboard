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
  parseStoredWorkingProjectName,
  readStoredWorkingProjectName,
} from '@odh-dashboard/ui-core/context/workingProjectStorage';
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
  ProjectAccessDeniedError,
  ProjectTerminatingError,
  fetchNamespaceByName,
  type RhaiiProject,
} from './fetchNamespaces';
import { DashboardNamespaceContext } from './DashboardNamespaceContext';
import { KnownProjectsContext } from './KnownProjectsContext';

const WAIT_FOR_PROJECT_TIMEOUT_MS = 30_000;
// One fallback lookup's deadline: longer than the page's wait (FETCH_TIMEOUT_MS)
// and the BFF's own 25-second limit.
const LISTED_LOOKUP_TIMEOUT_MS = 45_000;
const WAIT_FOR_PROJECT_POLL_MS = 2_000;
const RECENT_NAMESPACES_KEY = 'rhaii-recent-namespaces';
// Without the unified selector, names listed while discovery was unavailable
// are looked up by name before they are offered: at most this many, this many
// at a time.
const VERIFY_LISTED_LIMIT = 50;
const VERIFY_LISTED_CONCURRENCY = 4;
// Recent projects kept in browser storage; each is looked up again after a
// discovery failure, so the list stays short.
const MAX_RECENT_NAMES = 10;

const readRecentNames = (): string[] => {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(RECENT_NAMESPACES_KEY) ?? '[]');
    return Array.isArray(raw)
      ? raw
          .filter(
            (name): name is string =>
              typeof name === 'string' &&
              parseStoredWorkingProjectName(JSON.stringify(name)) === name,
          )
          .slice(0, MAX_RECENT_NAMES)
      : [];
  } catch {
    return [];
  }
};

/**
 * Merges by name; entries from `incoming` replace earlier ones, except that a
 * name listed without verified access (a discovery outage) never replaces a
 * project a lookup already verified. A reported `Terminating` phase still
 * applies even then, so a project deleted during the outage leaves the active
 * lists instead of staying selectable; a name
 * reported `Active` again afterwards waits for a lookup, since it may be a
 * new namespace reusing the name.
 */
const mergeProjects = (previous: RhaiiProject[], incoming: RhaiiProject[]): RhaiiProject[] => {
  const byProjectName = new Map(previous.map((project) => [project.metadata.name, project]));
  incoming.forEach((project) => {
    const known = byProjectName.get(project.metadata.name);
    if (project.accessUnverified && known && !known.accessUnverified) {
      if (project.status?.phase === NamespacePhase.Terminating) {
        // Being deleted takes effect now: the project leaves the active
        // lists.
        byProjectName.set(project.metadata.name, { ...known, status: project.status });
      } else if (known.status?.phase === NamespacePhase.Terminating) {
        // Active again after terminating: Kubernetes allows the name to be
        // reused, so the verified access may belong to the namespace that
        // went away. The entry stays unverified until a lookup decides it.
        byProjectName.set(project.metadata.name, project);
      }
      return;
    }
    byProjectName.set(project.metadata.name, project);
  });
  return [...byProjectName.values()];
};

type ProjectsContextProviderProps = {
  children: React.ReactNode;
};

/**
 * Host-side ProjectsContext for RHAII / xKS.
 * Loads namespaces via Core BFF and exposes them as ProjectKind-shaped values
 * so model-serving (and other packages) can consume ProjectsContext without
 * the OpenShift Project watch used by the main ODH frontend. On xKS they come
 * from the BFF's authorized namespace discovery; where that endpoint is absent
 * the namespace list is used.
 */
const ProjectsContextProvider: React.FC<ProjectsContextProviderProps> = ({ children }) => {
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const dashboardNamespace = React.useContext(DashboardNamespaceContext);
  const [projectData, setProjectData] = React.useState<RhaiiProject[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [loadError, setLoadError] = React.useState<Error | undefined>(undefined);
  const [listingUnavailable, setListingUnavailable] = React.useState(false);
  const [listedLookupsSettled, setListedLookupsSettled] = React.useState(false);
  // Whether the initial load was partial. Only then does the page wait for the
  // lookups below: a listing that turns partial later (a waitForProject poll)
  // never takes back a page that already reported itself loaded.
  const [initialListingUnavailable, setInitialListingUnavailable] = React.useState(false);
  // Recent projects as of mount: looked up after a discovery failure.
  const [recentNamesAtMount] = React.useState(readRecentNames);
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
          const isListingUnavailable = err instanceof NamespaceListUnavailableError;
          // A partial listing still carries the namespaces the BFF authorized.
          setProjectData(isListingUnavailable ? err.projects ?? [] : []);
          setListingUnavailable(isListingUnavailable);
          setInitialListingUnavailable(isListingUnavailable);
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

  const { projects, nonActiveProjects } = React.useMemo(() => {
    const active: RhaiiProject[] = [];
    const terminating: RhaiiProject[] = [];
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
    // Every namespace discovery returns is selectable: it returns one only
    // when the caller may get it, the unified project selector's rule. What
    // the caller may do there is checked by the pages that act on it. Names
    // listed while discovery was unavailable join once a lookup confirms them.
    return {
      projects: sorted.filter((project) => !project.accessUnverified),
      nonActiveProjects: terminating
        .filter((project) => !project.accessUnverified)
        .toSorted((a, b) => a.metadata.name.localeCompare(b.metadata.name)),
    };
  }, [dashboardNamespace, projectData]);

  // Projects a lookup denied this session. They are not offered again until
  // a lookup or a discovery result allows them.
  const [deniedNames, setDeniedNames] = React.useState<ReadonlySet<string>>(() => new Set());

  // Names listed while discovery was unavailable are offered for selection
  // too. Selecting one while the listing is partial looks it up by name first,
  // so it is watched only once the lookup confirms the caller may get it.
  const unverifiedProjects = React.useMemo(
    () =>
      projectData.filter(
        (project) =>
          project.accessUnverified &&
          project.status?.phase === NamespacePhase.Active &&
          // A name this session's lookup denied stays out until a lookup or a
          // discovery result verifies it again.
          !deniedNames.has(project.metadata.name) &&
          isAvailableProject(project.metadata.name, dashboardNamespace),
      ),
    [projectData, dashboardNamespace, deniedNames],
  );
  // Without the unified selector, names listed while discovery was
  // unavailable are looked up before the page reports itself loaded (see the
  // lookups below). Derived during render, so no commit reports the page
  // loaded with none of them yet.
  const awaitingListedLookups =
    !unifiedProjectSelectorEnabled &&
    loaded &&
    !loadError &&
    initialListingUnavailable &&
    (unverifiedProjects.length > 0 || !!storedPreferredName || recentNamesAtMount.length > 0) &&
    !listedLookupsSettled;

  React.useEffect(() => {
    if (
      !loaded ||
      awaitingListedLookups ||
      (listingUnavailable && unifiedProjectSelectorEnabled) ||
      loadError ||
      projects.length === 0 ||
      initializedFromStorage.current
    ) {
      return;
    }
    const storedProject = projects.find(byName(storedPreferredName));
    if (
      !storedProject &&
      !unifiedProjectSelectorEnabled &&
      listingUnavailable &&
      storedPreferredName
    ) {
      // Its lookup may still add it after the page loaded. Restoration stays
      // pending until it does, or until the user picks a project (which
      // replaces the stored name) or a denial clears it.
      return;
    }
    initializedFromStorage.current = true;
    if (storedProject) {
      setPreferredProject(storedProject);
    } else if (unifiedProjectSelectorEnabled) {
      // A fallback is not an explicit choice; retain the saved preference for a later load.
      setPreferredProject(projects.find(isAiProject) ?? projects[0]);
    }
  }, [
    loaded,
    awaitingListedLookups,
    listingUnavailable,
    unifiedProjectSelectorEnabled,
    loadError,
    projects,
    storedPreferredName,
  ]);

  // The latest lookup per project: an older one that resolves later must not
  // undo what a newer one decided.
  const lookupRevisionsRef = React.useRef(new Map<string, number>());
  // When each project's latest decision (an allow or a denial) was committed,
  // on one counter, so a poll can tell which decisions are newer than it.
  const decisionSeqRef = React.useRef(0);
  const decidedAtRef = React.useRef(new Map<string, number>());
  const recordDecision = React.useCallback((name: string) => {
    decisionSeqRef.current += 1;
    decidedAtRef.current.set(name, decisionSeqRef.current);
  }, []);

  // validateProject is defined below; the wait reads the latest one.
  const validateProjectRef = React.useRef<
    (name: string, signal?: AbortSignal) => Promise<RhaiiProject>
  >(() => Promise.reject(new Error('Not ready')));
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

        // The wait ends after this long, but a by-name lookup already in
        // flight may finish first: aborting it would reject a wait whose
        // project exists.
        let timedOut = false;
        let lookupInFlight = false;
        let lookupStartedAt = 0;
        const fail = () => {
          waitRejectRef.current = null;
          controller.abort();
          reject(new Error(`Timed out waiting for project "${projectName}"`));
        };
        let timer = setTimeout(() => {
          timedOut = true;
          if (!lookupInFlight) {
            fail();
            return;
          }
          // The lookup keeps its own deadline, counted from when it started:
          // a stalled one is aborted and the wait rejected, so the caller's
          // promise always settles.
          timer = setTimeout(
            fail,
            Math.max(0, lookupStartedAt + LISTED_LOOKUP_TIMEOUT_MS - Date.now()),
          );
          waitTimerRef.current = timer;
        }, WAIT_FOR_PROJECT_TIMEOUT_MS);
        waitTimerRef.current = timer;

        const poll = async (): Promise<void> => {
          if (controller.signal.aborted) {
            return;
          }
          // A lookup that decides a project while this poll waits is newer
          // than this poll's listing, which never undoes it.
          const decisionsAtStart = decisionSeqRef.current;
          const superseded = (name: string) =>
            (decidedAtRef.current.get(name) ?? 0) > decisionsAtStart;
          let listed: RhaiiProject[] | undefined;
          let partial = false;
          try {
            listed = await fetchNamespaces(controller.signal);
          } catch (err) {
            if (err instanceof NamespaceListUnavailableError) {
              listed = err.projects ?? [];
              partial = true;
            }
          }
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- signal may change during await
          if (controller.signal.aborted) {
            return;
          }
          // A name listed while discovery was unavailable is not usable yet.
          // Nor is one that is not Active, which the provider never offers,
          // or one a newer lookup decided.
          let found = listed?.find(
            (project) =>
              project.metadata.name === projectName &&
              !project.accessUnverified &&
              project.status?.phase === NamespacePhase.Active &&
              !superseded(projectName),
          );
          let foundByLookup = false;
          if (!found && partial) {
            // A partial listing is bounded to its candidates; look the project
            // up by name, through the revision-checked lookup so a newer
            // decision wins. A failed or not-yet-ready lookup is retried.
            lookupInFlight = true;
            lookupStartedAt = Date.now();
            found = await validateProjectRef
              .current(projectName, controller.signal)
              .catch(() => undefined);
            lookupInFlight = false;
            foundByLookup = !!found;
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- signal may change during await
            if (controller.signal.aborted) {
              return;
            }
          }
          if (found && listed) {
            clearTimeout(timer);
            waitRejectRef.current = null;
            const lookedUp = foundByLookup ? found : undefined;
            if (lookedUp) {
              // The looked-up project is committed below.
              recordDecision(projectName);
            }
            if (partial) {
              // Keep projects added by manual entry or remembered selections.
              // Entries a newer lookup decided (a denial, say) are not
              // restored from the older listing.
              setProjectData((previous) =>
                mergeProjects(previous, [
                  ...listed.filter((project) => !superseded(project.metadata.name)),
                  ...(lookedUp ? [lookedUp] : []),
                ]),
              );
            } else {
              // A complete listing is the caller's cluster list, which already
              // holds every project a by-name lookup could have verified, but
              // a project a newer lookup decided keeps that decision.
              setProjectData((previous) => [
                ...listed.filter((project) => !superseded(project.metadata.name)),
                ...previous.filter((project) => superseded(project.metadata.name)),
              ]);
            }
            setListingUnavailable(partial);
            if (!partial) {
              // A complete listing ends the initial episode, so a later partial
              // one never sends the page back to waiting.
              setInitialListingUnavailable(false);
            }
            resolve();
            return;
          }
          if (timedOut) {
            fail();
            return;
          }
          setTimeout(() => void poll(), WAIT_FOR_PROJECT_POLL_MS);
        };
        void poll();
      }),
    [cancelActiveWait, recordDecision],
  );

  const addProject = React.useCallback(
    (project: RhaiiProject) => {
      const { name } = project.metadata;
      if (
        !isAvailableProject(name, dashboardNamespace) ||
        project.status?.phase !== NamespacePhase.Active
      ) {
        return;
      }
      // An allow is a decision only once its project is cached: a lookup that
      // just answers a search neither adds the project nor overrides a listing.
      recordDecision(name);
      setProjectData((previous) => [...previous.filter((p) => p.metadata.name !== name), project]);
    },
    [dashboardNamespace, recordDecision],
  );

  const forgetProject = React.useCallback(
    (name: string) => {
      setProjectData((previous) => previous.filter((p) => p.metadata.name !== name));
      setDeniedNames((previous) => new Set(previous).add(name));
      // The working project follows: the selector must not keep offering it as
      // active while the pages report no project.
      setPreferredProject((previous) => (previous?.metadata.name === name ? null : previous));
      // Nor is a denied stored preference, where this provider owns it. With
      // the unified selector the shared working-project storage keeps its rule
      // of never being cleared on a failed lookup.
      let storedName: string | null = null;
      try {
        storedName = readStoredWorkingProjectName(localStorage);
      } catch {
        // Browser storage is optional.
      }
      if (!unifiedProjectSelectorEnabled && storedName === name) {
        setStoredPreferredName('');
      }
      // A denied or missing project is not looked up again on the next visit.
      try {
        localStorage.setItem(
          RECENT_NAMESPACES_KEY,
          JSON.stringify(readRecentNames().filter((item) => item !== name)),
        );
      } catch {
        // Browser storage is optional.
      }
    },
    [setStoredPreferredName, unifiedProjectSelectorEnabled],
  );

  const validateProject = React.useCallback(
    async (name: string, signal?: AbortSignal) => {
      const revision = (lookupRevisionsRef.current.get(name) ?? 0) + 1;
      lookupRevisionsRef.current.set(name, revision);
      const isLatest = () => lookupRevisionsRef.current.get(name) === revision;
      const superseded = () => new DOMException('The operation was aborted.', 'AbortError');
      const project = await fetchNamespaceByName(name, signal).catch((err: unknown) => {
        // A cancelled or superseded lookup decides nothing: its denial is not
        // reported as current, so callers do not prune what a newer lookup
        // allowed.
        if (signal?.aborted || !isLatest()) {
          throw superseded();
        }
        // A definitive denial revokes what this session cached for the
        // project, so it stops being offered as a target. A lookup that could
        // not be completed keeps it.
        if (err instanceof ProjectAccessDeniedError) {
          recordDecision(name);
          forgetProject(name);
        }
        // A project being deleted stops being offered or deployed to: the
        // cached entry takes the phase, and its recent entry is kept.
        if (err instanceof ProjectTerminatingError) {
          recordDecision(name);
          setProjectData((previous) =>
            previous.map((p) =>
              p.metadata.name === name
                ? { ...p, status: { ...p.status, phase: NamespacePhase.Terminating } }
                : p,
            ),
          );
          setPreferredProject((previous) => (previous?.metadata.name === name ? null : previous));
        }
        throw err;
      });
      if (signal?.aborted || !isLatest()) {
        throw superseded();
      }
      if (!isAvailableProject(project.metadata.name, dashboardNamespace)) {
        throw new Error('No access to that project, or it does not exist.');
      }
      setDeniedNames((previous) => {
        if (!previous.has(name)) {
          return previous;
        }
        const next = new Set(previous);
        next.delete(name);
        return next;
      });
      return project;
    },
    [dashboardNamespace, forgetProject, recordDecision],
  );
  React.useEffect(() => {
    validateProjectRef.current = validateProject;
  }, [validateProject]);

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
        if (error instanceof ProjectAccessDeniedError) {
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
      // The same first-project rule as the selector, which counts every
      // project it offers (names listed during an outage included): only an
      // empty selector makes the added project the working one.
      if (
        listingUnavailable &&
        projects.length === 0 &&
        unverifiedProjects.length === 0 &&
        !preferredProject
      ) {
        updatePreferredProject(project);
      }
    },
    [
      addProject,
      validateProject,
      rememberRecentProject,
      listingUnavailable,
      projects.length,
      unverifiedProjects.length,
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
      [
        ...projects.map((project) => ({
          project,
          name: project.metadata.name,
          displayName: getDisplayNameFromK8sResource(project),
        })),
        // Only the name is offered until a lookup verifies access, so the
        // resource is not handed to consumers.
        ...unverifiedProjects.map((project) => ({
          name: project.metadata.name,
          displayName: getDisplayNameFromK8sResource(project),
        })),
      ].toSorted((a, b) => a.name.localeCompare(b.name)),
    [projects, unverifiedProjects],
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
      // Only a project this provider just validated is added, as the BFF
      // reported it; persisted data grants nothing.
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

  // Each call starts its own lookup, keyed by name; an older one resolving
  // after a newer selection must not undo it. Every selection counts, in
  // either mode: a listed one taking effect at once still supersedes a
  // lookup a partial-listing selection left in flight.
  const selectionSeqRef = React.useRef(0);
  const changeWorkingProject = React.useCallback(
    (identity: { name: string }) => {
      selectionSeqRef.current += 1;
      const seq = selectionSeqRef.current;
      if (status !== 'listing-unavailable') {
        selectProject(identity);
        return;
      }
      return validateProject(identity.name).then((project) => {
        addProject(project);
        // A newer selection wins, over the route recovery too.
        if (seq !== selectionSeqRef.current) {
          return;
        }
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

  // Without the unified selector the page's own selector offers only verified
  // projects and has no manual entry, so after a discovery failure it would
  // show none. The names the fallback listed are looked up by name instead,
  // the stored preference first, and each one the lookup verifies is added.
  // The page waits for these lookups rather than reporting no projects
  // meanwhile.
  // Read when a discovery failure starts the lookups, not as dependencies:
  // each verified project changes them, and must not restart the lookups.
  const listedInputsRef = React.useRef({
    unverifiedProjects,
    storedPreferredName,
    addProject,
    projectData,
    deniedNames,
  });
  React.useEffect(() => {
    listedInputsRef.current = {
      unverifiedProjects,
      storedPreferredName,
      addProject,
      projectData,
      deniedNames,
    };
  }, [unverifiedProjects, storedPreferredName, addProject, projectData, deniedNames]);
  // Once the page has stopped waiting for these lookups, a restart (for
  // example the dashboard namespace arriving late) runs them in the
  // background instead of taking the loaded page back.
  const listedLookupsSettledOnceRef = React.useRef(false);
  const listedLookupsDeadlineRef = React.useRef<number>();
  const settleListedLookups = React.useCallback(() => {
    listedLookupsSettledOnceRef.current = true;
    setListedLookupsSettled(true);
  }, []);
  // The running lookups' queue: names a later poll lists while the listing
  // stays partial join it without restarting the lookups in flight.
  const listedLookupQueueRef = React.useRef<((names: string[]) => void) | null>(null);
  React.useEffect(() => {
    if (unifiedProjectSelectorEnabled || status !== 'listing-unavailable') {
      return undefined;
    }
    const controller = new AbortController();
    // The requests in flight, aborted with the lookups.
    const requests = new Set<AbortController>();
    const queue: string[] = [];
    const queued = new Set<string>();
    let active = 0;
    if (!listedLookupsSettledOnceRef.current) {
      setListedLookupsSettled(false);
    }
    // The page waits at most this long in all, however often the lookups
    // restart before they settle; later lookups still add projects.
    listedLookupsDeadlineRef.current ??= Date.now() + FETCH_TIMEOUT_MS;
    const deadline = setTimeout(
      settleListedLookups,
      Math.max(0, listedLookupsDeadlineRef.current - Date.now()),
    );
    const settleIfDone = () => {
      if (!controller.signal.aborted && active === 0 && queue.length === 0) {
        clearTimeout(deadline);
        settleListedLookups();
      }
    };
    const worker = async (): Promise<void> => {
      active += 1;
      while (!controller.signal.aborted && queue.length > 0) {
        const name = queue.shift();
        if (name === undefined) {
          break;
        }
        // Each request has its own deadline, longer than the page's, so a
        // stalled one frees its worker for the next name while one that
        // finishes after the page loaded still adds its project.
        const request = new AbortController();
        requests.add(request);
        const requestDeadline = setTimeout(() => request.abort(), LISTED_LOOKUP_TIMEOUT_MS);
        try {
          // Through validateProject, so a newer lookup's decision wins; it
          // rejects once the lookups are cancelled.
          // eslint-disable-next-line no-await-in-loop
          const project = await validateProjectRef.current(name, request.signal);
          listedInputsRef.current.addProject(project);
        } catch {
          // A denial forgets the name; a lookup that failed leaves it unverified.
        } finally {
          clearTimeout(requestDeadline);
          requests.delete(request);
        }
      }
      active -= 1;
      settleIfDone();
    };
    // Queues the names not yet verified, denied or queued, up to the limit,
    // and starts workers for them. Returns how many it queued.
    const enqueue = (names: string[]): number => {
      const { projectData: known, deniedNames: denied } = listedInputsRef.current;
      const verified = new Set(
        known.filter((project) => !project.accessUnverified).map(({ metadata }) => metadata.name),
      );
      let added = 0;
      for (const name of names) {
        if (
          queued.size < VERIFY_LISTED_LIMIT &&
          !queued.has(name) &&
          !verified.has(name) &&
          !denied.has(name) &&
          isAvailableProject(name, dashboardNamespace)
        ) {
          queued.add(name);
          queue.push(name);
          added += 1;
        }
      }
      while (active < VERIFY_LISTED_CONCURRENCY && queue.length > 0) {
        void worker();
      }
      return added;
    };

    const { unverifiedProjects: listed, storedPreferredName: preferred } = listedInputsRef.current;
    // The stored preference and recent projects too: where the caller cannot
    // list namespaces, nothing is listed, but an exact lookup still works.
    const initial = [
      ...(preferred ? [preferred] : []),
      ...recentNamesAtMount,
      ...listed.map((project) => project.metadata.name),
    ];
    if (enqueue(initial) === 0) {
      clearTimeout(deadline);
      settleListedLookups();
    }
    listedLookupQueueRef.current = enqueue;
    return () => {
      if (listedLookupQueueRef.current === enqueue) {
        listedLookupQueueRef.current = null;
      }
      controller.abort();
      requests.forEach((request) => request.abort());
      clearTimeout(deadline);
    };
  }, [
    unifiedProjectSelectorEnabled,
    status,
    recentNamesAtMount,
    dashboardNamespace,
    settleListedLookups,
  ]);
  React.useEffect(() => {
    listedLookupQueueRef.current?.(unverifiedProjects.map(({ metadata }) => metadata.name));
  }, [unverifiedProjects]);

  const contextValue = React.useMemo<ProjectsContextType>(
    () => ({
      projects,
      // Every discovered project. A page that lists deployments where the
      // caller may not view them reports the denial, so the caller can ask
      // for access.
      modelServingProjects: projects,
      nonActiveProjects,
      preferredProject:
        loaded && !loadError
          ? projects.find(byName(preferredProject?.metadata.name)) ?? null
          : null,
      updatePreferredProject,
      loaded: loaded && !awaitingListedLookups,
      loadError,
      listingUnavailable,
      waitForProject,
    }),
    [
      awaitingListedLookups,
      projects,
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
      <KnownProjectsContext.Provider value={projectData}>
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
      </KnownProjectsContext.Provider>
    </ProjectsContext.Provider>
  );
};

export default ProjectsContextProvider;
