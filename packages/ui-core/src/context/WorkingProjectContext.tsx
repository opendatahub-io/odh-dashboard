import * as React from 'react';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import type { RouteProjectInput, WorkingProjectIdentity } from '@odh-dashboard/foundation';

/** The existing ui-core contract shares the platform-neutral identity with the resolution policy. */
export type ProjectIdentity = WorkingProjectIdentity & {
  /** Host-provided full resource for consumers that need Kubernetes project data. */
  project?: ProjectKind;
};

/** A mounted surface owns the destination URL for an externally synchronized selection. */
export type WorkingProjectNavigationTransaction = {
  commit: () => void;
  cancel: () => void;
};

export type WorkingProjectNavigation = (
  project: ProjectIdentity,
  transaction: WorkingProjectNavigationTransaction,
) => void;

export type WorkingProjectChangeRequest = {
  /** Confirmation body. Required for every project-change request. */
  description: React.ReactNode;
  /** Optional modal title. Defaults to `Switch projects?`. */
  title?: React.ReactNode;
  /** Optional primary action label. Defaults to `Continue`. */
  confirmLabel?: string;
  /** Whether modal title displays its warning icon. Defaults to true. */
  showTitleIcon?: boolean;
  /**
   * Whether cancelling reopens the project selector. Defaults to true to preserve form discard
   * behavior. Set false for flows that own their pending navigation outside the selector.
   */
  reopenSelectorOnCancel?: boolean;
  /** Called after shared pending state is cancelled. Must not select another project. */
  onCancel?: () => void;
  /**
   * Completes the feature-owned project change, including reset, selection, and navigation.
   * Clear or reset any dirty state before selecting the project or navigating so the navigation
   * blocker does not open a second unsaved-changes confirmation. May be synchronous or
   * asynchronous. Failures keep the confirmation modal open for retry.
   */
  onConfirm: () => void | Promise<void>;
};

/**
 * Builds the confirmation request for a project change.
 *
 * The handler may be called more than once for the same pending change so the latest callback
 * and state can be used when confirmation is submitted. Keep it pure; perform side effects such
 * as resetting state, selecting the project, navigation, or tracking inside `onConfirm`.
 */
export type WorkingProjectChangeHandler = (project: ProjectIdentity) => WorkingProjectChangeRequest;
export type WorkingProjectVisibilityFilter = (projectName: string) => boolean;

type RegisteredWorkingProjectChangeHandler = {
  owner: symbol;
  handler: WorkingProjectChangeHandler;
};

type PendingWorkingProjectChange = {
  owner: symbol;
  project: ProjectIdentity;
  handler: WorkingProjectChangeHandler;
  request: WorkingProjectChangeRequest;
};

/** Lifecycle of the host's project source as exposed through the working-project context. */
export const WorkingProjectStatusValue = {
  /** No working-project provider is mounted above the consumer. */
  ProviderAbsent: 'provider-absent',
  /** The host is still loading the project source. */
  Loading: 'loading',
  /** The project source is available and an active project is selected. */
  Listed: 'listed',
  /** The project source loaded successfully, but no projects are available. */
  EmptyList: 'empty-list',
  /** Projects are available, but no project is currently selected. */
  NoProjectSelected: 'no-project-selected',
  /** The host cannot list projects, but may provide individually validated identities. */
  ListingUnavailable: 'listing-unavailable',
  /** The host project source failed to load. */
  ProjectSourceError: 'project-source-error',
  /** The current route names a project that is not available. */
  RouteInvalid: 'route-invalid',
} as const;

export type WorkingProjectStatus =
  (typeof WorkingProjectStatusValue)[keyof typeof WorkingProjectStatusValue];

const PROJECT_SELECTION_STATUSES = new Set<WorkingProjectStatus>([
  WorkingProjectStatusValue.Loading,
  WorkingProjectStatusValue.ProjectSourceError,
  WorkingProjectStatusValue.NoProjectSelected,
]);

