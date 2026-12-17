import * as React from 'react';
import { Navigate, useLocation, useSearchParams, type Location } from 'react-router-dom';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import {
  toProjectRouteLocation,
  useWorkingProjectRouteSync,
} from '@odh-dashboard/plugin-core/routing';
import { byName } from '@odh-dashboard/k8s-core';
import InvalidProject from '@odh-dashboard/ui-core/components/InvalidProject';
import { getStoredPreferredProject } from '@odh-dashboard/ui-core/context/getStoredPreferredProject';
// eslint-disable-next-line @odh-dashboard/no-restricted-imports
import useIsMlflowCRAvailable from '@odh-dashboard/internal/concepts/mlflow/hooks/useIsMlflowCRAvailable';
// eslint-disable-next-line @odh-dashboard/no-restricted-imports
import PipelineCoreProjectSelector from '@odh-dashboard/internal/pages/pipelines/global/PipelineCoreProjectSelector';
import { WORKSPACE_QUERY_PARAM } from '@odh-dashboard/internal/routes/pipelines/mlflow';
import NoProjectsEmptyState from './NoProjectsEmptyState';

type ApplicationPageRenderState = Pick<
  React.ComponentProps<typeof ApplicationsPage>,
  'emptyStatePage' | 'empty'
>;

interface WorkspaceRouteLoaderProps {
  title: React.ReactNode;
  getRedirectPath: (namespace: string) => string;
  getWorkspaceRedirectPath?: (namespace: string, location: Location) => string;
  getNoProjectsRedirectPath?: (namespace: string) => string;
  noProjectsMessage: string;
  noProjectsTestId: string;
  PageComponent: React.ComponentType;
}

const WorkspaceRouteLoader: React.FC<WorkspaceRouteLoaderProps> = ({
  title,
  getRedirectPath,
  getWorkspaceRedirectPath,
  getNoProjectsRedirectPath = getRedirectPath,
  noProjectsMessage,
  noProjectsTestId,
  PageComponent,
}) => {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const namespace = searchParams.get(WORKSPACE_QUERY_PARAM);
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const { projects, preferredProject, loaded } = React.useContext(ProjectsContext);
  const {
    activeProject,
    projects: workingProjects,
    selectProject,
    registerProjectRouteSync,
  } = useWorkingProject();
  const { available: mlflowAvailable, loaded: mlflowLoaded } = useIsMlflowCRAvailable();
  const storedProject = getStoredPreferredProject(projects);
  const routeProjects = isUnifiedProjectSelectorEnabled ? workingProjects : projects;
  const getWorkspaceRedirect = React.useCallback(
    (projectName: string): string =>
      getWorkspaceRedirectPath
        ? getWorkspaceRedirectPath(projectName, location)
        : getRedirectPath(projectName),
    [getRedirectPath, getWorkspaceRedirectPath, location],
  );

  const getProjectLocation = React.useCallback(
    (projectName: string) => toProjectRouteLocation(getRedirectPath(projectName)),
    [getRedirectPath],
  );

  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: namespace ?? undefined,
    projects: workingProjects,
    selectProject,
    enabled: isUnifiedProjectSelectorEnabled,
    getProjectLocation: isUnifiedProjectSelectorEnabled ? getProjectLocation : undefined,
    registerProjectRouteSync,
  });

  // Show MLflow setup guidance before asking users to create a project.
  if (loaded && routeProjects.length === 0 && mlflowLoaded && !mlflowAvailable) {
    return <PageComponent />;
  }

  let renderStateProps: ApplicationPageRenderState;
  const noProjectsState: ApplicationPageRenderState = {
    empty: true,
    emptyStatePage: (
      <NoProjectsEmptyState
        message={noProjectsMessage}
        testId={noProjectsTestId}
        getRedirectPath={getNoProjectsRedirectPath}
      />
    ),
  };
  const redirectProjectName = isUnifiedProjectSelectorEnabled
    ? activeProject?.name
    : projects.length > 0
    ? (storedProject ?? preferredProject ?? projects[0]).metadata.name
    : undefined;

  if (routeProjects.length === 0) {
    renderStateProps = noProjectsState;
  } else if (namespace) {
    const foundProject = isUnifiedProjectSelectorEnabled
      ? workingProjects.find(({ name }) => name === namespace)
      : projects.find(byName(namespace));

    if (foundProject) {
      return <PageComponent />;
    }

    renderStateProps = {
      empty: true,
      emptyStatePage: (
        <InvalidProject namespace={namespace} getRedirectPath={getWorkspaceRedirect} />
      ),
    };
  } else {
    if (redirectProjectName) {
      return <Navigate to={getWorkspaceRedirect(redirectProjectName)} replace />;
    }

    renderStateProps = noProjectsState;
  }

  return (
    <ApplicationsPage
      title={title}
      {...renderStateProps}
      loaded={loaded && (projects.length > 0 || mlflowLoaded)}
      headerContent={
        isUnifiedProjectSelectorEnabled ? undefined : (
          <PipelineCoreProjectSelector
            getRedirectPath={getRedirectPath}
            queryParamNamespace={WORKSPACE_QUERY_PARAM}
          />
        )
      }
      provideChildrenPadding
    />
  );
};

export default WorkspaceRouteLoader;
