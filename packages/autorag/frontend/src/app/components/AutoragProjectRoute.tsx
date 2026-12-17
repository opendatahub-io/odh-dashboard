import React from 'react';
import { NoProjects } from '@odh-dashboard/autox-core/ui/components/feature';
import EmptyStateErrorMessage from '@odh-dashboard/ui-core/components/EmptyStateErrorMessage';
import ProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/ProjectSelector';
import { EmptyState, EmptyStateBody } from '@patternfly/react-core';
import { Navigate, Outlet, useParams } from 'react-router-dom';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { ApplicationsPage } from 'mod-arch-shared';
import AutoragHeader from '~/app/components/common/AutoragHeader/AutoragHeader';
import NoProjectsIcon from '~/app/components/empty-states/NoProjectsIcon';
import { autoragExperimentsPathname } from '~/app/utilities/routes';

const getProjectPath = (name: string) => `${autoragExperimentsPathname}/${name}`;
const projectListLoadError = new Error('Unable to load the project list. Please try again later.');

const WorkingProjectInvalidProject: React.FC<{ namespace: string }> = ({ namespace }) => {
  const { projects, selectProject } = useWorkingProject();

  return (
    <EmptyStateErrorMessage
      title="Project not found"
      bodyText={`Project ${namespace} was not found.`}
    >
      <ProjectSelector
        namespace={namespace}
        namespacesOverride={projects.map(({ name, displayName }) => ({
          name,
          displayName: displayName ?? name,
        }))}
        getSelectionHref={getProjectPath}
        onSelection={(name) => {
          const project = projects.find((candidate) => candidate.name === name);
          if (project) {
            selectProject(project);
          }
        }}
        invalidDropdownPlaceholder="Select project"
        primary
      />
    </EmptyStateErrorMessage>
  );
};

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
    preserveRouteState: false,
  });

  const loading = status === WorkingProjectStatusValue.Loading;
  const unavailable =
    status === WorkingProjectStatusValue.ProjectSourceError ||
    status === WorkingProjectStatusValue.ProviderAbsent;
  const validProject = namespace && projects.some(({ name }) => name === namespace);

  if (!loading && !unavailable && validProject) {
    // Forms, filters, selections, and dialogs belong to the URL project.
    return (
      <React.Fragment key={namespace}>
        <Outlet />
      </React.Fragment>
    );
  }

  if (!namespace && !loading && !unavailable && activeProject) {
    return <Navigate to={getProjectPath(activeProject.name)} replace />;
  }

  // A restricted list cannot establish that an unverified URL project does not exist.
  if (unavailable || status === WorkingProjectStatusValue.ListingUnavailable) {
    return (
      <ApplicationsPage
        title={<AutoragHeader />}
        loaded
        empty={false}
        loadError={projectListLoadError}
      />
    );
  }

  return (
    <ApplicationsPage
      title={<AutoragHeader />}
      loaded={!loading}
      empty
      emptyStatePage={
        status === WorkingProjectStatusValue.EmptyList ? (
          <NoProjects productName="AutoRAG" icon={NoProjectsIcon} />
        ) : namespace ? (
          <WorkingProjectInvalidProject namespace={namespace} />
        ) : (
          <EmptyState titleText="Select a project to begin" headingLevel="h2">
            <EmptyStateBody>Choose a project from the project selector to continue.</EmptyStateBody>
          </EmptyState>
        )
      }
    />
  );
};

const AutoragProjectRoute: React.FC = () => {
  const enabled = useIsAreaAvailable(SupportedArea.UNIFIED_PROJECT_SELECTOR).status;
  return enabled ? <UnifiedProjectRoute /> : <Outlet />;
};

export default AutoragProjectRoute;
