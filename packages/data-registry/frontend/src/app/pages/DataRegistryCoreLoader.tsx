import * as React from 'react';
import { parsePath, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  updateProjectQueryParam,
  useWorkingProjectRouteSync,
} from '@odh-dashboard/plugin-core/routing';
import {
  requiresWorkingProjectSelection,
  useWorkingProject,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { browseUrl } from '~/app/utilities/routes';

const getDataRegistryBrowsePath = (): string => '/ai-hub/data/browse';

type DataRegistryCoreLoaderProps = {
  children: React.ReactNode;
};

const DataRegistryCoreLoader: React.FC<DataRegistryCoreLoaderProps> = ({ children }) => {
  const { project: routeProject } = useParams<{ project?: string }>();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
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
            pathname: getDataRegistryBrowsePath(),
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

    setSearchParams(
      (previous) =>
        new URLSearchParams(
          updateProjectQueryParam(previous.toString(), 'project', activeProject.name),
        ),
      { replace: true },
    );
  }, [
    activeProject,
    isUnifiedProjectSelectorEnabled,
    requestedProject,
    routeProject,
    searchParams,
    setSearchParams,
    workingProjectStatus,
  ]);

  return <React.Fragment key={routeProjectName}>{children}</React.Fragment>;
};

export default DataRegistryCoreLoader;
