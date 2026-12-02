import React from 'react';
import { EmptyState, EmptyStateBody } from '@patternfly/react-core';
import { Navigate, Outlet, useParams } from 'react-router-dom';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { ApplicationsPage } from 'mod-arch-shared';
import AutomlHeader from '~/app/components/common/AutomlHeader/AutomlHeader';
import AutomlInvalidProject from '~/app/components/empty-states/AutomlInvalidProject';
import { automlExperimentsPathname } from '~/app/utilities/routes';

const getProjectPath = (name: string) => `${automlExperimentsPathname}/${name}`;
const projectListLoadError = new Error('Unable to load the project list. Please try again later.');

const UnifiedProjectRoute: React.FC = () => {
  const { namespace } = useParams();
  const { activeProject, projects, selectProject, registerProjectRouteSync, status } =
    useWorkingProject();

  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: namespace,
    projects,
    selectProject,
    registerProjectRouteSync,
    enabled: true,
    getProjectPath,
    preserveLocationOnProjectChange: false,
  });

  const loading = status === WorkingProjectStatusValue.Loading;
  const unavailable =
    status === WorkingProjectStatusValue.ProjectSourceError ||
    status === WorkingProjectStatusValue.ProviderAbsent;
  const validProject = namespace && projects.some(({ name }) => name === namespace);

  if (!loading && !unavailable && validProject) {
    return <Outlet key={namespace} />;
  }

  if (!namespace && !loading && !unavailable && activeProject) {
    return <Navigate to={getProjectPath(activeProject.name)} replace />;
  }

  if (unavailable || status === WorkingProjectStatusValue.ListingUnavailable) {
    return (
      <ApplicationsPage
        title={<AutomlHeader />}
        loaded
        empty={false}
        loadError={projectListLoadError}
      />
    );
  }

  const title = namespace
    ? 'Project not found'
    : status === WorkingProjectStatusValue.EmptyList
      ? 'No projects'
      : 'Select a project to begin';

  return (
    <ApplicationsPage
      title={<AutomlHeader />}
      loaded={!loading}
      empty
      emptyStatePage={
        namespace ? (
          <AutomlInvalidProject projectName={namespace} getProjectPath={getProjectPath} />
        ) : (
          <EmptyState titleText={title} headingLevel="h2">
            <EmptyStateBody>Choose a project from the project selector to continue.</EmptyStateBody>
          </EmptyState>
        )
      }
    />
  );
};

const AutomlCoreLoader: React.FC = () => {
  const enabled = useIsAreaAvailable(SupportedArea.UNIFIED_PROJECT_SELECTOR).status;
  return enabled ? <UnifiedProjectRoute /> : <Outlet />;
};

export default AutomlCoreLoader;
