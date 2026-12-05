import React from 'react';
import { NoProjects } from '@odh-dashboard/autox-core/ui/components/feature';
import EmptyStateErrorMessage from '@odh-dashboard/ui-core/components/EmptyStateErrorMessage';
import ProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/ProjectSelector';
import { EmptyState, EmptyStateBody } from '@patternfly/react-core';
import { Navigate, Outlet, useMatch, useNavigate, useParams } from 'react-router-dom';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import {
  useProjectChangeHandler,
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { ApplicationsPage } from 'mod-arch-shared';
import AutoragHeader from '~/app/components/common/AutoragHeader/AutoragHeader';
import emptyStateImage from '~/app/bgimages/empty-state.svg';
import {
  autoragConfigurePathname,
  autoragExperimentsPathname,
  autoragReconfigurePathname,
} from '~/app/utilities/routes';

const getProjectPath = (name: string) => `${autoragExperimentsPathname}/${name}`;
const projectListLoadError = new Error('Unable to load the project list. Please try again later.');
const NoProjectsIcon = () => <img src={emptyStateImage} alt="AutoRAG Infrastructure" />;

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

const ConfigureProjectChangeHandler: React.FC = () => {
  const { projects, selectProject } = useWorkingProject();
  const navigate = useNavigate();
  const mounted = React.useRef(false);

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useProjectChangeHandler((project) => ({
    description:
      'Switching projects will discard your current AutoRAG configuration. Do you want to continue?',
    onConfirm: async () => {
      // The host project list can change while confirmation is open.
      if (!projects.some(({ name }) => name === project.name)) {
        throw new Error('This project is no longer available. Cancel and choose another project.');
      }
      // Keep the draft available if selection fails. The project-keyed outlet clears it only
      // after a successful switch; resetting it before selection would make retries destructive.
      await selectProject(project);
      // Selection may finish after the user has left the configuration flow.
      if (mounted.current) {
        navigate(getProjectPath(project.name), { replace: true });
      }
    },
  }));

  return null;
};

const UnifiedProjectRoute: React.FC = () => {
  const { namespace } = useParams();
  const configuring = useMatch(`${autoragConfigurePathname}/:namespace`);
  const reconfiguring = useMatch(`${autoragReconfigurePathname}/:namespace/:runId`);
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
        {(configuring || reconfiguring) && <ConfigureProjectChangeHandler />}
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
