import * as React from 'react';
import { parsePath, useLocation, useNavigate } from 'react-router-dom';
import { RouteProjectKindValue, type RouteProjectInput } from '@odh-dashboard/foundation';

type RouteProjectIdentity = {
  name: string;
};

export type WorkingProjectRouteSyncOptions = {
  activeProjectName?: string;
  routeProjectName?: string;
  projects: readonly RouteProjectIdentity[];
  selectProject: (project: RouteProjectIdentity) => void;
  enabled: boolean;
  getProjectPath?: ((projectName: string) => string) | null;
  /**
   * Module-owned destination for query-based routes; null opts out of route navigation.
   * When provided, this builder takes precedence over `getProjectPath`,
   * `projectQueryParam`, and `preserveRouteState` for project-change navigation and invalid-route
   * recovery. The returned location is used as-is.
   */
  getProjectLocation?: (projectName: string) => ProjectRouteLocation | null;
  /**
   * Query parameter that identifies the active project on routes that preserve route state.
   * Ignored when `getProjectLocation` is provided or `preserveRouteState` is `false`.
   */
  projectQueryParam?: string;
  registerProjectRouteSync?: (route?: RouteProjectInput) => () => void;
  /**
   * Keep the current route suffix, query and hash when the project changes.
   * Surfaces whose suffixes carry resource identifiers that are scoped to the current project
   * (pipeline runs, artifacts, executions, definitions) set this to `false` so a project switch
   * lands on the section base route instead of requesting an identifier from another project.
   */
  preserveRouteState?: boolean;
};

export type ProjectRouteLocation = {
  pathname: string;
  search?: string;
  hash?: string;
};

export const toProjectRouteLocation = (route: string): ProjectRouteLocation => {
  const { pathname, search, hash } = parsePath(route);
  return {
    pathname: pathname ?? '',
    search: search ?? '',
    hash: hash ?? '',
  };
};

export const getProjectRouteWithSuffix = (
  pathname: string,
  namespace: string,
  projectName: string,
  getProjectPath: (name: string) => string,
): string => {
  if (!namespace) {
    return getProjectPath(projectName);
  }

  const currentProjectPath = namespace ? getProjectPath(namespace).replace(/\/+$/, '') : '';

  if (!currentProjectPath) {
    return getProjectPath(projectName);
  }

  const hasPathBoundary =
    pathname === currentProjectPath || pathname.startsWith(`${currentProjectPath}/`);
  const suffix = hasPathBoundary ? pathname.slice(currentProjectPath.length) : '';
  const targetProjectPath = getProjectPath(projectName);
  const normalizedTargetPath =
    suffix && targetProjectPath.endsWith('/')
      ? targetProjectPath.replace(/\/+$/, '')
      : targetProjectPath;

  return `${normalizedTargetPath}${suffix}`;
};

export const updateProjectQueryParam = (
  search: string,
  parameterName: string,
  projectName: string,
): string => {
  const params = new URLSearchParams(search);
  params.set(parameterName, projectName);
  const nextSearch = params.toString();

  return nextSearch ? `?${nextSearch}` : '';
};

