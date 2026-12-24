import React from 'react';
import { EmptyState, EmptyStateBody } from '@patternfly/react-core';
import { Navigate, Outlet, useParams } from 'react-router-dom';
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

const AutomlCoreLoader: React.FC = () => {
  const { namespace } = useParams();
  const { activeProject, projects, selectProject, registerProjectRouteSync, status } =
    useWorkingProject();

  // Standalone has no working-project provider: the page owns bare-route redirects and the
  // namespace list.
  const isStandaloneMode = status === WorkingProjectStatusValue.ProviderAbsent;

  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: namespace,
    projects,
    selectProject,
    registerProjectRouteSync,
    enabled: !isStandaloneMode,
    getProjectPath,
    preserveRouteState: false,
  });

  const loading = status === WorkingProjectStatusValue.Loading;
  const unavailable = status === WorkingProjectStatusValue.ProjectSourceError;
  const validProject = namespace && projects.some(({ name }) => name === namespace);

  if (isStandaloneMode) {
    return <Outlet key={namespace} />;
  }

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

export default AutomlCoreLoader;
