import * as React from 'react';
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

const getDataRegistryBrowsePath = (): string => DATA_REGISTRY_BROWSE_PATH;

type DataRegistryCoreLoaderProps = {
  children: React.ReactNode;
};

const DataRegistryCoreLoader: React.FC<DataRegistryCoreLoaderProps> = ({ children }) => {
  const { project: routeProject } = useParams<{ project?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedProject = searchParams.get('project') || '';
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const {
    activeProject,
    projects: workingProjects,
    selectProject,
    registerProjectRouteSync,
    status: workingProjectStatus,
  } = useWorkingProject();

  const queryProjectName = routeProject ? undefined : requestedProject || activeProject?.name;
  const routeProjectName = routeProject || queryProjectName;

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
    projects: workingProjects,
    selectProject,
    enabled: isUnifiedProjectSelectorEnabled,
    getProjectPath: getDataRegistryBrowsePath,
    getProjectLocation,
    registerProjectRouteSync,
  });

  React.useEffect(() => {
    if (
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
    location.hash,
    location.pathname,
    location.search,
    navigate,
    requestedProject,
    routeProject,
    workingProjectStatus,
  ]);

  if (routeProject && workingProjectStatus === WorkingProjectStatusValue.RouteInvalid) {
    return <InvalidDataRegistryProject projectName={routeProject} showHeader />;
  }
  return (
    <React.Fragment key={isUnifiedProjectSelectorEnabled ? routeProjectName : undefined}>
      {children}
    </React.Fragment>
  );
};

export default DataRegistryCoreLoader;