export const requiresWorkingProjectSelection = (status: WorkingProjectStatus): boolean =>
  PROJECT_SELECTION_STATUSES.has(status);

export const isInvalidWorkingProjectRoute = (
  status: WorkingProjectStatus,
  routeProjectName: string | undefined,
  projects: readonly ProjectIdentity[],
): boolean =>
  Boolean(routeProjectName) &&
  (status === WorkingProjectStatusValue.Listed ||
    status === WorkingProjectStatusValue.RouteInvalid) &&
  !projects.some((project) => project.name === routeProjectName);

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

export const WorkingProjectStatusLabelValue: Record<WorkingProjectStatus, string> = {
  /** Displayed when no provider is mounted or the project source is unavailable. */
  [WorkingProjectStatusValue.ProviderAbsent]: 'Projects unavailable',
  /** Displayed while the host is loading projects. */
  [WorkingProjectStatusValue.Loading]: 'Loading projects',
  /** Active projects use a dynamic `Project: <name>` label instead. */
  [WorkingProjectStatusValue.Listed]: '',
  /** Displayed when the project list is empty. */
  [WorkingProjectStatusValue.EmptyList]: 'No projects',
  /** Displayed when projects exist but no project is selected. */
  [WorkingProjectStatusValue.NoProjectSelected]: 'No project selected',
  /** Displayed when the host cannot list projects but has not reported a source error. */
  [WorkingProjectStatusValue.ListingUnavailable]: 'Projects unavailable',
  /** Displayed when the host project source fails. */
  [WorkingProjectStatusValue.ProjectSourceError]: 'Projects unavailable',
  /** Invalid routes do not select the unavailable project. */
  [WorkingProjectStatusValue.RouteInvalid]: 'No project selected',
};

export const WorkingProjectSelectorLabelValue = {
  /** Title used by the project-selection modal. */
  ModalTitle: 'Working project',
} as const;

export type WorkingProjectContextType = {
  status: WorkingProjectStatus;
  /** Error reported by the host project source, when available. */
  sourceError?: Error;
  projects: readonly ProjectIdentity[];
  activeProject: ProjectIdentity | null;
  /**
   * Selects immediately and bypasses any change handler.
   * The returned promise completes when host selection finishes.
   */
  selectProject: (project: ProjectIdentity) => void | Promise<void>;
  /**
   * Requests a project change. Without a handler, selection is immediate.
   * With a handler, the feature owns reset, selection, and navigation in `onConfirm`.
   */
  requestProjectChange?: (project: ProjectIdentity) => void | Promise<void>;
  hasProjectChangeHandler?: boolean;
  pendingProjectChange?: WorkingProjectChangeRequest;
  isConfirmingProjectChange?: boolean;
  projectChangeError?: Error;
  confirmProjectChange?: () => ProjectIdentity | undefined | Promise<ProjectIdentity | undefined>;
  cancelProjectChange?: () => void;
  /** Optional host-owned discovery; no API or persistence behavior lives in ui-core. */
  discoverProject?: (name: string, signal: AbortSignal) => Promise<ProjectIdentity>;
  rememberProject?: (name: string, signal: AbortSignal) => Promise<void>;
  /** Registers a temporary, feature-owned filter for normal project navigation. */
  registerProjectVisibilityFilter?: (filter: WorkingProjectVisibilityFilter) => () => void;
  registerProjectNavigation?: (navigate: WorkingProjectNavigation) => () => void;
  /** Mark a route that writes its URL project into the preference. */
  registerProjectRouteSync?: (route?: RouteProjectInput) => () => void;
  cancelProjectNavigation?: () => void;
  /** Register the mounted unsaved-change blocker's reset, without sharing route shapes. */
  registerProjectNavigationBlocker?: (reset: () => void) => () => void;
  /**
   * Registers the active feature's project-change behavior.
   * Prefer useProjectChangeHandler for feature components so callback updates do not replace the
   * registration while a confirmation is pending. Return the cleanup function from the owning
   * effect. Only one handler is active.
   * The shared selector owns confirmation, loading, errors, retry, and cancellation.
   */
  registerProjectChangeHandler?: (handler: WorkingProjectChangeHandler) => () => void;
};

