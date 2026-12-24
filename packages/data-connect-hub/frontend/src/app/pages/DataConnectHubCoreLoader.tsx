import * as React from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ProjectObjectType, TitleWithIcon } from '@odh-dashboard/ui-core';
import {
  updateProjectQueryParam,
  useWorkingProjectRouteSync,
} from '@odh-dashboard/plugin-core/routing';
import {
  requiresWorkingProjectSelection,
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import ApplicationsPage from '~/app/components/ApplicationsPage';
import { useDataConnectHubProjectRoute } from '~/app/hooks/useDataConnectHubProjectRoute';
import InvalidDataConnectHubProject from './InvalidDataConnectHubProject';

const DataConnectHubCoreLoader: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { activeProject, projects, selectProject, registerProjectRouteSync, status } =
    useWorkingProject();
  const { requestedProject, routeProjectName, getProjectLocation } = useDataConnectHubProjectRoute(
    activeProject?.name,
  );

  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName,
    projects,
    selectProject,
    enabled: true,
    getProjectLocation,
    registerProjectRouteSync,
  });

  React.useEffect(() => {
    if (
      !activeProject ||
      requestedProject ||
      status === WorkingProjectStatusValue.RouteInvalid ||
      requiresWorkingProjectSelection(status)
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
    location.hash,
    location.pathname,
    location.search,
    navigate,
    requestedProject,
    status,
  ]);

  if (
    requestedProject &&
    !requiresWorkingProjectSelection(status) &&
    !projects.some(({ name }) => name === requestedProject)
  ) {
    return (
      <ApplicationsPage
        loaded
        empty
        title={<TitleWithIcon title="Connections" objectType={ProjectObjectType.connections} />}
        emptyStatePage={
          <InvalidDataConnectHubProject
            projectName={requestedProject}
            getProjectLocation={getProjectLocation}
          />
        }
      />
    );
  }

  if (requiresWorkingProjectSelection(status)) {
    const isLoading = status === WorkingProjectStatusValue.Loading;
    const hasError = status === WorkingProjectStatusValue.ProjectSourceError;
    const statusPageProps = {
      loaded: !isLoading,
      empty: !isLoading && !hasError,
      ...(hasError
        ? {
            loadError: new Error('Unable to load projects'),
            errorMessage: 'Unable to load projects',
          }
        : !isLoading
          ? { emptyMessage: 'Select a project to continue' }
          : {}),
    };

    return (
      <ApplicationsPage
        title={<TitleWithIcon title="Connections" objectType={ProjectObjectType.connections} />}
        {...statusPageProps}
      />
    );
  }

  // Remount project-scoped pages after a project switch so connection/detail state cannot leak.
  return <Outlet key={routeProjectName} />;
};

export default DataConnectHubCoreLoader;
