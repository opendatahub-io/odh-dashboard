import React, { useMemo } from 'react';
import { Bullseye, Content, PageSection, Spinner, Stack, StackItem } from '@patternfly/react-core';
import { Navigate, useSearchParams } from 'react-router-dom';
import { loadRemote } from '@module-federation/runtime';
import { LazyCodeRefComponent } from '@odh-dashboard/plugin-core';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
import InvalidProject from '@odh-dashboard/ui-core/components/InvalidProject';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { WORKSPACE_QUERY_PARAM } from '@odh-dashboard/internal/routes/pipelines/mlflow';
import { MCP_REGISTRY_BASENAME, mcpRegistryBaseRoute } from './const';
import useHostRouteSync from './useHostRouteSync';
import MLflowUnavailable from '../shared/MLflowUnavailable';
import NoProjectsEmptyState from '../shared/NoProjectsEmptyState';

const LoadingState: React.FC = () => (
  <PageSection hasBodyWrapper={false}>
    <Bullseye>
      <Spinner />
    </Bullseye>
  </PageSection>
);

const MlflowMcpRegistryTabContent: React.FC = () => {
  const [searchParams] = useSearchParams();
  const workspace = searchParams.get(WORKSPACE_QUERY_PARAM) ?? '';
  const { loaded: projectsLoaded, loadError: projectsLoadError } =
    React.useContext(ProjectsContext);
  const {
    activeProject,
    projects: workingProjects,
    selectProject,
    registerProjectRouteSync,
  } = useWorkingProject();
  const effectiveProjects = workingProjects.map(({ name }) => ({ metadata: { name } }));
  const effectiveWorkspace = workspace || activeProject?.name || '';
  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: workspace || undefined,
    projects: workingProjects,
    selectProject,
    enabled: true,
    getProjectPath: mcpRegistryBaseRoute,
    preserveRouteState: false,
    registerProjectRouteSync,
  });
  const hasInvalidWorkspace =
    Boolean(workspace) && !workingProjects.some(({ name }) => name === workspace);
  const syncHostRoute = useHostRouteSync();

  const loadWrapper = useMemo(
    () => () =>
      loadRemote<{ default: React.ComponentType }>('mlflowEmbedded/MlflowMcpRegistryWrapper')
        .then((mod) => mod ?? { default: MLflowUnavailable })
        .catch(() => ({ default: MLflowUnavailable })),
    [],
  );

  if (!projectsLoaded && !projectsLoadError) {
    return <LoadingState />;
  }

  if (effectiveProjects.length === 0) {
    return (
      <PageSection hasBodyWrapper={false}>
        <NoProjectsEmptyState
          message="To register an MCP server, first create a project."
          testId="mcp-registry-no-projects-empty-state"
          getRedirectPath={mcpRegistryBaseRoute}
        />
      </PageSection>
    );
  }

  if (hasInvalidWorkspace) {
    return (
      <PageSection hasBodyWrapper={false}>
        <InvalidProject namespace={workspace} getRedirectPath={mcpRegistryBaseRoute} />
      </PageSection>
    );
  }

  if (!workspace && activeProject) {
    return <Navigate to={mcpRegistryBaseRoute(activeProject.name)} replace />;
  }

  if (!effectiveWorkspace && effectiveProjects.length > 0) {
    const defaultProject = {
      metadata: { name: activeProject?.name ?? effectiveProjects[0].metadata.name },
    };
    return <Navigate to={mcpRegistryBaseRoute(defaultProject.metadata.name)} replace />;
  }

  return (
    <>
      <PageSection hasBodyWrapper={false}>
        <Stack hasGutter>
          <StackItem>
            <Content component="p">
              Browse and manage registered MCP servers and access bindings.
            </Content>
          </StackItem>
        </Stack>
      </PageSection>
      <LazyCodeRefComponent
        key={effectiveWorkspace}
        component={loadWrapper}
        props={{ basename: MCP_REGISTRY_BASENAME, onBreadcrumbChange: syncHostRoute }}
        fallback={<LoadingState />}
      />
    </>
  );
};

export default MlflowMcpRegistryTabContent;