export type WorkingProjectProviderProps = {
  children: React.ReactNode;
  projects: readonly ProjectIdentity[];
  activeProject: ProjectIdentity | null;
  onProjectChange: WorkingProjectContextType['selectProject'];
  sourceError?: Error;
  discoverProject?: WorkingProjectContextType['discoverProject'];
  rememberProject?: WorkingProjectContextType['rememberProject'];
  registerProjectNavigation?: (navigate: WorkingProjectNavigation) => () => void;
  registerProjectRouteSync?: (route?: RouteProjectInput) => () => void;
  cancelProjectNavigation?: () => void;
  registerProjectNavigationBlocker?: (reset: () => void) => () => void;
  /** Omit for a successfully listed source; only a host adapter knows its lifecycle. */
  status?: Exclude<WorkingProjectStatus, 'provider-absent' | 'empty-list' | 'no-project-selected'>;
};

export const WorkingProjectContext = React.createContext<WorkingProjectContextType>({
  status: WorkingProjectStatusValue.ProviderAbsent,
  sourceError: undefined,
  projects: [],
  activeProject: null,
  selectProject: () => undefined,
  hasProjectChangeHandler: false,
});

const noProjects: readonly ProjectIdentity[] = [];

const getWorkingProjectStatus = (
  sourceStatus: NonNullable<WorkingProjectProviderProps['status']>,
  projects: readonly ProjectIdentity[],
  activeProject: ProjectIdentity | null,
): WorkingProjectStatus => {
  if (sourceStatus !== WorkingProjectStatusValue.Listed) {
    return sourceStatus;
  }

  if (projects.length === 0) {
    return WorkingProjectStatusValue.EmptyList;
  }

  return activeProject && projects.some(({ name }) => name === activeProject.name)
    ? WorkingProjectStatusValue.Listed
    : WorkingProjectStatusValue.NoProjectSelected;
};

