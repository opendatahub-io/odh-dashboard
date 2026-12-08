import * as React from 'react';
import { Navigate, Outlet, useLocation, useParams } from 'react-router-dom';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import { getStoredPreferredProject } from '@odh-dashboard/ui-core/context/getStoredPreferredProject';
import InvalidProject from '@odh-dashboard/ui-core/components/InvalidProject';
import EmptyStateErrorMessage from '@odh-dashboard/ui-core/components/EmptyStateErrorMessage';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import {
  requiresWorkingProjectSelection,
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { ProjectsContext } from '#~/concepts/projects/ProjectsContext';
import PipelineCoreNoProjects from '#~/pages/pipelines/global/PipelineCoreNoProjects';
import { PipelineContextProvider } from '#~/concepts/pipelines/context';
import { ProjectObjectType } from '#~/concepts/design/utils';
import PipelineCoreProjectSelector from './PipelineCoreProjectSelector';

type ApplicationPageProps = React.ComponentProps<typeof ApplicationsPage>;
type EmptyStateProps = 'emptyStatePage' | 'empty';

type GlobalPipelineCoreLoaderProps = {
  strict?: boolean;
  preserveExecutionRedirect?: boolean;
  getInvalidRedirectPath: (namespace: string) => string;
  objectType?: ProjectObjectType;
} & Omit<
  ApplicationPageProps,
  'loaded' | 'headerContent' | 'provideChildrenPadding' | EmptyStateProps
>;

type ApplicationPageRenderState = Pick<ApplicationPageProps, EmptyStateProps>;

const GlobalPipelineCoreLoader: React.FC<GlobalPipelineCoreLoaderProps> = ({
  strict = false,
  preserveExecutionRedirect = false,
  getInvalidRedirectPath,
  objectType,
  ...applicationPageProps
}) => {
  const { namespace } = useParams<{ namespace: string }>();
  const { search } = useLocation();
  const { projects, preferredProject } = React.useContext(ProjectsContext);
  const storedProject = getStoredPreferredProject(projects);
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
  // The header switches the working project, so a route may only name a project from that list.
  const routeProjects = isUnifiedProjectSelectorEnabled
    ? workingProjects
    : projects.map(({ metadata }) => ({ name: metadata.name }));
  // Strict pages own their namespace, so a masthead switch must not move their route: it navigates
  // to the section base route and remounts ModelCustomizationForm, dropping its unsaved input. That
  // form also seeds its initial values from location.state (ModelCustomizationForm.tsx:64).
  const routeSyncEnabled = isUnifiedProjectSelectorEnabled && !strict;
  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: namespace,
    projects: workingProjects,
    selectProject,
    enabled: routeSyncEnabled,
    getProjectPath: getInvalidRedirectPath,
    registerProjectRouteSync: routeSyncEnabled ? registerProjectRouteSync : undefined,
    // Pipeline route suffixes carry resource ids (runs, artifacts, definitions), so a
    // project switch must land on the section base route instead of another project's resource.
    preserveRouteState: false,
  });

  let renderStateProps: ApplicationPageRenderState & { children?: React.ReactNode };
  const requiresProjectSelection =
    isUnifiedProjectSelectorEnabled && requiresWorkingProjectSelection(workingProjectStatus);
  // The working project source is judged before the route namespace: a deep link cannot name a
  // project the source has not reported yet.
  const isLoadingWorkingProjects =
    isUnifiedProjectSelectorEnabled && workingProjectStatus === WorkingProjectStatusValue.Loading;
  const isWorkingProjectSourceUnavailable =
    isUnifiedProjectSelectorEnabled &&
    workingProjectStatus === WorkingProjectStatusValue.ProjectSourceError;

  if (isWorkingProjectSourceUnavailable) {
    renderStateProps = {
      empty: true,
      emptyStatePage: (
        <EmptyStateErrorMessage
          title="Projects unavailable"
          bodyText="Your projects could not be loaded. Try again later."
        />
      ),
    };
  } else if (routeProjects.length === 0 && !requiresProjectSelection) {
    renderStateProps = {
      empty: true,
      emptyStatePage: <PipelineCoreNoProjects />,
    };
  } else if (namespace) {
    const foundProject = routeProjects.find(({ name }) => name === namespace);
    if (foundProject) {
      // Render the content
      return (
        // Only the unified selector switches the project without a route remount, and pipeline
        // state (runs, artifacts, definitions) belongs to one project, so the gate off keeps the
        // existing provider instance. RhoaiWorkingProjectAdapter writes the preferred project
        // (RhoaiWorkingProjectAdapter.tsx:139-150, :209-212) and the route sync only calls
        // selectProject, so the provider steps aside only on non-strict pages with the gate on.
        <PipelineContextProvider
          namespace={namespace}
          key={isUnifiedProjectSelectorEnabled ? namespace : undefined}
          syncPreferredProject={!isUnifiedProjectSelectorEnabled || strict}
        >
          <Outlet />
        </PipelineContextProvider>
      );
    }

    // They ended up on a non-valid project path
    renderStateProps = {
      empty: true,
      emptyStatePage: (
        <InvalidProject namespace={namespace} getRedirectPath={getInvalidRedirectPath} />
      ),
    };
  } else if (requiresProjectSelection) {
    // Projects may exist without an active selection, so "No projects" would be misleading here.
    renderStateProps = {
      empty: true,
      emptyStatePage: (
        <EmptyStateErrorMessage
          title="Select a project to begin"
          bodyText="Choose a project from the project selector to continue."
        />
      ),
    };
  } else {
    const redirectProjectName = isUnifiedProjectSelectorEnabled
      ? activeProject?.name
      : (storedProject ?? preferredProject ?? projects[0]).metadata.name;

    if (!strict && redirectProjectName) {
      // Redirect the namespace suffix into the URL
      const marker = preserveExecutionRedirect
        ? new URLSearchParams(search).get('executionRedirect')
        : null;
      const redirectSearch =
        marker === 'list' || marker === 'detail' ? `?executionRedirect=${marker}` : '';
      return (
        <Navigate to={`${getInvalidRedirectPath(redirectProjectName)}${redirectSearch}`} replace />
      );
    }

    renderStateProps = {
      empty: true,
      emptyStatePage: (
        <InvalidProject namespace={namespace} getRedirectPath={getInvalidRedirectPath} />
      ),
    };
  }

  return (
    <ApplicationsPage
      {...applicationPageProps}
      {...renderStateProps}
      loaded={!isLoadingWorkingProjects}
      headerContent={
        !strict &&
        !isUnifiedProjectSelectorEnabled && (
          <PipelineCoreProjectSelector
            getRedirectPath={getInvalidRedirectPath}
            objectType={objectType}
          />
        )
      }
      provideChildrenPadding
    />
  );
};
export default GlobalPipelineCoreLoader;
