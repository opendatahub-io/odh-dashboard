import * as React from 'react';
import { Alert, Button } from '@patternfly/react-core';
import { parsePath, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  updateProjectQueryParam,
  useWorkingProjectRouteSync,
} from '@odh-dashboard/plugin-core/routing';
import {
  requiresWorkingProjectSelection,
  WorkingProjectStatusValue,
  useWorkingProject,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { DATA_REGISTRY_BROWSE_PATH, browseUrl } from '~/app/utilities/routes';
import InvalidDataRegistryProject from '~/app/pages/InvalidDataRegistryProject';
import {
  GlobalProjectDiscoveryProvider,
  useGlobalProjectDiscovery,
} from '~/app/hooks/useGlobalProjectDiscovery';
import { useGlobalProjectNavigationFilter } from '~/app/hooks/useGlobalProjectNavigationFilter';
import useIsDataRegistryAdmin from '~/app/hooks/useIsDataRegistryAdmin';

const getDataRegistryBrowsePath = (): string => DATA_REGISTRY_BROWSE_PATH;

type DataRegistryCoreLoaderProps = {
  children: React.ReactNode;
};

const DataRegistryCoreLoaderContent: React.FC<DataRegistryCoreLoaderProps> = ({ children }) => {
  const { project: routeProject } = useParams<{ project?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedProject = searchParams.get('project') || '';
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const isAdmin = useIsDataRegistryAdmin();
  const [discovery, globalProjectLoaded, globalProjectError, refreshGlobalProject] =
    useGlobalProjectDiscovery();
  const sourceProject =
    discovery?.state === 'selected' ? discovery.projects[0]?.namespace : undefined;
  const hasVerifiedGlobalProjectSelection =
    discovery?.state === 'unset' || (discovery?.state === 'selected' && Boolean(sourceProject));
  useGlobalProjectNavigationFilter(sourceProject, !isAdmin);
  const {
    activeProject,
    projects: workingProjects,
    selectProject,
    registerProjectRouteSync,
    status: workingProjectStatus,
  } = useWorkingProject();

  const queryProjectName = routeProject ? undefined : requestedProject || activeProject?.name;
  const routeProjectName = routeProject || queryProjectName;

  const isCheckingProjectAvailability = !isAdmin && !globalProjectLoaded;
  const isGlobalProjectDiscoveryUnavailable =
    !isAdmin &&
    globalProjectLoaded &&
    (Boolean(globalProjectError) || !hasVerifiedGlobalProjectSelection);
  const isDisallowedGlobalSourceRoute =
    !isAdmin &&
    Boolean(
      sourceProject && (routeProject === sourceProject || requestedProject === sourceProject),
    );
  const routeSyncProjects = React.useMemo(
    () =>
      !isAdmin && sourceProject
        ? workingProjects.filter(({ name }) => name !== sourceProject)
        : workingProjects,
    [isAdmin, sourceProject, workingProjects],
  );

  const getProjectLocation = React.useCallback(
    (projectName: string) =>
      routeProject
        ? {
            pathname: DATA_REGISTRY_BROWSE_PATH,
            search: parsePath(browseUrl(projectName)).search,
          }
        : {
            pathname: location.pathname,
            search: updateProjectQueryParam(location.search, 'project', projectName),
            hash: location.hash,
          },
    [routeProject, location.pathname, location.search, location.hash],
  );

  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: isUnifiedProjectSelectorEnabled ? routeProjectName : undefined,
    // Exclude the source before the visibility-filter effect runs so it registers as invalid.
    projects: routeSyncProjects,
    selectProject,
    enabled: isUnifiedProjectSelectorEnabled && !isCheckingProjectAvailability,
    getProjectPath: getDataRegistryBrowsePath,
    getProjectLocation,
    registerProjectRouteSync,
  });

  React.useEffect(() => {
    if (
      isCheckingProjectAvailability ||
      !isUnifiedProjectSelectorEnabled ||
      !activeProject ||
      routeProject ||
      requestedProject ||
      requiresWorkingProjectSelection(workingProjectStatus)
    ) {
      return;
    }

    navigate(
      {
        pathname: location.pathname,
        search: updateProjectQueryParam(location.search, 'project', activeProject.name),
        hash: location.hash,
      },
      { replace: true },
    );
  }, [
    activeProject,
    isUnifiedProjectSelectorEnabled,
    isCheckingProjectAvailability,
    location.hash,
    location.pathname,
    location.search,
    navigate,
    requestedProject,
    routeProject,
    workingProjectStatus,
  ]);

  if (isCheckingProjectAvailability) {
    return <span role="status">Checking project availability…</span>;
  }
  const discoveryWarning = isGlobalProjectDiscoveryUnavailable ? (
    <Alert
      variant="warning"
      isInline
      title="Unable to verify the global source project"
      data-testid="global-project-availability-error"
    >
      {globalProjectError?.message ||
        'Local project access is available, but the global source could not be verified. Retry to refresh global catalog visibility.'}
      <Button variant="link" onClick={() => void refreshGlobalProject()}>
        Retry
      </Button>
    </Alert>
  ) : null;
  if (routeProject && workingProjectStatus === WorkingProjectStatusValue.RouteInvalid) {
    return (
      <>
        {discoveryWarning}
        <InvalidDataRegistryProject projectName={routeProject} showHeader />
      </>
    );
  }
  if (isDisallowedGlobalSourceRoute && routeProjectName) {
    return (
      <>
        {discoveryWarning}
        <InvalidDataRegistryProject projectName={routeProjectName} showHeader={!!routeProject} />
      </>
    );
  }
  return (
    // The keyed fragment remounts project-scoped consumers when the selected route project changes.
    // eslint-disable-next-line react/jsx-fragments -- the key resets project-scoped consumers on route change
    <React.Fragment key={isUnifiedProjectSelectorEnabled ? routeProjectName : undefined}>
      {discoveryWarning}
      {children}
    </React.Fragment>
  );
};

const DataRegistryCoreLoader: React.FC<DataRegistryCoreLoaderProps> = ({ children }) => (
  <GlobalProjectDiscoveryProvider>
    <DataRegistryCoreLoaderContent>{children}</DataRegistryCoreLoaderContent>
  </GlobalProjectDiscoveryProvider>
);

export default DataRegistryCoreLoader;