export const WorkingProjectProvider: React.FC<WorkingProjectProviderProps> = ({
  children,
  projects,
  activeProject,
  onProjectChange,
  sourceError,
  discoverProject,
  rememberProject,
  registerProjectNavigation,
  registerProjectRouteSync,
  cancelProjectNavigation,
  registerProjectNavigationBlocker,
  status: sourceStatus = WorkingProjectStatusValue.Listed,
}) => {
  const [visibilityFilters, setVisibilityFilters] = React.useState<
    Map<symbol, WorkingProjectVisibilityFilter>
  >(() => new Map());
  const visibilityFiltersRef = React.useRef(visibilityFilters);
  React.useLayoutEffect(() => {
    visibilityFiltersRef.current = visibilityFilters;
  }, [visibilityFilters]);
  const registerVisibilityFilter = React.useCallback((filter: WorkingProjectVisibilityFilter) => {
    const owner = Symbol('working-project-visibility-filter');
    setVisibilityFilters((current) => new Map(current).set(owner, filter));
    return () => {
      setVisibilityFilters((current) => {
        if (!current.has(owner)) {
          return current;
        }
        const next = new Map(current);
        next.delete(owner);
        return next;
      });
    };
  }, []);
  const isProjectVisible = React.useCallback(
    (projectName: string) =>
      Array.from(visibilityFiltersRef.current.values()).every((filter) => filter(projectName)),
    [],
  );
  // A list supplied while loading or after an error may be stale. With listing unavailable,
  // only identities explicitly supplied by the host have been validated.
  const sourceProjects =
    sourceStatus === WorkingProjectStatusValue.Loading ||
    sourceStatus === WorkingProjectStatusValue.ProjectSourceError
      ? noProjects
      : projects;
  const projectVisibilityFilters = Array.from(visibilityFilters.values());
  const knownProjects = visibilityFilters.size
    ? sourceProjects.filter(({ name }) => projectVisibilityFilters.every((filter) => filter(name)))
    : sourceProjects;
  const status = getWorkingProjectStatus(sourceStatus, knownProjects, activeProject);
  const knownActiveProject = knownProjects.find(({ name }) => name === activeProject?.name) ?? null;
  const filteredDiscoverProject = React.useMemo(
    () =>
      discoverProject
        ? async (name: string, signal: AbortSignal): Promise<ProjectIdentity> => {
            if (!isProjectVisible(name)) {
              throw new Error('No access to that project, or it is not available.');
            }
            const project = await discoverProject(name, signal);
            if (!isProjectVisible(project.name)) {
              throw new Error('No access to that project, or it is not available.');
            }
            return project;
          }
        : undefined,
    [discoverProject, isProjectVisible],
  );
  const filteredRememberProject = React.useMemo(
    () =>
      rememberProject
        ? async (name: string, signal: AbortSignal): Promise<void> => {
            if (!isProjectVisible(name)) {
              throw new Error('That project is not available in the project selector.');
            }
            return rememberProject(name, signal);
          }
        : undefined,
    [isProjectVisible, rememberProject],
  );
  const changeHandler = React.useRef<RegisteredWorkingProjectChangeHandler>();
  const [hasProjectChangeHandler, setHasProjectChangeHandler] = React.useState(false);
  const [pendingProjectChange, setPendingProjectChange] =
    React.useState<PendingWorkingProjectChange>();
  const pendingProjectChangeRef = React.useRef<PendingWorkingProjectChange>();
  const [isConfirmingProjectChange, setIsConfirmingProjectChange] = React.useState(false);
  const [projectChangeError, setProjectChangeError] = React.useState<Error>();
  const registerChangeHandler = React.useCallback((handler: WorkingProjectChangeHandler) => {
    const owner = Symbol('working-project-change-handler');

    changeHandler.current = { owner, handler };
    setHasProjectChangeHandler(true);
    setProjectChangeError(undefined);

    return () => {
      if (changeHandler.current?.owner === owner) {
        changeHandler.current = undefined;
        setHasProjectChangeHandler(false);
      }

      if (pendingProjectChangeRef.current?.owner === owner) {
        pendingProjectChangeRef.current = undefined;
        setPendingProjectChange(undefined);
        setIsConfirmingProjectChange(false);
      }
    };
  }, []);
  const selectProject = React.useCallback(
    (project: ProjectIdentity): void | Promise<void> => {
      const selectableProject = knownProjects.find(({ name }) => name === project.name);

      if (selectableProject) {
        return onProjectChange(selectableProject);
      }
    },
    [onProjectChange, knownProjects],
  );

  const requestProjectChange = React.useCallback(
    (project: ProjectIdentity): void | Promise<void> => {
      const selectableProject = knownProjects.find(({ name }) => name === project.name);
      if (!selectableProject) {
        return;
      }
      if (selectableProject.name === knownActiveProject?.name) {
        return onProjectChange(selectableProject);
      }
      const registration = changeHandler.current;
      if (registration) {
        const request = registration.handler(selectableProject);
        const pending = {
          owner: registration.owner,
          project: selectableProject,
          handler: registration.handler,
          request,
        };
        pendingProjectChangeRef.current = pending;
        setPendingProjectChange(pending);
        setIsConfirmingProjectChange(false);
        setProjectChangeError(undefined);
        return;
      }
      return onProjectChange(selectableProject);
    },
    [knownActiveProject?.name, knownProjects, onProjectChange],
  );
  const confirmProjectChange = React.useCallback(async (): Promise<ProjectIdentity | undefined> => {
    const pending = pendingProjectChangeRef.current;
    if (!pending) {
      return undefined;
    }
    if (!isProjectVisible(pending.project.name)) {
      pendingProjectChangeRef.current = undefined;
      setPendingProjectChange(undefined);
      setIsConfirmingProjectChange(false);
      setProjectChangeError(undefined);
      return undefined;
    }
    setIsConfirmingProjectChange(true);
    setProjectChangeError(undefined);
    try {
      const request = pending.handler(pending.project);
      await request.onConfirm();
      const currentPending = pendingProjectChangeRef.current;
      if (!currentPending || currentPending === pending) {
        if (currentPending === pending) {
          pendingProjectChangeRef.current = undefined;
          setPendingProjectChange(undefined);
          setIsConfirmingProjectChange(false);
        }
        return pending.project;
      }
    } catch (error: unknown) {
      if (pendingProjectChangeRef.current === pending) {
        setProjectChangeError(
          error instanceof Error ? error : new Error('Unable to switch projects.'),
        );
      }
    } finally {
      if (pendingProjectChangeRef.current === pending) {
        setIsConfirmingProjectChange(false);
      }
    }
    return undefined;
  }, [isProjectVisible]);
  const cancelProjectChange = React.useCallback(() => {
    if (isConfirmingProjectChange) {
      return;
    }
    pendingProjectChangeRef.current = undefined;
    setPendingProjectChange(undefined);
    setProjectChangeError(undefined);
  }, [isConfirmingProjectChange]);

  const value = React.useMemo(
    () => ({
      status,
      sourceError,
      projects: knownProjects,
      activeProject: knownActiveProject,
      selectProject,
      requestProjectChange,
      hasProjectChangeHandler,
      pendingProjectChange: pendingProjectChange?.request,
      isConfirmingProjectChange,
      projectChangeError,
      confirmProjectChange,
      cancelProjectChange,
      discoverProject: filteredDiscoverProject,
      rememberProject: filteredRememberProject,
      registerProjectVisibilityFilter: registerVisibilityFilter,
      ...(registerProjectNavigation && { registerProjectNavigation }),
      ...(registerProjectRouteSync && { registerProjectRouteSync }),
      ...(cancelProjectNavigation && { cancelProjectNavigation }),
      ...(registerProjectNavigationBlocker && { registerProjectNavigationBlocker }),
      registerProjectChangeHandler: registerChangeHandler,
    }),
    [
      status,
      sourceError,
      knownProjects,
      knownActiveProject,
      selectProject,
      requestProjectChange,
      hasProjectChangeHandler,
      pendingProjectChange,
      isConfirmingProjectChange,
      projectChangeError,
      confirmProjectChange,
      cancelProjectChange,
      filteredDiscoverProject,
      filteredRememberProject,
      registerVisibilityFilter,
      registerProjectNavigation,
      registerProjectRouteSync,
      cancelProjectNavigation,
      registerProjectNavigationBlocker,
      registerChangeHandler,
    ],
  );

  return <WorkingProjectContext.Provider value={value}>{children}</WorkingProjectContext.Provider>;
};

export const useWorkingProject = (): WorkingProjectContextType =>
  React.useContext(WorkingProjectContext);

/**
 * Registers a project-change handler once while keeping the latest callback available to the
 * provider. This prevents callback dependency changes from cancelling an open confirmation.
 */
export const useProjectChangeHandler = (
  handler: WorkingProjectChangeHandler,
  enabled = true,
): void => {
  const { registerProjectChangeHandler } = useWorkingProject();
  const handlerRef = React.useRef(handler);
  handlerRef.current = handler;
  const stableHandler = React.useCallback<WorkingProjectChangeHandler>(
    (project) => handlerRef.current(project),
    [],
  );

  React.useLayoutEffect(
    () => (enabled ? registerProjectChangeHandler?.(stableHandler) : undefined),
    [enabled, registerProjectChangeHandler, stableHandler],
  );
};