/** Synchronize a project-scoped route with the shared working-project selection. */
export const useWorkingProjectRouteSync = ({
  activeProjectName,
  routeProjectName,
  projects,
  selectProject,
  enabled,
  getProjectPath,
  getProjectLocation: buildCustomProjectLocation,
  projectQueryParam,
  registerProjectRouteSync,
  preserveRouteState = true,
}: WorkingProjectRouteSyncOptions): void => {
  const navigate = useNavigate();
  const location = useLocation();
  // Keep the latest module-owned builder without forcing route registration to churn when
  // consumers create the callback inline.
  const latestCustomLocationBuilderRef = React.useRef(buildCustomProjectLocation);
  React.useLayoutEffect(() => {
    latestCustomLocationBuilderRef.current = buildCustomProjectLocation;
  });
  const recoverInvalidRoute = React.useCallback(
    (projectName: string) => {
      const buildRecoveryLocation = latestCustomLocationBuilderRef.current;
      if (buildRecoveryLocation) {
        const recoveryLocation = buildRecoveryLocation(projectName);
        if (recoveryLocation) {
          navigate(recoveryLocation, { replace: true });
        }
        return;
      }
      if (getProjectPath) {
        if (projectQueryParam) {
          const projectPath = preserveRouteState
            ? getProjectRouteWithSuffix(
                location.pathname,
                routeProjectName ?? '',
                projectName,
                getProjectPath,
              )
            : getProjectPath(projectName);
          const { pathname, search: projectSearch } = toProjectRouteLocation(projectPath);
          const search = updateProjectQueryParam(
            preserveRouteState ? location.search : projectSearch ?? '',
            projectQueryParam,
            projectName,
          );

          navigate(
            {
              pathname,
              search,
              hash: preserveRouteState ? location.hash : '',
            },
            { replace: true },
          );
        } else {
          navigate(getProjectPath(projectName), { replace: true });
        }
      }
    },
    [
      getProjectPath,
      location.hash,
      location.pathname,
      location.search,
      navigate,
      projectQueryParam,
      preserveRouteState,
      routeProjectName,
    ],
  );
  const getProjectLocation = React.useCallback(
    (projectName: string): ProjectRouteLocation | null => {
      if (buildCustomProjectLocation) {
        // Custom builders own query-based route semantics and invalid-route recovery.
        return buildCustomProjectLocation(projectName);
      }
      if (!getProjectPath) {
        return null;
      }

      if (!preserveRouteState) {
        return toProjectRouteLocation(getProjectPath(projectName));
      }

      return {
        pathname: getProjectRouteWithSuffix(
          location.pathname,
          routeProjectName ?? '',
          projectName,
          getProjectPath,
        ),
        search: projectQueryParam
          ? updateProjectQueryParam(location.search, projectQueryParam, projectName)
          : location.search,
        hash: location.hash,
      };
    },
    [
      buildCustomProjectLocation,
      getProjectPath,
      location.hash,
      location.pathname,
      location.search,
      preserveRouteState,
      projectQueryParam,
      routeProjectName,
    ],
  );
  const handledRouteProject = React.useRef<string | undefined>();
  const pendingRouteSelection = React.useRef<
    | {
        routeProjectName: string;
        activeProjectNameAtSelection?: string;
      }
    | undefined
  >();
  const stableProjectNameSetRef = React.useRef<{
    names: string[];
    nameSet: ReadonlySet<string>;
  }>();
  const projectNameSet = React.useMemo(() => {
    const previousProjectNames = stableProjectNameSetRef.current;
    const currentProjectNames = projects.map(({ name }) => name);

    if (
      previousProjectNames &&
      previousProjectNames.names.length === currentProjectNames.length &&
      previousProjectNames.names.every((name, index) => name === currentProjectNames[index])
    ) {
      return previousProjectNames.nameSet;
    }

    const nextProjectNames = {
      names: currentProjectNames,
      nameSet: new Set(currentProjectNames),
    };
    stableProjectNameSetRef.current = nextProjectNames;
    return nextProjectNames.nameSet;
  }, [projects]);

  const routeSyncEnabled = Boolean(
    enabled && routeProjectName && getProjectLocation(routeProjectName),
  );
  const registeredRoute = React.useMemo<RouteProjectInput | undefined>(() => {
    if (!routeSyncEnabled || !routeProjectName || !registerProjectRouteSync) {
      return undefined;
    }

    if (projectNameSet.has(routeProjectName)) {
      return { kind: RouteProjectKindValue.Project, name: routeProjectName };
    }

    return {
      kind: RouteProjectKindValue.Invalid,
      recover: recoverInvalidRoute,
    };
  }, [
    routeSyncEnabled,
    projectNameSet,
    recoverInvalidRoute,
    registerProjectRouteSync,
    routeProjectName,
  ]);

  React.useLayoutEffect(() => {
    if (!registeredRoute) {
      return;
    }

    return registerProjectRouteSync?.(registeredRoute);
  }, [registerProjectRouteSync, registeredRoute]);

  React.useLayoutEffect(() => {
    if (!enabled || !routeProjectName) {
      handledRouteProject.current = undefined;
      pendingRouteSelection.current = undefined;
      return;
    }

    const routeProject = projects.find(({ name }) => name === routeProjectName);
    if (!routeProject) {
      handledRouteProject.current = undefined;
      pendingRouteSelection.current = undefined;
      return;
    }

    // A null location opts this consumer out of both route-driven selection and navigation.
    if (!getProjectLocation(routeProjectName)) {
      handledRouteProject.current = undefined;
      pendingRouteSelection.current = undefined;
      return;
    }

    if (handledRouteProject.current !== routeProjectName) {
      handledRouteProject.current = routeProjectName;
      pendingRouteSelection.current = undefined;
      if (routeProjectName !== activeProjectName) {
        pendingRouteSelection.current = {
          routeProjectName,
          activeProjectNameAtSelection: activeProjectName,
        };
        selectProject(routeProject);
        return;
      }
    }

    if (pendingRouteSelection.current) {
      if (pendingRouteSelection.current.routeProjectName === activeProjectName) {
        pendingRouteSelection.current = undefined;
        return;
      }

      if (pendingRouteSelection.current.activeProjectNameAtSelection === activeProjectName) {
        return;
      }

      pendingRouteSelection.current = undefined;
    }

    if (!activeProjectName || routeProjectName === activeProjectName) {
      return;
    }

    const nextLocation = getProjectLocation(activeProjectName);
    if (!nextLocation) {
      return;
    }

    const isCurrentLocation =
      nextLocation.pathname === location.pathname &&
      (nextLocation.search ?? '') === location.search &&
      (nextLocation.hash ?? '') === location.hash;

    if (!isCurrentLocation) {
      navigate(nextLocation, { replace: true });
    }
  }, [
    activeProjectName,
    enabled,
    getProjectLocation,
    location,
    navigate,
    projects,
    routeProjectName,
    selectProject,
  ]);
};
