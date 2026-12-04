import * as React from 'react';
import { Outlet, useSearchParams } from 'react-router-dom';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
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
  const [, setSearchParams] = useSearchParams();
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const { activeProject, projects, selectProject, registerProjectRouteSync, status } =
    useWorkingProject();
  const { requestedProject, routeProjectName, getProjectLocation } = useDataConnectHubProjectRoute(
    activeProject?.name,
  );
  const effectiveRouteProjectName = isUnifiedProjectSelectorEnabled ? routeProjectName : undefined;

  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: effectiveRouteProjectName,
    projects,
    selectProject,
    enabled: isUnifiedProjectSelectorEnabled,
    getProjectLocation,
    registerProjectRouteSync,
  });

  React.useEffect(() => {
    if (
      !isUnifiedProjectSelectorEnabled ||
      !activeProject ||
      requestedProject ||
      status === WorkingProjectStatusValue.RouteInvalid ||
      requiresWorkingProjectSelection(status)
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
  }, [activeProject, isUnifiedProjectSelectorEnabled, requestedProject, setSearchParams, status]);

  if (
    isUnifiedProjectSelectorEnabled &&
    requestedProject &&
    status === WorkingProjectStatusValue.RouteInvalid
  ) {
    return (
      <ApplicationsPage
        loaded
        empty
        title="Connections"
        emptyStatePage={
          <InvalidDataConnectHubProject
            projectName={requestedProject}
            getProjectLocation={getProjectLocation}
          />
        }
      />
    );
  }

  if (isUnifiedProjectSelectorEnabled && requiresWorkingProjectSelection(status)) {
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

    return <ApplicationsPage title="Connections" {...statusPageProps} />;
  }

  // Remount project-scoped pages after a project switch so connection/detail state cannot leak.
  return <Outlet key={effectiveRouteProjectName} />;
};

export default DataConnectHubCoreLoader;
